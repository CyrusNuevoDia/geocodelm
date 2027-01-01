// Parameters estimated on development cities, with mapped addresses as the query distribution.
// A register-only point gets less prior weight than one seen in earlier OSM.
export function prepare(idx, grid) {
  const {
    road,
    data: { source, suffix },
  } = idx
  const votes = new Float64Array(idx.keys.length)
  const peak = new Float64Array(idx.keys.length)
  const representative = new Int32Array(idx.keys.length)
  const touched = []
  // Group alternate entrances to the same normalized address for noisy
  // fixes. Each location keeps its own weight and can still represent it.
  let labels
  const groups = new Map()
  function indexLabels() {
    labels = new Int32Array(road.length)
    for (let i = 0; i < labels.length; i++) {
      const previous = idx.nextHouse[i]
      labels[i] = previous < 0 ? i : labels[previous]
    }
  }

  return function reverse(lon, lat, sigmaMetres = 0) {
    const variance = sigmaMetres ** 2
    const noisy = sigmaMetres >= 2
    if (noisy && !labels) indexLabels()
    const shape = 2 + variance / 10
    const scale = 2 * (variance + 4) * shape
    let house = -1,
      best = 0,
      distance2 = Infinity,
      total = 0,
      squared = 0

    function candidate(i, d2) {
      // The offset kernel has a long tail at building scale and approaches
      // a Gaussian as GPS error grows. Unchanged points quantize within 2 m.
      const kernel = (1 + d2 / scale) ** -shape * (!variance && d2 <= 4 ? 3.5 : 1)
      const old = source[i] & 2
      const weight = kernel * (old ? 8 : suffix[i] ? 0.7 : 1)
      if (noisy) {
        // Known GPS error convolves with the small coordinate displacement.
        // A register-only entry has a heavier-tailed offset distribution.
        const likelihood = old ? 48 * Math.exp(-Math.min(700, d2 / (2 * (variance + 2)))) : weight
        total += likelihood
        const key = labels[i]
        const group = groups.get(key)
        if (!group) groups.set(key, { sum: likelihood, peak: likelihood, house: i, distance2: d2 })
        else {
          group.sum += likelihood
          if (likelihood > group.peak || (likelihood === group.peak && i < group.house)) {
            group.peak = likelihood
            group.house = i
            group.distance2 = d2
          }
        }
      } else {
        total += weight
        squared += weight * weight
        if (weight > best || (weight === best && i < house)) {
          house = i
          best = weight
          distance2 = d2
        }
      }

      // Several plausible houses can together outweigh the nearest house.
      const r = road[i]
      if (!votes[r]) touched.push(r)
      votes[r] += old ? kernel * 16 : kernel
      if (weight > peak[r] || (weight === peak[r] && i < representative[r])) {
        peak[r] = weight
        representative[r] = i
      }
    }

    const radius = Math.min(100, Math.max(45, 4 * sigmaMetres))
    grid.scan(lon, lat, radius, candidate)
    if (touched.length === 0 && radius < 100) grid.scan(lon, lat, 100, candidate)
    if (noisy) {
      for (const group of groups.values()) {
        if (group.sum > best || (group.sum === best && group.house < house)) {
          best = group.sum
          house = group.house
          distance2 = group.distance2
        }
      }
      groups.clear()
    }
    if (house === -1) return { house: -1, street: -1, confidence: 0 }

    let street = house,
      top = votes[road[house]]
    for (const r of touched) {
      if (votes[r] > top) {
        street = representative[r]
        top = votes[r]
      }
      votes[r] = peak[r] = 0
    }
    touched.length = 0

    // Unchanged OSM coordinates have a sharper likelihood than jittered
    // queries. Even an isolated winner may be stale or far from the query.
    if (noisy) return { house, street, confidence: distance2 <= 6.25 * variance ? best / total : 0 }
    const flag = source[house]
    const share = !variance && flag & 2 ? (best * best) / squared : best / total
    const reliability = flag === 3 ? 0.99 : flag === 2 ? 0.97 : 0.85
    const excess = Math.max(0, distance2 - 4 - 5 * variance)
    const confidence = reliability * share * (1 - (0.65 * excess) / (100 + 6 * variance + excess))
    return { house, street, confidence }
  }
}

const capacity = 20
const lg = (v) => 32 - Math.clz32(Math.abs(v))

// collect stores even house numbers ascending, then odd numbers descending.
// Merge the two ends for geometry and scatter points back into the same label rows.
function byNumber(starts, numbers) {
  const order = new Int32Array(numbers.length)
  for (let j = 0; j + 1 < starts.length; j++) {
    let left = starts[j],
      right = starts[j + 1] - 1
    for (let i = left; i < starts[j + 1]; i++) {
      const a = numbers[left],
        b = numbers[right]
      order[i] = !(b & 1) || (!(a & 1) && a < b) ? left++ : right--
    }
  }
  return order
}

export function walkCoarse({ starts, numbers, lon, lat }, east, degree, radius, coder) {
  // Keep a roundoff margin so points on the disk edge still meet the strict bound.
  const step = radius * (1 - 1e-8)
  const scaleX = east / step,
    scaleY = degree / step
  const order = byNumber(starts, numbers)
  const xs = new Int32Array(capacity),
    ys = new Int32Array(capacity)
  let x = 0,
    y = 0

  function store(row, u, v) {
    // Clamping to the valid coordinate ranges can only reduce displacement.
    lon[row] = Math.max(-180, Math.min(180, u / scaleX))
    lat[row] = Math.max(-90, Math.min(90, v / scaleY))
  }
  function distance(i, u, v) {
    const row = order[i]
    return (lon[row] * scaleX - u) ** 2 + (lat[row] * scaleY - v) ** 2
  }
  // A square grid with unit spacing guarantees a candidate within sqrt(1/2).
  function candidates(i) {
    const row = order[i],
      a = Math.floor(lon[row] * scaleX),
      b = Math.floor(lat[row] * scaleY)
    const points = []
    for (let u = a; u <= a + 1; u++) {
      for (let v = b; v <= b + 1; v++) if (distance(i, u, v) <= 1) points.push([u, v])
    }
    return points
  }
  // Weight by house number and rank. The encoder checks exactly the same
  // interpolation the decoder emits, including gaps and duplicate numbers.
  function interpolate(start, end, u, v, p, q) {
    const n = numbers[order[start]],
      span = numbers[order[end]] - n
    for (let i = start; i <= end; i++) {
      const row = order[i],
        rank = (i - start) / (end - start)
      const t = span ? (0.75 * (numbers[row] - n)) / span + 0.25 * rank : rank
      const a = u + (p - u) * t,
        b = v + (q - v) * t
      if (coder.dec) store(row, a, b)
      else if (distance(i, a, b) > 1) return false
    }
    return true
  }
  function line(start, end) {
    const first = candidates(start),
      last = candidates(end)
    let best,
      score = Infinity
    for (const [u, v] of first)
      for (const [p, q] of last) {
        const d = (u - p) ** 2 + (v - q) ** 2
        if (d < score && interpolate(start, end, u, v, p, q)) {
          best = [u, v, p, q]
          score = d
        }
      }
    return best
  }
  // Prefer reusing a recent center, even across interleaved streets with the
  // same name. On a miss, choose a center that covers nearby future addresses.
  function choose(i, end, count) {
    for (let k = 0; k < count; k++) if (distance(i, xs[k], ys[k]) <= 1) return [xs[k], ys[k], k]
    let best = -Infinity,
      chosen
    for (const [u, v] of candidates(i)) {
      let score = -0.1 * distance(i, u, v) - 0.15 * Math.log2(1 + (x - u) ** 2 + (y - v) ** 2)
      let weight = 1
      for (let l = i + 1; l <= Math.min(end, i + 32); l++) {
        if (distance(l, u, v) <= 1) score += weight
        weight *= 0.85
      }
      if (score > best) {
        best = score
        chosen = [u, v, 0]
      }
    }
    const [u, v] = chosen
    let cost = Infinity
    for (let k = 0; k < count; k++) {
      const d = ((u - xs[k]) ** 2 + (v - ys[k]) ** 2) * (k ? 2 * k : 1)
      if (d < cost) {
        cost = d
        chosen[2] = k
      }
    }
    return chosen
  }

  for (let j = 0; j + 1 < starts.length; j++) {
    const start = starts[j],
      end = starts[j + 1] - 1
    if (end - start >= 4) {
      const fit = coder.dec ? null : line(start, end)
      if (coder.code(8500 + Math.min(8, lg(end - start)), Number(!!fit))) {
        const [u, v, p, q] = fit ?? [0, 0, 0, 0]
        x += coder.int(1, u - x)
        y += coder.int(34, v - y)
        const h = Math.min(3, lg(end - start) >> 1)
        const a = x + coder.int(90 + h, p - x),
          b = y + coder.int(94 + h, q - y)
        if (coder.dec) interpolate(start, end, x, y, a, b)
        x = a
        y = b
        continue
      }
    }
    // Condition on whether the last point reused the front (0), reused an older
    // center (1), or jumped by a large (2) or small (3) distance.
    let last = 0,
      count = 0
    for (let i = start; i <= end; i++) {
      const row = order[i],
        n = numbers[row],
        gap = i === start ? 0 : Math.abs(n - numbers[order[i - 1]])
      const repeated = i < end && n === numbers[order[i + 1]]
      const group =
        i === start ? 0 : gap === 0 ? 1 : gap === 1 ? 2 : gap === 2 ? 3 : gap <= 6 ? 4 : gap <= 20 ? 5 : 6
      const state = group + 7 * last + (repeated ? 28 : 0)
      const [u, v, target] = coder.dec ? [0, 0, 0] : choose(i, end, count)
      let k = 0
      while (k < count - 1 && !coder.code(10200 + Math.min(k, 6) * 64 + state, Number(k === target))) k++
      if (k) {
        x = xs[k]
        y = ys[k]
      }
      // The chosen reference either represents this point or predicts a new
      // center. Move that result to the front of the street's recent centers.
      if (count && coder.code(10800 + state + (k ? 64 : 0), Number(x === u && y === v))) {
        last = k ? 1 : 0
      } else {
        const context = k ? 24 : group * 3 + (last === 2 ? 2 : last === 0 && i > start ? 0 : 1)
        const a = coder.int(context, u - x),
          b = coder.int(32 + context * 2 + Number(lg(a) >= 3), v - y)
        x += a
        y += b
        last = Math.max(lg(a), lg(b)) >= 3 ? 2 : 3
        k = Math.min(count, capacity - 1)
        if (count < capacity) count++
      }
      for (; k > 0; k--) {
        xs[k] = xs[k - 1]
        ys[k] = ys[k - 1]
      }
      xs[0] = x
      ys[0] = y
      if (coder.dec) store(row, x, y)
    }
  }
}

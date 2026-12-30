// Keep numeric codes sorted by country and width. Most of the world's postcodes
// share their digits with other countries, so the caller resolves them in context.
export function openPostal(bytes) {
  const end = bytes.indexOf(10)
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end)))
  const groups = Array.from({ length: 10 }, () => [])
  const alpha = []
  const usRegions = new Set(
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(
      " ",
    ),
  )
  // Every 32nd row stores a position in each of the three delta streams.
  // Searching a block costs a few byte reads and saves ~6 MB of resident data.
  let p = end + 1
  function nextKey() {
    let n = bytes[p++]
    if (n < 128) return n
    n &= 127
    for (let shift = 7; ; shift += 7) {
      const b = bytes[p++]
      n |= (b & 127) << shift
      if (b < 128) return n
    }
  }
  function coord() {
    let z = bytes[p++]
    if (z === 255) z = bytes[p++] | (bytes[p++] << 8)
    return (z >>> 1) ^ -(z & 1)
  }
  function checkpoints(count, read) {
    const n = Math.ceil(count / 32)
    const values = new Int32Array(n),
      offsets = new Uint32Array(n)
    for (let i = 0, v = 0; i < count; i++) {
      v += read()
      if (!(i & 31)) {
        values[i >> 5] = v
        offsets[i >> 5] = p
      }
    }
    return { values, offsets }
  }
  function position(table, i) {
    let v = table.values[i >> 5]
    p = table.offsets[i >> 5]
    for (let j = i & 31; j; j--) v += coord()
    return v
  }
  function result(t, i, code, guess, precise) {
    const lat = position(t.lat, i) / 100
    const lng = ((((position(t.lng, i) % 36000) + 54000) % 36000) - 18000) / 100
    return { country: t.country, lat, lng, code, guess, precise }
  }
  let makaniExceptions
  for (const [country, digits, count, k, , , exceptions] of header) {
    if (country === "AE") makaniExceptions = exceptions
    let keys
    if (digits) keys = checkpoints(count, nextKey)
    else
      keys = new TextDecoder()
        .decode(bytes.subarray(p, (p += k)))
        .trimEnd()
        .split("\n")
    const lat = checkpoints(count, coord),
      lng = checkpoints(count, coord)
    const table = { country, count, keys, lat, lng }
    if (digits) groups[digits].push(table)
    else alpha.push(table)
  }
  return function postal(text) {
    const line = text
      .normalize("NFKC")
      .toUpperCase()
      .replace(/[‐‑‒–—−]/g, "-")
    if (!/\d/.test(line) && !/^(?:BM |MT )?[A-Z]{3,4}$/.test(text)) return []
    const hits = []
    function numeric(code, only, preferred = only, literal = code) {
      const value = +code
      if ((!value && only !== "AE") || !groups[code.length]) return
      for (const t of groups[code.length]) {
        const { country, keys, count } = t
        if (only ? country !== only : country === "AE") continue
        let lo = 0,
          hi = keys.values.length
        while (lo < hi) {
          const m = (lo + hi) >>> 1
          if (keys.values[m] <= value) lo = m + 1
          else hi = m
        }
        const block = Math.max(0, lo - 1)
        let i = block * 32,
          nearest = keys.values[block]
        p = keys.offsets[block]
        while (nearest < value && i + 1 < count) {
          const next = nearest + nextKey()
          if (country === "BR" || country === "CL" ? next > value : value - nearest <= next - value) break
          nearest = next
          i++
        }
        const guess = +(nearest !== value)
        if (guess) {
          if (code.length < 5) continue
          // Brazilian city records mark the start of a range of street CEPs.
          const span = country === "BR" ? 1e6 : country === "CL" ? 10000 : 1000
          const limit = country === "CN" ? 99 : country === "BR" || country === "CL" ? span : 5
          if (Math.abs(value - nearest) > limit || Math.floor(nearest / span) !== Math.floor(value / span))
            continue
        }
        hits.push(result(t, i, literal, guess, country === preferred))
      }
    }
    function letters(code, format) {
      const before = hits.length
      for (const t of alpha) {
        if (format && !format.includes(t.country)) continue
        let lo = 0,
          hi = t.count
        while (lo < hi) {
          const m = (lo + hi) >>> 1
          if (t.keys[m] < code) lo = m + 1
          else hi = m
        }
        if (t.keys[lo] === code) hits.push(result(t, lo, code, 0, !!format))
      }
      return hits.length > before
    }
    // Makani IDs can look like phone numbers. Only query the spatial
    // prefixes when the address explicitly indicates the Emirates.
    if (/\b(?:MAKANI|DUBAI|UAE|AE)\b|مكاني|دبي/.test(line)) {
      const match = /\b(\d{5})[ -]?(\d{5})\b/.exec(line)
      if (match) {
        const code = match[1] + match[2]
        const point = makaniExceptions?.[code]
        if (point)
          return [{ country: "AE", lat: point[0] / 100, lng: point[1] / 100, code, guess: 0, precise: true }]
        numeric(match[1].slice(0, 2) + match[2].slice(0, 2), "AE", "AE", code)
        if (hits.length) return hits
      }
    }
    // Tag split formats before extracting tokens. Otherwise a house
    // number or a right-hand fragment can beat the actual postcode.
    const parts =
      line
        .replace(/\b(\d{5})-\d{4}\b/g, "US$1")
        .replace(/\b(\d{2})\.?(\d{3})-(\d{3})\b/g, "BR$1$2$3")
        .replace(/\b(\d{4})-(\d{3})\b/g, "PT$1$2")
        .replace(/\b(\d{3})-(\d{4})\b/g, "JP$1$2")
        .replace(/\b(\d{2})-(\d{3})\b/g, "PL$1$2")
        .replace(/\b(\d{3}) (\d{2,3})\b/g, "$1$2")
        .replace(/\b([A-Z]{2})-(\d{3,8})\b/g, "$1$2")
        .match(/[A-Z0-9]+/g) || []
    for (let i = 0; i < parts.length; i++) {
      const token = parts[i],
        before = parts[i - 1] || "",
        after = parts[i + 1] || ""
      if (/^\d{3,8}$/.test(token)) {
        let preferred
        if (token.length === 5 && usRegions.has(before)) preferred = "US"
        if (token.length === 4 && /^(NSW|VIC|QLD|SA|WA|TAS|NT|ACT)$/.test(before)) preferred = "AU"
        if (
          token.length === 4 &&
          /^[A-Z]{2}$/.test(after) &&
          text.includes(token + " " + after) &&
          (!groups[4].some((t) => t.country === after) || parts[i + 2]?.length >= 3)
        )
          preferred = "NL"
        numeric(token, null, preferred)
        if (before.length === 2) letters(before + token)
      } else if (/\d/.test(token)) {
        if (/^[A-Z]\d[A-Z]$/.test(token) && /^\d[A-Z]\d$/.test(after) && letters(token, "CA")) continue
        if (
          /^[A-Z]{1,2}\d[A-Z\d]?$/.test(token) &&
          /^\d[A-Z]{2}$/.test(after) &&
          letters(token, "GB GG IM JE")
        )
          continue
        if (/^[A-Z](?:\d\d|6W)$/.test(token) && after.length === 4 && letters(token, "IE")) continue
        if (letters(token)) continue
        if (/^\d{4}[A-Z]{2}$/.test(token)) numeric(token.slice(0, 4), "NL")
        else if (/^[A-Z]{2}\d{4,8}$/.test(token)) numeric(token.slice(2), token.slice(0, 2))
        else if (/^[A-Z]\d{4}[A-Z]{3}$/.test(token)) numeric(token.slice(1, 5), "AR")
        else if (/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(token)) letters(token.slice(0, -3), "GB GG IM JE")
        else if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(token)) letters(token.slice(0, 3), "CA")
        else if (/^[A-Z](?:\d\d|6W)[A-Z0-9]{4}$/.test(token)) letters(token.slice(0, 3), "IE")
        else if (/^[A-Z]{3}\d{4}$/.test(token)) letters(token.slice(0, 3), "MT")
      } else if (parts.length === 1 || before === "BM" || before === "MT" || /^\d{4}$/.test(after))
        letters(token)
    }
    return hits
  }
}

// Numeric districts are scoped by country. The ranker resolves overlapping
// formats using street language, explicit hints and nearby place names.
export function openPostal(bytes) {
  const end = bytes.indexOf(10)
  const decoder = new TextDecoder()
  const [precision, header] = JSON.parse(decoder.decode(bytes.subarray(0, end)))
  const groups = Array.from({ length: 10 }, () => [])
  const alpha = []
  let p = end + 1
  function stream(count, signed) {
    const out = new Int16Array(count)
    for (let i = 0, value = 0; i < count; i++) {
      let z = 0, b, shift = 0
      do {
        b = bytes[p++]
        z |= (b & 127) << shift
        shift += 7
      } while (b >= 128)
      out[i] = value += signed ? (z >>> 1) ^ -(z & 1) : z
    }
    return out
  }
  for (const [country, digits, prefix, count, k] of header) {
    const keys = country === "US"
      ? null
      : digits
      ? stream(count, false)
      : decoder.decode(bytes.subarray(p, p += k)).trimEnd().split("\n")
    const lat = stream(count, true), lng = stream(count, true)
    const table = { country, count, keys, lat, lng, prefix }
    if (country === "US") {
      // Ranks give the number of ZIPs before each byte. Only the final
      // partial byte needs a population count on a query.
      table.valid = bytes.subarray(p, p += 12500)
      table.ranks = new Uint16Array(table.valid.length)
      for (let j = 0, n = 0; j < table.valid.length; j++) {
        table.ranks[j] = n
        for (let x = table.valid[j]; x; x &= x - 1) n++
      }
    }
    if (digits) groups[digits].push(table)
    else alpha.push(table)
  }
  return function postal(text) {
    const line = text.normalize("NFKC").toUpperCase()
    if (!/\d/.test(line)) return []
    const hits = []
    function add(t, i, code, guess) {
      hits.push({ country: t.country, lat: t.lat[i] / precision, lng: t.lng[i] / precision, code, guess })
    }
    function match(t, key, code, guess) {
      let lo = 0, hi = t.count
      while (lo < hi) {
        const m = (lo + hi) >>> 1
        if (t.keys[m] < key) lo = m + 1
        else hi = m
      }
      if (t.keys[lo] === key) add(t, lo, code, guess)
    }
    function numeric(code, only) {
      if (!+code || !groups[code.length]) return
      for (const t of groups[code.length]) {
        if (only && t.country !== only) continue
        if (t.valid) {
          const j = code >> 3, bit = 1 << (code & 7)
          if (t.valid[j] & bit) {
            let i = t.ranks[j]
            for (let x = t.valid[j] & (bit - 1); x; x &= x - 1) i++
            add(t, i, code, 0)
          }
          continue
        }
        match(t, +code.slice(0, t.prefix), code, +(t.prefix !== code.length && !only))
      }
    }
    function letters(code) {
      const before = hits.length
      for (const t of alpha) match(t, code, code, 0)
      return hits.length > before
    }
    // Parse formatted codes before scanning numeric tokens. Otherwise a
    // fragment could become a competing country's postcode.
    const parts = line.replace(/\b(\d{5})-\d{4}\b/g, "$1")
      .replace(/\b(\d{5})-(\d{3})\b/g, "BR$1$2")
      .replace(/\b(\d{4})-(\d{3})\b/g, "PT$1$2")
      .replace(/\b(\d{3})-(\d{4})\b/g, "JP$1$2")
      .replace(/\b(\d{2})-(\d{3})\b/g, "PL$1$2")
      .replace(/\b(\d{3}) (\d{2})\b/g, "$1$2")
      .replace(/\b([A-Z]{2})-(\d{3,8})\b/g, "$1$2")
      .match(/[A-Z0-9]+/g) || []
    for (const token of parts) {
      if (/^\d{3,8}$/.test(token)) numeric(token)
      else if (/\d/.test(token)) {
        if (letters(token)) continue
        if (/^\d{4}[A-Z]{2}$/.test(token)) numeric(token.slice(0, 4), "NL")
        else if (/^[A-Z]{2}\d{4,8}$/.test(token)) numeric(token.slice(2), token.slice(0, 2))
        else if (/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(token)) letters(token.slice(0, -3))
        else if (/^[A-Z]\d[A-Z][A-Z0-9]{3,4}$/.test(token)) letters(token.slice(0, 3))
      }
    }
    return hits
  }
}

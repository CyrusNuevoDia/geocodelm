import { confidence, evidence } from "./gate.js"
import { cross } from "./cross.js"
import { addressCountries } from "./address.js"
import { openSights } from "./sights.js"
import { openPostal } from "./postal.js"
import { respell, romanize, variants } from "./script.js"
import { fold, hash, lookup, needsAliasCheck, suffixHit, contexts } from "./common.js"
import { repair, possible } from "./spell.js"

const abbreviations = {
  st: "saint",
  ste: "sainte",
  sta: "santa",
  ft: "fort",
  mt: "mount",
  n: "north",
  s: "south",
  e: "east",
  w: "west",
}
const filler = new Set(
  "in near downtown city of area town village municipality district province region county state".split(" "),
)
const street = new Set(
  "road avenue lane boulevard street rue via calle rua plaza place drive ave st rd av blvd dr route highway strasse str jalan jl no"
    .split(" "),
)
function decodeCoordinates(data, view, sizes, h, p) {
  const { N, regions } = h
  const lat = new Float32Array(N), lng = new Float32Array(N), reg = new Uint16Array(N)
  function delta() {
    let v = 0, s = 0, b
    do {
      b = data[p++]
      v |= (b & 127) << s
      s += 7
    } while (b & 128)
    return (v >>> 1) ^ -(v & 1)
  }
  const airports = new Uint16Array(26 ** 3), centers = new Uint16Array(regions)
  for (let i = 0; i < airports.length; i++, p += 2) airports[i] = view.getUint16(8 + p, true)
  let a = 0
  for (let i = 0; i < regions; i++) {
    let x = 0, y = 0
    const count = view.getUint16(sizes + 2 * i, true)
    centers[i] = a + (count >> 1)
    for (let j = 0; j < count; j++) {
      x += delta()
      y += delta()
      lat[a] = x / 24
      lng[a] = y / 24
      reg[a++] = i
    }
  }
  return { airports, centers, lat, lng, reg, end: p }
}

// Edit scans need only the low 14 check bits. Expand those once and
// read the packed payload only for the few candidates that pass.
function decodeTags(packed, n, size) {
  const tags = new Uint16Array(n)
  for (let i = 0; i < n; i++) {
    const pos = i * size
    tags[i] = packed.getUint32(pos >>> 3, true) >>> (pos & 7)
  }
  return tags
}

export function unpack(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  const start = 8 + view.getUint32(0, true), end = start + view.getUint32(4, true)
  if (start <= 8 || end <= start || end >= bytes.length) throw Error("Invalid world model")
  const data = bytes.subarray(8, start)
  const sight = openSights(bytes.subarray(start, end)), postal = openPostal(bytes.subarray(end))
  let p = data.indexOf(10) + 1
  const h = JSON.parse(new TextDecoder().decode(data.subarray(0, p - 1)))
  const { N, regions } = h
  const hashes = p + 8
  p += h.vocab * 4
  const ids = p + 8
  p += h.vocab * 2
  function hints(key) {
    const x = hash(key)
    let a = 0, b = h.vocab
    while (a < b) {
      const m = (a + b) >>> 1
      if (view.getUint32(hashes + m * 4, true) < x) a = m + 1
      else b = m
    }
    if (a === h.vocab || view.getUint32(hashes + a * 4, true) !== x) return
    const values = []
    do {
      const i = view.getUint16(ids + 2 * a, true)
      values.push(i < regions ? i : h.cc[i - regions])
    } while (++a < h.vocab && view.getUint32(hashes + a * 4, true) === x)
    return values
  }
  const sizes = p + 8
  p += regions * 2
  const countries = data.subarray(p, p += regions)
  const labelIds = p + 8
  p += h.labels * 2
  const labels = new Uint32Array(N), regionNames = new Uint32Array(regions)
  const decoder = new TextDecoder()
  function label(at) {
    return at ? decoder.decode(data.subarray(at, data.indexOf(0, at))) : null
  }
  for (let i = 0; i < regions; i++) {
    regionNames[i] = p
    p = data.indexOf(0, p) + 1
  }
  for (let i = 0; i < h.labels; i++) {
    labels[view.getUint16(labelIds + i * 2, true)] = p
    p = data.indexOf(0, p) + 1
  }
  h.country = (i) => h.cc[countries[i]]
  h.region = (i) => label(regionNames[i]) || null
  h.name = (i) => label(labels[i])
  const coordinates = decodeCoordinates(data, view, sizes, h, p)
  p = coordinates.end
  const ranks = data.subarray(p, p += N)
  const offsets = new Uint32Array(h.amb)
  let index = 0
  for (const [code, count] of h.counts.entries()) {
    for (let j = 0; j < count; j++) {
      offsets[index++] = (p << 4) + code
      p += 2 * code
    }
  }
  const classes = data.subarray(p, p += Math.ceil(N / 4))
  const spell = new Uint32Array(new Uint8Array(data.subarray(p, p += contexts * 4)).buffer)
  const tables = h.tables.map(({ n, seed, bits, width }) => {
    const size = bits + width
    const bytes = Math.ceil(n * size / 8) + 4
    const packed = new DataView(data.buffer, data.byteOffset + p, bytes)
    p += bytes
    const tags = width === 16 ? decodeTags(packed, n, size) : null
    return { n, packed, tags, seed, size, bits, mask: (1 << bits) - 1, scratch: new Uint32Array(6) }
  })
  if (p !== data.length) throw Error("Invalid world index length")
  const base = new Uint32Array(256), nextId = new Uint32Array(16)
  let capacity = 0
  for (const [b, w] of h.widths.entries()) {
    if (!b || w !== h.widths[b - 1]) nextId[w] = capacity
    base[b] = capacity
    capacity += 1 << w
  }
  const points = new Uint16Array(capacity).fill(65535)
  for (let i = 0; i < N; i++) {
    const w = 2 + 2 * ((classes[i >> 2] >> ((i & 3) * 2)) & 3)
    if (w > 2) points[nextId[w]++] = i
  }
  const tails = []
  const checks = 2 + new Set(h.widths).size
  for (let i = 2; i < checks; i++) tails[h.tables[i].width] = tables[i]
  function aliasId(key) {
    const b = lookup(tables[1], key)
    if (b < 0) return -1
    const w = h.widths[b]
    const id = points[base[b] + lookup(tails[w], key)]
    if (needsAliasCheck(key) && lookup(tables[checks], key + ":" + id) < 0) return -1
    return id
  }
  return { aliasId, ...coordinates, h, hints, ranks, offsets, sight, postal, tables, verification: tables[checks + 1], spell, data, pool: [] }
}
const keyboard = "qwertyuiop asdfghjkl zxcvbnm"
function edits(s, visit, table, wide = true) {
  const n = s.length
  if (n < 3 || n > 34 || /[^a-z]/.test(s)) return
  let x = 0x811c9dc5 ^ table.seed, y = 0x811c9dc5 ^ (table.seed + 123456789)
  for (let i = 0; i <= n; i++) {
    const a = s.charCodeAt(i), b = s.charCodeAt(i + 1)
    if (i < n) {
      if (s[i - 1] !== s[i] && suffixHit(table, x, y, s, i + 1)) {
        visit(s.slice(0, i) + s.slice(i + 1), a === b ? 2 : 8)
      }
      if (
        i + 1 < n && a !== b &&
        suffixHit(
          table,
          Math.imul(Math.imul(x ^ b, 16777619) ^ a, 16777619),
          Math.imul(Math.imul(y ^ b, 16777619) ^ a, 16777619),
          s,
          i + 2,
        )
      ) {
        visit(s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2), 3)
      }
    }
    const from = keyboard.indexOf(s[i])
    for (let j = 97; j <= 122; j++) {
      const u = Math.imul(x ^ j, 16777619), v = Math.imul(y ^ j, 16777619)
      if (j !== s.charCodeAt(i - 1) && suffixHit(table, u, v, s, i)) {
        visit(s.slice(0, i) + String.fromCharCode(j) + s.slice(i), 4)
      }
      if (i < n && j !== a) {
        const neighbor = Math.abs(keyboard.indexOf(String.fromCharCode(j)) - from) === 1
        if ((wide || neighbor) && suffixHit(table, u, v, s, i + 1)) {
          visit(s.slice(0, i) + String.fromCharCode(j) + s.slice(i + 1), neighbor ? 5 : 6)
        }
      }
    }
    x = Math.imul(x ^ a, 16777619)
    y = Math.imul(y ^ a, 16777619)
  }
}
function slips(s, visit) {
  if (/[^a-z]/.test(s)) return
  for (let i = 0; i < s.length; i++) {
    const left = s.slice(0, i), right = s.slice(i + 1)
    if (s[i] === s[i + 1]) visit(left + right)
    else if (right) visit(left + right[0] + s[i] + right.slice(1))
    const j = keyboard.indexOf(s[i])
    for (const c of [keyboard[j - 1], keyboard[j + 1]]) if (c && c !== " ") visit(left + c + right)
  }
}
export function candidates(model, text, emit) {
  if (typeof text !== "string" || !text || text.length > 512) return
  const { h, hints, postal } = model
  // Administrative suffixes delimit otherwise unsegmented CJK addresses.
  text = text.replace(
    /([市区區県縣郡都府省州道镇鎮村町街路里鄉乡])(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu,
    "$1 ",
  )
  const parts = []
  const pattern = /[\p{L}\p{M}]+/gu
  for (let m; (m = pattern.exec(text));) parts.push(m)
  const n = parts.length
  if (n > 48) return
  const tokens = parts.map((m) => fold(m[0])), bounds = [1], hasNum = +(/\d/.test(text))
  for (let i = 1; i < n; i++) {
    const gap = text.slice(parts[i - 1].index + parts[i - 1][0].length, parts[i].index)
    bounds.push(+(/[,;/|\t\d]|\s-\s/.test(gap)))
  }
  bounds.push(1)
  const info = [], spans = []
  for (let i = 0; i < n; i++) {
    let k = ""
    for (let j = i; j < n && j < i + 9; j++) {
      k += tokens[j]
      const hint = hints(k)
      if (hint) info.push({ i, j, hint, k })
      if (k.length > 1 || /[^a-z]/.test(k) || hasNum && n === 1) spans.push([i, j, k, hint])
    }
  }
  const options = []
  function vector() {
    const i = options.length
    // Common queries reuse their feature storage. Do not retain exceptional
    // buffers from pathological queries with hundreds of competing spans.
    if (i >= 96) return new Float32Array(85)
    return (model.pool[i] ??= { f: new Float32Array(85) }).f
  }
  const codes = hasNum ? postal(text) : []
  if (!n && (!/^\s*[0-9 -]{4,10}\s*$/.test(text) || text.trim().length < 4)) return
  const suffix = info.find((z) => z.j === n - 1 && z.hint.some((t) => typeof t === "string"))
  const compact = codes.length ? text.toUpperCase().replace(/[ -]/g, "") : ""
  let endCode = -1
  for (const c of codes) endCode = Math.max(endCode, compact.lastIndexOf(c.code))
  function collect(f, lat, lng, country, i, j, two, code, id, kind, form, corrected) {
    const suffixCC = +(suffix?.hint.includes(country) ?? false)
    const outside = +(suffix && suffix.i > j || false)
    f[68] = 0
    f[69] = 0
    f[70] = 0
    f[71] = 0
    f[72] = suffixCC * outside
    f[73] = outside
    f[74] = +(!!two)
    f[75] = +(!!code && compact.lastIndexOf(code) === endCode)
    f[76] = +/^[A-Z]+$/.test(text)
    f[77] = +/[^a-zA-Z0-9 .,'’\-/]/.test(text)
    f[78] = +(i >= 0 && j === n - 2)
    f[79] = +(/\d.*\d{4}/.test(text))
    f[80] = +(!!code && /^(US|DE|FR|IT|BR|GB|ES|JP|IN|CA|NL|AU)$/.test(country))
    f[81] = +(!!code && country === "US")
    f[82] = +(i >= 0 && i === j && /[市都]$/.test(parts[i][0]) && /[一-龥]/.test(parts[i][0]))
    const option = model.pool[options.length] ?? { f }
    option.lat = lat
    option.lng = lng
    option.country = country
    option.i = i
    option.j = j
    option.two = two
    option.id = id
    option.kind = kind
    option.corrected = corrected
    option.form = form || code
    options.push(option)
  }
  for (const code of codes) {
    const hint = info.some((z) => z.hint.includes(code.country))
    const area = info.some((z) => z.hint.some((t) => typeof t === "number" && h.country(t) === code.country))
    const f = vector().fill(0)
    f[0] = code.code.length / 8
    f[1] = n / 5
    f[3] = +!n
    f[8] = 1
    f[14] = +hint
    f[34] = +hint
    f[15] = +area
    f[47] = +(/[,;]/.test(text))
    f[11] = +tokens.some((t) => street.has(t))
    f[59] = 1
    f[60] = code.guess
    f[61] = +/[A-Z]/.test(code.code)
    f[62] = Math.min(codes.length, 10) / 5
    collect(f, code.lat, code.lng, code.country, -1, -1, false, code.code)
  }
  const query = { text, parts, n, tokens, bounds, info, hasNum, vector, collect }
  for (const span of spans) searchSpan(model, query, span)
  respond(options, emit, text, parts)
  return options
}
function alternatives(model, query, i, j, key, targets, unknown, add) {
  const { text, n, parts, hasNum } = query
  const { h, airports, centers, sight } = model
  const single = i === 0 && j === n - 1, isHint = !!targets
  if ((single || (!hasNum && key.length >= 3 && (unknown === 0 || key.length >= text.length * .45))) && n <= 14) {
    // The title hash preserves numbers and omits parenthetical text.
    // Lexical tokens alone lose both distinctions ("Area 51" or "K2").
    const raw = single && (hasNum || text.includes("(")) ? sight(text.trim()) : null
    let poi = raw
    if (!poi && !(single && hasNum && key.length <= 3)) {
      let phrase = parts[i][0]
      for (let u = i + 1; u <= j; u++) phrase += " " + parts[u][0]
      poi = sight(phrase)
      if (!poi && i < j && /^(mt|st|ft) /i.test(phrase)) {
        const prefix = abbreviations[query.tokens[i]]
        poi = sight(prefix[0].toUpperCase() + prefix.slice(1) + phrase.slice(2))
      }
    }
    if (
      poi && !(poi.kind === 3 && key.length < 3) &&
      (!/^[a-z]{3}$/.test(key) || poi.kind !== 3 || /^[A-Z]{3}$/.test(parts[i][0]) || /airport/i.test(text))
    ) add(-1, 0, false, 0, 0, false, 4, poi)
  }
  if (isHint && (key.length >= 3 || single)) {
    for (const target of targets) {
      if (typeof target === "string") {
        if (h.heads[target] != null) add(h.heads[target], 0, false, 0, 0, false, 1)
      } else if (key.length > 3 || single && /^[A-Z]{2,3}$/.test(text)) add(centers[target], 0, false, 0, 0, false, 2)
    }
  }
  if (/^[a-z]{3}$/.test(key) && i === j && (/^[A-Z]{3}$/.test(parts[i][0]) || /airport/i.test(text))) {
    const code = airports[(key.charCodeAt(0) - 97) * 676 + (key.charCodeAt(1) - 97) * 26 + key.charCodeAt(2) - 97]
    if (code) add(code - 1, 0, false, 0, 0, false, 3)
  }
}
function searchSpan(model, query, [i, j, key, targets]) {
  const { text, parts, n, tokens, bounds, info, hasNum, vector, collect } = query
  const { h, lat, lng, reg, ranks, offsets, tables, data } = model
  let known = 0, streetCount = 0
  for (let b = 0; b < n; b++) {
    if (b >= i && b <= j) continue
    if (filler.has(tokens[b])) {
      known++
      continue
    }
    if (street.has(tokens[b])) streetCount++
    for (const z of info) {
      if ((z.j < i || z.i > j) && z.i <= b && z.j >= b) {
        known++
        break
      }
    }
  }
  const unknown = n - (j - i + 1) - known
  const single = i === 0 && j === n - 1
  const crossesHint = info.some((z) =>
    z.i >= i && z.j <= j && (z.i > i && bounds[z.i] || z.j < j && bounds[z.j + 1])
  )
  const isHint = +!!targets
  let resolved = false, confirmOnly = false
  const localStreet = +(street.has(tokens[i]) || street.has(tokens[j]))
  function add(id, rank, amb, order, edit, alias, kind = 0, poi, form) {
    let rg = reg[id], cc = poi?.country ?? h.country(rg), country = 0, region = 0, foreign = 0, after = 0
    for (const z of info) {
      if (z.i <= j && z.j >= i) continue
      const strength = z.k.length > 3 ? 2 : 1
      if (z.hint.includes(cc)) {
        country = Math.max(country, strength)
        if (z.i > j) after = 1
      } else if (z.hint.includes(rg)) {
        region = Math.max(region, strength)
        if (z.i > j) after = 1
      } else if (z.hint.some((t) => typeof t === "string")) foreign = Math.max(foreign, strength)
    }
    if (edit === 7 && !region && !country && !single) return
    if ((country || region) && kind === 0 && edit !== 7) resolved = true
    const corrected = single && !isHint && edit && edit !== 7 && model.verification && lookup(model.verification, key + ":" + id) >= 0
    if (confirmOnly && !corrected) return
    const features = vector()
    features[0] = Math.min(key.length, 16) / 8
    features[1] = Math.min(n, 10) / 5
    features[2] = (j - i) / 3
    features[3] = +single
    features[4] = +(i === 0)
    features[5] = +(j === n - 1)
    features[6] = bounds[i]
    features[7] = bounds[j + 1]
    features[8] = hasNum
    features[9] = Math.min(unknown, 4)
    features[10] = Math.min(known, 3)
    features[11] = streetCount > 0 ? 1 : 0
    features[12] = localStreet
    features[13] = isHint
    features[14] = country
    features[15] = region
    features[16] = foreign
    features[17] = after
    features[18] = rank
    features[19] = +amb
    features[20] = Math.min(order, 3)
    features[21] = +!!edit
    features[22] = +(edit === 2)
    features[23] = +(edit === 3)
    features[24] = +(edit === 4)
    features[25] = +(edit === 5)
    features[26] = +alias
    features[27] = +/[^a-z]/.test(key)
    features[28] = i / n
    features[29] = (n - 1 - j) / n
    features[30] = +(key.length <= 3)
    features[31] = +(key.length <= 2)
    features[32] = +(unknown === 0)
    features[33] = +(tokens[i - 1] === "in" || tokens[i - 1] === "downtown")
    features[34] = +(country > 0 || region > 0)
    features[35] = +(i > 0 && street.has(tokens[i - 1]))
    features[36] = +(j + 1 < n && street.has(tokens[j + 1]))
    features[37] = +(kind === 1)
    features[38] = +(kind === 2)
    features[39] = +(kind === 3)
    features[40] = +(parts[i][0] === parts[i][0].toUpperCase())
    features[41] = +(i === 0 && j === n - 1 && hasNum === 0)
    features[42] = +(i > 0 && bounds[i] && bounds[j + 1])
    features[43] = +(/\d/.test(text.slice(0, parts[i].index)))
    features[44] = +(/\d/.test(text.slice(parts[j].index + parts[j][0].length)))
    features[45] = +(key === h.capitals[cc])
    features[46] = +(key === (targets?.includes(rg) ? fold(h.region(rg) || "") : ""))
    features[47] = +(/[,;]/.test(text))
    features[48] = +(i === 0 && n > 1 && bounds[j + 1])
    features[49] = +(edit === 6)
    features[50] = +(edit === 1 || edit === 8)
    features[51] = +(i > 0 && bounds[i])
    features[52] = +(j + 1 < n && bounds[j + 1])
    features[53] = +(known === 0)
    features[54] = +(key.length >= 7)
    features[55] = +(n > 1 && j === n - 1 && i > 0 && bounds[i])
    features[56] = +(j === n - 1 && i > 0 && !localStreet)
    features[57] = +(i === 0 && j < n - 1 && !localStreet)
    features[58] = +(filler.has(tokens[i]) || filler.has(tokens[j]))
    features[59] = 0
    features[60] = 0
    features[61] = 0
    features[62] = 0
    features[63] = +!!poi
    features[64] = poi ? (poi.views - 12) / 4 : 0
    features[65] = +(poi?.kind === 1)
    features[66] = +(poi?.kind === 2)
    features[67] = +(poi?.kind === 3)
    collect(
      features,
      poi?.lat ?? lat[id],
      poi?.lng ?? lng[id],
      cc,
      i,
      j,
      edit === 7,
      null,
      id,
      kind,
      poi?.name ?? form,
      corrected,
    )
  }
  function match(s, edit, alias = false) {
    const v = alias ? model.aliasId(cross(s)) : lookup(tables[0], s)
    if (v < 0 || alias && v >= h.N) return false
    if (v < h.N) add(v, ranks[v], false, 0, edit, alias, 0, null, s)
    else {
      const a = offsets[v - h.N]
      if (a === undefined) return false
      for (let u = 0; u < (a & 15); u++) {
        const b = (a >>> 4) + 2 * u, id = data[b] + 256 * data[b + 1]
        add(id, ranks[id], true, u, edit, alias, 0, null, s)
      }
    }
    return true
  }
  alternatives(model, query, i, j, key, targets, unknown, add)
  let exact = match(key, 0)
  let aliasHit = !exact &&
    (single || unknown === 0 || key.length >= 4 && bounds[i] && bounds[j + 1] || /[^a-z]/.test(key)) &&
    match(key, 0, true)
  if (!exact && /[^a-z]/.test(key)) {
    const latin = cross(key)
    if (latin !== key && latin.length > 2 && (!aliasHit || /[ᄀ-ᇿ]/.test(key))) exact = match(latin, 0)
  }
  if (!exact && /[市区區県縣郡都府省州道镇鎮村町街路里鄉乡]$/.test(key) && key.length > 2) {
    const root = key.slice(0, -1)
    aliasHit = match(root, 0, true) || aliasHit
  }
  if (key.length >= 4 && unknown === 0 && (!exact || isHint)) exact = match(key + "city", 0) || exact
  let expanded
  if (!exact && j > i) {
    expanded = tokens.slice(i, j + 1).map((t) => abbreviations[t] || t).join("")
    if (expanded !== key) exact = match(expanded, 0)
  }
  if (!exact && (!aliasHit || single) && (unknown === 0 || bounds[i] && bounds[j + 1])) {
    confirmOnly = !!aliasHit
    for (const form of variants(key)) {
      if (form.length >= 3 && match(form, 1)) {
        exact = !confirmOnly
        break
      }
    }
    if (!exact) {
      romanize(key, match)
      if (!hasNum && (single || known && bounds[j + 1] && bounds[i])) respell(key, match)
    }
    confirmOnly = false
  }
  if (
    !crossesHint && (!exact || known && !resolved) && unknown === 0 && n < 12 && (!isHint || known) &&
    (!i || bounds[i] || known) && (!single || !aliasHit || key.length >= 5)
  ) {
    let one = false
    edits(key, (s, op) => {
      if (possible(s, model.spell) && match(s, op)) one = true
    }, tables[0])
    if (!exact && expanded && expanded !== key && /^(st|ste|ft|sta|mt|n|s|e|w)$/.test(tokens[i])) {
      edits(expanded, (s, op) => {
        if (possible(s, model.spell) && match(s, op)) one = true
      }, tables[0], false)
    }
    // Abbreviated city names can lose both their suffix and a letter.
    if (!exact && !aliasHit && single && key.length >= 5 && key.length <= 16) {
      slips(key, (s) => {
        if (!possible(s + "city", model.spell)) return
        const v = lookup(tables[0], s + "city")
        if (v >= 0 && v < h.N && ranks[v] >= 2 && fold(h.name(v) || "") === s + "city") match(s + "city", 3)
      })
    }
    // Search a second error using the 4-gram canonical spelling filter.
    if (
      !resolved && !hasNum && !isHint && !exact && !aliasHit && key.length <= 24 &&
      (single && !one && key.length >= 5 && !info.some((z) => z.k.length >= 3) ||
        known && key.length >= 5 && info.some((z) => (z.j < i || z.i > j) && z.k.length > 2))
    ) {
      repair(key, model.spell, match)
    }
  }
}
function respond(options, emit, text, parts) {
  for (const a of options) {
    const { f, lat, lng, country, i, j, two } = a
    if (options.length <= 160) {
      const scale = Math.cos(lat * Math.PI / 180)
      for (const b of options) {
        if (b === a || b.country !== country || b.f[21]) continue
        const d = (lat - b.lat) ** 2 + ((lng - b.lng) * scale) ** 2
        const near = d < .045 ? 3 : d < .25 ? 2 : d < 2 ? 1 : 0
        if (b.f[59]) {
          if (f[59]) continue
          f[69] = Math.max(f[69], near)
          f[70] = Math.max(f[70], 2 - b.f[60])
        } else if (b.i > j || b.j < i) {
          f[68] = Math.max(f[68], near)
          f[71] = Math.max(f[71], 1 + b.f[18] / 3)
        }
      }
    }
    emit(f, lat, lng, country, i, j, two, a, text, parts)
  }
}
function logit(net, f) {
  let score = net.bias
  for (const row of net.rows) {
    let v = row[1]
    for (let j = 0; j < row.length - 2; j++) v += row[j + 2] * f[j]
    if (v > 0) score += v * row[0]
  }
  return score
}
export function rankCandidate(net, f, country, text, address, two) {
  const full = f[3], edit = f[21], sight = f[63], code = f[59], airport = f[39]
  const local = !sight && !code && !f[37] && !f[38]
  let score = logit(net, f) + f[72] + .5 * f[69]
  if (full && !edit) {
    if (f[37]) score += f[40] && f[30] ? 17 : 8
    if (local) score += airport ? 3 : f[26] ? 5 : 9
  }
  if (f[34] && f[32] && local) score += edit ? 4 : 7
  if (local && f[32] && !f[9] && f[34]) {
    // An explicit region disambiguates equally named places even if the
    // larger one is in a country whose short code matches the region.
    if (f[15]) score += 7
    if (f[14] && f[15]) score += 5
    if (!f[26] && !two) score += 3
  }
  if (local && full && !edit && !f[26] && !airport) score -= 3 * f[20]
  if (local && full && f[26] && !f[27]) score += f[47] || f[8] ? -7 : 2
  if (local && f[26] && !full && !f[34]) score -= 3
  if (local && f[32] && f[15] && !f[26]) score += 4
  if (local && f[32] && !f[26] && f[34] && f[17] && f[4]) score += 2
  if (local && f[32] && !f[26] && !edit && !f[37] && !f[38] && !f[13] && !f[9] && f[10]) score += 3
  if (local && edit && !two && f[32] && !f[8]) {
    // The common typing channel is a swap, a doubled key, a missing
    // letter or a horizontal slip. Arbitrary replacements are much rarer.
    score += 5 * f[23] + 5 * f[25] + 1 * f[24] - 2 * f[49] + 2 * f[22]
  }
  if (f[26] && f[16] && !f[34]) score -= 5
  if (f[26] && !f[27] && full && !f[18]) score -= 2
  if (edit && !two && full && f[18] >= 2) score += 1.5
  if (full && f[38] && f[46]) score += 6
  if (f[15] && !code) score += edit ? 1 : 3
  if (edit) {
    if (two) score -= 2
    if (f[18]) score += .5
    if (full && !f[26]) score += .75 + .8 * f[23] + .8 * f[22] + .5 * f[25]
  }
  if (f[26] && !f[27] && !f[34] && !full) score -= 2
  if (sight) {
    if (full && f[8] && f[64] > 1) score += 6
    if (full && !f[8] && f[2]) score += 2
    if (full && !f[8] && f[0] > .5 && !f[65]) score += 1
    if (f[34] && !f[9] && f[2]) score += 7
    score += 3 * f[64] + 2.4 * f[2] - 4 * f[8] + full - 1.7 * f[65]
    if (f[67] && f[40] && full && f[0] === .375) score += 11
    if (f[67] && /airport/i.test(text)) score += 6
    if (f[65] && full && f[64] >= 2.25) score += f[31] ? 12 : 6
    if (f[34] && !full) score -= 1.5
    if (full && f[64] > 1.6 && !f[65]) score += f[2] ? 4 : 1
  }
  if (full && f[39] && f[40]) score += 3
  if (full && f[31] && f[26] && f[40] && f[18] >= 2) score += 8
  if (f[82] && !edit && !f[38] && !full) score += 6
  if (address) {
    if (!code && !sight && !edit && !f[26] && !f[9] && !f[12] && !f[13] && f[0] >= .5) score += 4
    if (f[27] && f[26] && f[18]) score += 2 * f[18] + 2 * f[4] + 2
    if (code && country === "JP" && f[0] === .875) score += 6
    if (f[59] && f[75] && f[0] >= .5 && f[79]) score += 1.5
    if (address.has(country)) score += 2.5
    if (f[59]) {
      score += 2 * f[75] + 2 * f[72] + 2 * f[61] + 1.5 * f[15] + 2 * f[68] - 2 * f[60]
      if (address.has(country) && f[75] && f[0] >= .5) score += 4
      if (f[60] && (f[14] || f[72])) score += 2
      if (country === "US" && f[0] === .625 && !f[60]) score += 2.5
      if (f[0] < .5 && !f[61]) score -= 5
    } else if (f[9] && f[8]) score += f[5] + f[42] + f[43] - f[44] + f[72]
  }
  return score
}
export async function open() {
  if (!import.meta.url || globalThis.navigator?.userAgent === "Cloudflare-Workers") {
    const { default: model } = await import("./model.bin")
    return create({ "model.bin": model })
  }
  const file = new URL("./model.bin", import.meta.url)
  if (file.protocol === "file:") {
    const bytes = await (await import("node:fs/promises")).readFile(file)
    const model = bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    return create({ "model.bin": model })
  }
  const response = await fetch(file)
  if (!response.ok) throw Error("Model fetch failed (" + response.status + ")")
  return create({ "model.bin": await response.arrayBuffer() })
}

export async function create({ "model.bin": binary }) {
  const model = unpack(new Uint8Array(binary))
  return engine(model, WEIGHTS, CONFIDENCE, PAIRNET)
}

function compactCode(text, form) {
  const code = text.toUpperCase().replace(/[ -]/g, "")
  return code === form || code.startsWith(form) && /^(?:[A-Z]\d[A-Z]\d[A-Z]\d|[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2})$/.test(code)
}

export function engine(model, net, attestation, pair) {
  const inputs = new Float32Array(108)
  function run(text, detail) {
    if (typeof text !== "string" || !text || text.length > 512) return null
    let top = -Infinity, hit = null, features, second = -Infinity, winner, source, tokens
    const address = /\d/.test(text) ? addressCountries(text) : null
    const options = candidates(model, text, (f, lat, lng, country, i, j, two, option, parsed, parts) => {
      const prior = rankCandidate(net, f, country, text, address, two)
      f[83] = +(address?.has(country) ?? false)
      f[84] = prior / 8
      const shortCode = f[3] && f[30] && f[40]
      let score = prior + (pair && !f[8] && !shortCode ? logit(pair, f) : 0) + (option.corrected ? 40 : 0)
      if (shortCode && f[37] && f[31]) score += 15
      if (f[3] && f[38] && f[46]) score += 5
      if (f[3] && f[13] && f[21]) score -= 20
      if (f[3] && f[63] && f[13] && !f[66] && f[0] > .375) score -= 10
      if (score > top) {
        if (hit && (hit.lat !== lat || hit.lng !== lng)) second = top
        top = score
        features = f
        hit = { lat, lng, country, confidence: 0 }
        winner = option
        source = parsed
        tokens = parts
      } else if (hit.lat !== lat || hit.lng !== lng) second = Math.max(second, score)
    })
    if (hit) {
      const f = features
      const { i, j, id, kind, form } = winner
      const region = id >= 0 && kind !== 1 ? model.h.region(model.reg[id]) : null
      const city = id >= 0 ? model.h.name(id) : null
      const span = i >= 0 ? source.slice(tokens[i].index, tokens[j].index + tokens[j][0].length) : form
      hit.region = region || ""
      if (kind === 1) hit.name = model.h.countryNames[hit.country]
      else if (f[59]) hit.name = /^[a-z0-9 -]+$/i.test(text) && compactCode(text, form) ? text.trim().toUpperCase() : form
      else if (f[63]) hit.name = form
      else if (kind === 2 && region) hit.name = region
      else if (city && (kind === 3 || fold(city) === form || f[26] && !kind)) hit.name = city
      else hit.name = f[21] && form && i === j && /^[a-z]+$/.test(form) ? form[0].toUpperCase() + form.slice(1) : span

      // A country suffix can lie outside the gazetteer's city span.
      if (f[65]) {
        let best
        for (const option of options) {
          if (option.kind !== 0 || option.id < 0 || option.f[18] < 2 || option.country !== hit.country) continue
          if (best && best.f[18] >= option.f[18]) continue
          if (Math.hypot(option.lat - hit.lat, option.lng - hit.lng) < .2) best = option
        }
        if (best) {
          hit.name = model.h.name(best.id) || hit.name
          hit.region = model.h.region(model.reg[best.id]) || ""
        }
      }
      const margin = 1 / (1 + Math.exp(second - top))
      const match = 1 / (1 + Math.exp(-8 * f[84]))
      const signals = evidence(text, f, hit, address, match, margin, inputs)
      if (!attestation) hit.confidence = signals
      else hit.confidence = confidence(signals, logit(attestation, signals), text, winner.corrected)
      if (detail) {
        hit.exact = !f[21] && !f[26] // No spelling edit or alias, regardless of verification.
        hit.full = i === 0 && j === tokens.length - 1
        hit.source = kind
      }
    }
    return hit
  }
  return {
    forward: (text) => run(text, false),
    inspect: (text) => run(text, true),
    romanize(text, limit = 12) {
      const parts = text.trim().split(/[\s,،、，・·-]+/).filter(Boolean)
      if (!parts.length || parts.length > 4) return []
      const per = parts.map((p) => {
        const fk = fold(p)
        if (!fk) return []
        if (/^[a-z]+$/.test(fk)) return [fk]
        const out = []
        for (const v of variants(fk)) if (/^[a-z]+$/.test(v) && out.length < 3) out.push(v)
        romanize(fk, (f) => { if (!out.includes(f)) out.push(f); return out.length >= limit })
        return out
      })
      if (per.some((a) => !a.length)) return []
      if (parts.length === 1) return per[0].slice(0, limit)
      let combos = [""]
      for (const forms of per) {
        const next = []
        for (const c of combos) for (const f of forms.slice(0, 2)) next.push(c ? c + " " + f : f)
        combos = next.slice(0, limit)
      }
      return combos
    },
    variants(text, limit = 24) {
      const fk = fold(text)
      if (!/^[a-z]{4,32}$/.test(fk)) return []
      const out = []
      const add = (f) => { if (f && f !== fk && f.length >= 3 && !out.includes(f)) out.push(f); return out.length >= limit }
      for (const v of variants(fk)) if (add(v)) return out
      respell(fk, add)
      return out
    },
  }
}

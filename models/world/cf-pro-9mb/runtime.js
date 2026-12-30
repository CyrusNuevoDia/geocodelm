import { addressLanguage } from "./language.js"
import { adminCodes, localRegions } from "./geo-context.js"
import { confidence, nonPlace, locationText } from "./confidence.js"
import { addressCountries } from "./address.js"
import { openSights } from "./sights.js"
import { openPostal } from "./postal.js"
import { variants, romanize, respell } from "./script.js"
import { repair, possible, edits } from "./spell.js"
import { fold, lookup, hash, contexts } from "./common.js"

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
const regionCodes = {
  canada: "",
  alberta: "ab",
  britishcolumbia: "bc",
  manitoba: "mb",
  newbrunswick: "nb",
  newfoundlandandlabrador: "nl",
  novascotia: "ns",
  ontario: "on",
  quebec: "qc",
  saskatchewan: "sk",
  princeedwardisland: "pe",
  newsouthwales: "nsw",
  victoria: "vic",
  queensland: "qld",
  westernaustralia: "wa",
  southaustralia: "sa",
  tasmania: "tas",
  australiancapitalterritory: "act",
  northernterritory: "nt",
}
const filler = new Set(
  "in near downtown city of area town village municipality district province region county state".split(" "),
)
const street = new Set(
  "road avenue lane boulevard street rue via calle rua plaza place drive ave st rd av blvd dr route highway strasse str jalan jl no".split(
    " ",
  ),
)
function unpack(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  const start = 8 + view.getUint32(0, true),
    end = start + view.getUint32(4, true)
  if (start <= 8 || end <= start || end >= bytes.length) throw Error("Invalid or truncated model")
  const data = bytes.subarray(8, start)
  const sight = openSights(bytes.subarray(start, end)),
    postal = openPostal(bytes.subarray(end))
  let p = data.indexOf(10) + 1
  const h = JSON.parse(new TextDecoder().decode(data.subarray(0, p - 1)))
  const { N, dict, countries } = h
  const lat = new Float32Array(N),
    lng = new Float32Array(N),
    reg = new Uint16Array(N)
  function delta() {
    let v = 0,
      s = 0,
      b
    do {
      b = data[p++]
      v |= (b & 127) << s
      s += 7
    } while (b & 128)
    return (v >>> 1) ^ -(v & 1)
  }
  const airports = Uint32Array.from({ length: 26 ** 3 }, word),
    centers = new Uint32Array(dict.length)
  let a = 0
  const hints = new Map()
  function hint(k, c) {
    if (k) {
      let l = hints.get(k)
      if (!l) hints.set(k, (l = []))
      if (!l.includes(c)) l.push(c)
    }
  }
  for (const [cc, v] of Object.entries(countries)) {
    hint(cc.toLowerCase(), cc)
    v.forEach((s, i) => {
      if (i !== 2) hint(s, cc)
    })
  }
  dict.forEach(([cc, name, code, count], i) => {
    let x = 0,
      y = 0
    centers[i] = a + (count >> 1)
    for (let j = 0; j < count; j++) {
      x += delta()
      y += delta()
      lat[a] = x / 32
      lng[a] = y / 32
      reg[a++] = i
    }
    hint(name, i)
    hint(code, i)
    hint(adminCodes[cc]?.get(name), i)
    hint(localRegions[cc]?.[name], i)
    if (cc === "EE") hint(name.replace(/maa$/, "") + "maakond", i)
    if (cc === "CA" || cc === "AU") hint(regionCodes[name], i)
    const simple = name.replace(
      /(region|province|oblast|district|governorate|county|prefecture|state|department)$/,
      "",
    )
    if (simple !== name && simple.length >= 4) hint(simple, i)
  })
  function word() {
    p += 4
    return view.getUint32(8 + p - 4, true)
  }
  const ranks = data.subarray(p, (p += N))
  const offsets = new Uint32Array(h.amb)
  const lists = p
  let index = 0
  for (const [code, count] of h.counts.entries()) {
    for (let j = 0; j < count; j++) {
      offsets[index++] = (p << 4) + code
      p += 2 * code
    }
  }
  const high = p
  p += Math.ceil((high - lists) / 8)
  const tables = h.tables.map(({ n, seed, bits, width }) => {
    // These widths (32, 28 and 9) never straddle more than four bytes.
    // The canonical table is probed thousands of times per correction.
    // Give it a dense word array and read both other tables in place.
    const size = bits + width,
      offset = p,
      mask = 2 ** size - 1
    const at = (i) => {
      const bit = i * size
      return (view.getUint32(8 + offset + (bit >> 3), true) >>> (bit & 7)) & mask
    }
    p += Math.ceil((n * size) / 8) + 4
    const slots = size === 32 ? new Uint32Array(n) : null
    if (slots) for (let i = 0; i < n; i++) slots[i] = at(i)
    return { n, at, slots, seed, bits, mask: (1 << bits) - 1, scratch: new Uint32Array(6) }
  })
  const spell = new Uint32Array(new Uint8Array(data.subarray(p, p + contexts * 4)).buffer)
  return {
    rows: [],
    spell,
    airports,
    centers,
    h,
    lat,
    lng,
    reg,
    hints,
    ranks,
    offsets,
    lists,
    high,
    sight,
    postal,
    tables,
    data,
  }
}
export function candidates(model, text, emit) {
  const {
    airports,
    centers,
    h,
    lat,
    lng,
    reg,
    hints,
    ranks,
    offsets,
    lists,
    high,
    sight,
    postal,
    tables,
    data,
  } = model
  // Administrative suffixes delimit otherwise unsegmented CJK addresses.
  text = text
    .normalize("NFKC")
    .replace(/^(?:[\s"‘“📍]*(?:city of|town of|village of|downtown|near|in)\s+)/iu, "")
    .replace(/\s+area\s*$/i, "")
    .replace(/(?:จังหวัด|อำเภอ|ตำบล|เขต|แขวง|ถนน|หมู่ที่|ซอย|จ\.|อ\.|ต\.)(?=[ก-๛])/gu, " ")
    .replace(
      /(특별자치시|특별시|광역시|특별자치도|[가-힣]시|[가-힣]도|[가-힣]군|[가-힣]구)(?=[가-힣])/gu,
      "$1 ",
    )
    .replace(/^(?:中華人民共和国|中华人民共和国|中国|中國|日本国|日本|대한민국)(?=[一-龥가-힣])/u, "")
    .replace(
      /([市区區县県縣郡都府省州道镇鎮村町街路里鄉乡])(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu,
      "$1 ",
    )
  const parts = [...text.matchAll(/[\p{L}\p{M}]+/gu)]
  const n = parts.length
  if (n > 48) return
  const tokens = parts.map((m) => fold(m[0])),
    bounds = [1],
    hasNum = +/\d/.test(text)
  for (let i = 1; i < n; i++) {
    const gap = text.slice(parts[i - 1].index + parts[i - 1][0].length, parts[i].index)
    bounds.push(+/[,;/|\t\d]|\s-\s/.test(gap))
  }
  bounds.push(1)
  const info = [],
    spans = []
  for (let i = 0; i < n; i++) {
    let k = ""
    for (let j = i; j < n && j < i + 9; j++) {
      k += tokens[j]
      const hint = hints.get(k)
      const connective =
        hasNum &&
        j < n - 1 &&
        i === j &&
        !bounds[i + 1] &&
        /^(?:de|la|le|el|al|il|do|da|du|in|st|no|at|co|ru|an|on|to|via|van|san|dr|av|se|ul|is|am|so)$/.test(k)
      if (hint && !connective) info.push({ i, j, hint, k })
      if (k.length > 1 || /[^a-z]/.test(k)) spans.push([i, j, k])
    }
  }
  if (n > 9 && n <= 18) spans.push([0, n - 1, tokens.join("")])
  // Do not repair fragments of a complete place name merely because
  // one of its connecting words is also a country code (de, la, etc.).
  const whole = !hasNum && n > 1 && info.length && !bounds.slice(1, n).includes(1) && tokens.join("")
  const completeName =
    whole && lookup(tables[0], whole) >= 0 && lookup(tables[2], whole) === (hash(whole, 7491) & 511)
  const options = []
  const japanese = /[都府県道].+[市区郡町村]/.test(text)
  const structured = hasNum && (tokens.some((t) => street.has(t)) || /[,;]/.test(text))
  const allowRepair = !nonPlace.test(text)
  // Forward is synchronous. Reuse the numeric rows across calls while
  // bounding the memory retained after an unusually long address.
  function nextRow() {
    const i = options.length
    if (i >= 160) return new Float64Array(88)
    const row = (model.rows[i] ??= new Float64Array(88))
    return row.fill(0)
  }
  let qualifiedPlace = false
  const codes = hasNum ? postal(text) : []
  if (!n && (!/^\s*[0-9 -]{4,10}\s*$/.test(text) || text.trim().length < 4)) return
  const suffix = info.find((z) => z.j === n - 1 && z.hint.some((t) => typeof t === "string"))
  const compact = text.toUpperCase().replace(/[ -]/g, "")
  const endCode = Math.max(-1, ...codes.map((c) => compact.lastIndexOf(c.code)))
  // 0–58 describe the span and its hints. 59–67 add postal and sight
  // evidence. 68–81 cover agreement, address structure and script.
  // 82–87 are rule-only flags: CJK suffix, precise postcode, agreement
  // on a full name, house number, rural locality and Japanese municipality.
  function collect(f, lat, lng, country, i, j, two, code) {
    const suffixCC = +(suffix?.hint.includes(country) ?? false)
    const outside = +((suffix && suffix.i > j) || false)
    f[72] = suffixCC * outside
    f[73] = outside
    f[74] = +!!two
    f[75] = +(!!code && compact.lastIndexOf(code) === endCode)
    f[76] = +/^[A-Z]+$/.test(text)
    f[77] = +/[^a-zA-Z0-9 .,'’\-/]/.test(text)
    f[78] = +(i >= 0 && j === n - 2)
    f[79] = +/\d.*\d{4}/.test(text)
    f[80] = +(!!code && /^(US|DE|FR|IT|BR|GB|ES|JP|IN|CA|NL|AU)$/.test(country))
    f[81] = +(!!code && country === "US")
    f[82] = +(i === j && i >= 0 && /(?:[一-龥][市都]|[가-힣]시)$/.test(parts[i][0]))
    // A leading house number can coincide with a valid postcode on
    // another continent. Preserve leading ZIP + city and formatted codes.
    const house =
      code &&
      /^\d{4,5}$/.test(code) &&
      text.trimStart().startsWith(code) &&
      ((n >= 3 && f[47]) ||
        /\b(?:st|street|rd|road|apt|highway|hwy|parkway|pkwy|court|ct|drive|dr|way|lane|ln|terrace|avenue|ave|blvd)\b/i.test(
          text,
        )) &&
      !/^\d{4} [A-Z]{2}\b/.test(text.trimStart())
    f[85] = +!!house
    options.push({ f, lat, lng, country, i, j, two })
  }
  for (const code of codes) {
    const hint = info.some((z) => z.hint.includes(code.country))
    const area = info.some((z) => z.hint.some((t) => typeof t === "number" && h.dict[t][0] === code.country))
    const f = nextRow()
    f[0] = code.code.length / 8
    f[1] = n / 5
    f[3] = +!n
    f[8] = 1
    f[14] = +hint
    f[34] = +hint
    f[15] = +area
    f[47] = +/[,;]/.test(text)
    f[11] = +tokens.some((t) => street.has(t))
    f[59] = 1
    f[60] = code.guess
    f[61] = +/[A-Z]/.test(code.code)
    f[62] = Math.min(codes.length, 10) / 5
    collect(f, code.lat, code.lng, code.country, -1, -1, false, code.code)
    f[83] = +!!code.precise
  }
  for (const [i, j, key] of spans) {
    let known = 0,
      streetCount = 0
    for (let b = 0; b < n; b++) {
      if (b >= i && b <= j) continue
      if (filler.has(tokens[b])) {
        known++
        continue
      }
      if (street.has(tokens[b])) streetCount++
      for (const z of info)
        if ((z.j < i || z.i > j) && z.i <= b && z.j >= b) {
          known++
          break
        }
    }
    const unknown = n - (j - i + 1) - known
    const single = i === 0 && j === n - 1
    const crossesHint = info.some(
      (z) => z.i >= i && z.j <= j && ((z.i > i && bounds[z.i]) || (z.j < j && bounds[z.j + 1])),
    )
    const isHint = +hints.has(key)
    let resolved = false,
      landmark = false
    const localStreet = +(street.has(tokens[i]) || street.has(tokens[j]))
    function add(id, rank, amb, order, edit, alias, kind = 0, poi) {
      let rg = reg[id],
        cc = poi?.country ?? h.dict[rg][0],
        country = 0,
        region = 0,
        foreign = 0,
        after = 0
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
      if ((country || region) && kind === 0 && edit !== 7) {
        resolved = true
        if (!edit && !unknown && key.length > 3) qualifiedPlace = true
      }
      const features = nextRow()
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
      features[43] = +/\d/.test(text.slice(0, parts[i].index))
      features[44] = +/\d/.test(text.slice(parts[j].index + parts[j][0].length))
      features[45] = +(key === h.countries[cc]?.[2])
      features[46] = +(key === h.dict[rg]?.[1])
      features[47] = +/[,;]/.test(text)
      features[48] = +(i === 0 && n > 1 && bounds[j + 1])
      features[49] = +(edit === 6)
      features[50] = +(edit === 1)
      features[51] = +(i > 0 && bounds[i])
      features[52] = +(j + 1 < n && bounds[j + 1])
      features[53] = +(known === 0)
      features[54] = +(key.length >= 7)
      features[55] = +(n > 1 && j === n - 1 && i > 0 && bounds[i])
      features[56] = +(j === n - 1 && i > 0 && !localStreet)
      features[57] = +(i === 0 && j < n - 1 && !localStreet)
      features[58] = +(filler.has(tokens[i]) || filler.has(tokens[j]))
      features[63] = +!!poi
      features[64] = poi ? (poi.views - 12) / 4 : 0
      features[65] = +(poi?.kind === 1)
      features[66] = +(poi?.kind === 2)
      features[67] = +(poi?.kind === 3)
      features[86] = +(poi?.kind === 5)
      features[87] = +(japanese && cc === "JP" && i > 0 && /[市区町村]$/.test(parts[j][0]))
      collect(features, poi?.lat ?? lat[id], poi?.lng ?? lng[id], cc, i, j, edit === 7)
    }
    function match(s, edit, alias = false) {
      const v = lookup(tables[+alias], s)
      if (v < 0 || (!alias && lookup(tables[2], s) !== (hash(s, 7491) & 511))) return false
      if (v < h.N) add(v, ranks[v], false, 0, edit, alias)
      else {
        const a = offsets[v - h.N]
        if (a === undefined) return false
        for (let u = 0; u < (a & 15); u++) {
          const b = (a >>> 4) + 2 * u,
            t = (b - lists) >> 1
          const id = data[b] + 256 * data[b + 1] + 65536 * ((data[high + (t >> 2)] >> (2 * (t & 3))) & 3)
          add(id, ranks[id], true, u, edit, alias)
        }
      }
      return true
    }
    if (
      (single ||
        (key.length >= 3 &&
          (hasNum ? bounds[i] && bounds[j + 1] : unknown === 0 || key.length >= text.length * 0.45))) &&
      n <= 18
    ) {
      let poi = sight(
        parts
          .slice(i, j + 1)
          .map((m) => m[0])
          .join(" "),
      )
      if (single && (hasNum || /[、・市区県郡都府省州道町]/.test(text))) poi = sight(text) ?? poi
      if (single && !poi && /^[ァ-ヿー]{3,}$/.test(text)) {
        const state = sight(text + "州")
        if (state?.kind === 2) poi = state
      }
      if (single && !poi && n > 1) {
        const stripped = text
          .replace(/^\d+[a-z]?\s+/i, "")
          .replace(/\s*\([^()]*\)\s*$/, "")
          .trim()
        if (stripped !== text) poi = sight(stripped)
      }
      if (!single && hasNum && bounds[i] && bounds[j + 1] && j > i)
        poi = sight(text.slice(parts[i].index, parts[j + 1]?.index ?? text.length)) ?? poi
      landmark = !!poi && (poi.kind === 0 || poi.kind === 3 || poi.kind === 4) && j > i
      if (poi) add(-1, 0, false, 0, 0, false, 4, poi)
    }
    if (isHint && (key.length >= 3 || single)) {
      for (const target of hints.get(key)) {
        if (typeof target === "string") {
          if (h.heads[target] != null) add(h.heads[target], 0, false, 0, 0, false, 1)
        } else if (key.length > 3) add(centers[target], 0, false, 0, 0, false, 2)
      }
    }
    if (/^[a-z]{3}$/.test(key) && i === j && (/^[A-Z]{3}$/.test(parts[i][0]) || /airport/i.test(text))) {
      const code =
        airports[(key.charCodeAt(0) - 97) * 676 + (key.charCodeAt(1) - 97) * 26 + key.charCodeAt(2) - 97]
      if (code) add(code - 1, 0, false, 0, 0, false, 3)
    }
    let exact = match(key, 0)
    let expanded = key
    let aliasHit = !exact && match(key, 0, true)
    if (!exact && /[市区區县県縣郡都府省州道镇鎮村町街路里鄉乡시군구]$/.test(key) && key.length > 2) {
      const root = key.replace(/(?:특별자치시|특별시|광역시|.)$/, "")
      aliasHit = match(root, 0, true) || aliasHit
      if (japanese && i > 0 && j === i) {
        const town = sight(parts[i][0].slice(0, -1))
        if (town?.country === "JP") add(-1, 0, false, 0, 0, false, 4, town)
      }
    }
    if (!completeName && !exact && !aliasHit && key.length >= 4 && unknown === 0)
      exact = match(key + "city", 1)
    if (!exact && !aliasHit && single && !structured && !landmark && key.length >= 5 && key.length <= 14) {
      edits(key, model.spell, (s, op) => {
        if (op === 3 || op === 2 || op === 4) {
          if (!possible(s + "city", model.spell)) return
          const v = lookup(tables[0], s + "city")
          if (v >= 0 && v < h.N && ranks[v] >= 2) match(s + "city", op)
        }
      })
    }
    if (!exact && j > i) {
      expanded = tokens
        .slice(i, j + 1)
        .map((t) => abbreviations[t] || t)
        .join("")
      if (expanded !== key) exact = match(expanded, 0)
    }
    if (!completeName && !exact && !aliasHit && (unknown === 0 || (bounds[i] && bounds[j + 1]))) {
      for (const form of variants(key))
        if (form.length >= 3 && match(form, 1)) {
          exact = true
          break
        }
      if (!exact) {
        romanize(key, match)
        if (!hasNum && (single || (known && bounds[j + 1] && bounds[i]))) respell(key, match)
      }
    }
    if (
      !completeName &&
      !crossesHint &&
      // A miss on an entire street + locality is not a misspelled town.
      !(structured && (single || localStreet || bounds.indexOf(1, i + 1) <= j)) &&
      (!exact || (known && !resolved)) &&
      unknown === 0 &&
      n < 12 &&
      (!isHint || known) &&
      (!i || bounds[i] || known) &&
      (!single || !aliasHit || key.length >= 5)
    ) {
      let one = false
      if (key.endsWith("city") && key.length > 7) {
        edits(key.slice(0, -4), model.spell, (s, op) => {
          if (possible(s, model.spell) && match(s, op)) one = true
        })
      }
      if (expanded !== key) {
        edits(expanded, model.spell, (s, op) => {
          if (possible(s, model.spell) && match(s, op)) one = true
        })
      }
      edits(key, model.spell, (s, op) => {
        if (possible(s, model.spell) && match(s, op)) one = true
      })
      if (
        allowRepair &&
        !landmark &&
        !qualifiedPlace &&
        !resolved &&
        (!hasNum || (n < 6 && !codes.some((c) => c.precise))) &&
        !isHint &&
        !exact &&
        !aliasHit &&
        ((single && !one && key.length >= 6) ||
          (known && info.some((z) => (z.j < i || z.i > j) && z.k.length >= 2)))
      )
        repair(key, model.spell, match)
    }
  }
  for (const a of options) {
    const { f, lat, lng, country, i, j, two } = a
    if (options.length <= 160) {
      const scale = Math.cos((lat * Math.PI) / 180)
      for (const b of options) {
        if (b === a || b.country !== country || b.f[21]) continue
        const d = (lat - b.lat) ** 2 + ((lng - b.lng) * scale) ** 2
        const near = d < 0.045 ? 3 : d < 0.25 ? 2 : d < 2 ? 1 : 0
        if (b.f[59]) {
          if (f[59]) continue
          f[69] = Math.max(f[69], near)
          f[70] = Math.max(f[70], 2 - b.f[60])
        } else if (f[3] && b.f[3] && !f[21] && !f[59] && near === 3 && f[63] !== b.f[63]) {
          // A sight and a city or airport can agree on a short name.
          // Keep this out of the net trained on disjoint spans.
          f[84] = 1
        } else if (b.i > j || b.j < i) {
          f[68] = Math.max(f[68], near)
          f[71] = Math.max(f[71], 1 + b.f[18] / 3)
        }
      }
    }
    emit(f, lat, lng, country, i, j, two)
  }
}
export async function open(input) {
  if (input == null) {
    const url = new URL("model.bin", import.meta.url)
    if (url.protocol !== "file:") throw Error("Pass the local model to create(files)")
    input = await process.getBuiltinModule("fs/promises").readFile(url)
  }
  return create({ "model.bin": input })
}

export function create(files) {
  const input = files["model.bin"]
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.length !== MODEL_LENGTH) throw Error("Missing or truncated model.bin")
  const model = unpack(bytes)
  const net = WEIGHTS
  function logit(net, f) {
    let score = net.bias
    for (const row of net.rows) {
      let v = row[1]
      for (let j = 0; j < row.length - 2; j++) v += row[j + 2] * f[j]
      if (v > 0) score += v * row[0]
    }
    return score
  }
  return {
    forward(text) {
      if (typeof text !== "string" || !text || text.length > 512) return null
      text = locationText(text)
      let top = -Infinity,
        hit = null,
        features,
        second = -Infinity
      let evidence = 0,
        precisePlace
      const address = /\d/.test(text) ? addressCountries(text) : null
      const properName = !address && /^\p{Lu}\p{Ll}/u.test(text)
      const language = address && addressLanguage(text, model.h.profiles)
      const ruralCA = address?.has("CA") && /\b[a-z]0[a-z] ?\d[a-z]\d\b/i.test(text)
      candidates(model, text, (f, lat, lng, country, i, j, two) => {
        const full = f[3],
          edit = f[21],
          sight = f[63],
          code = f[59],
          airport = f[39]
        const local = !sight && !code && !f[37] && !f[38]
        if (!edit && full && local && !airport && !f[26]) evidence |= 2
        if (sight && f[65] && (full || (f[34] && f[32])) && !f[8]) precisePlace = { country, lat, lng }
        if (code && (f[83] || f[68] >= 2)) evidence |= 8
        let score = logit(net, f) + f[72] + 0.5 * f[69]
        if (full && !edit) {
          if (f[37]) score += f[31] ? 12 : 15
          if (f[31] && f[40] && f[18] === 3 && local) score += 4
          if (f[40] && f[30] && !f[31] && f[18] >= 2 && f[26] && !f[20]) score += 3
          // A state or a monument may borrow the city's name. Prefer
          // the leading populated place when the query is unqualified.
          if (local && !airport && !f[8] && !f[20]) {
            if (f[18] === 3) score += f[46] ? 6 : 1.5
            if (f[45] && f[18] >= 2) score += 4.5
          }
          if (local && f[18] === 3 && f[20]) score += 0.9
          if (local && f[84] && f[18] && f[12]) score += 1
          if (local) score += airport ? 3 : f[26] ? 9 : 10.4
          // For homonyms, two independent indexes placing the same
          // name nearby outweigh a population-only tie breaker.
          if (properName && f[84]) score += f[27] ? 1 : 4.5
          if (properName && sight && !f[13] && !f[30] && !f[86] && !f[47]) score += 2
        }
        if (f[34] && f[32] && local) score += edit ? 3 : 8
        if (full && !edit && local && f[2] && !f[26] && !f[8] && !f[47] && !f[12]) score += 1.5
        if (local && !edit && !f[8] && f[32] && f[34] && f[6] && f[7]) score += 1.5
        if (f[15] && !code) score += edit ? 1 : 3
        if (local && !edit && !f[8] && f[5] && f[11] && !f[12] && !f[30] && f[9] >= 2) {
          if (f[35] || f[42]) score += 3 + f[18]
        }
        if (local && !edit && f[18] && !full && !f[8] && f[4] && !f[12]) {
          if (f[32] && !f[34] && !f[16]) score += f[18] + 2
          if (f[32] && / city$/i.test(text) && f[78]) score += 6
          if (f[9] <= 2 && / (?:international |regional )?airport$/i.test(text)) score += 4 + f[18]
        }
        if (edit) {
          if (two) score += full ? 2 : -1.5
          if (f[34] && f[32] && !f[8]) score += 2.5
          if (f[49] || f[50]) score -= 1.3
          if (f[32] && f[34] && !f[8] && (f[24] || f[23] || f[25] || f[22])) score += 1.5
          if (full && !two && (f[22] || f[23] || f[25] || f[24])) score += 1
          if (f[34] && !f[8] && f[32] && f[6] && f[7]) score += 1.5
          if (f[34] && f[32] && (f[14] >= 2 || f[15])) score += 1.5
          if (full && f[0] >= 1 && !f[26]) score += 1.8
          if (f[18]) score += 0.5
          if (f[23] && f[18] >= 2 && full && !two && !f[8]) score += 2
          if (f[15] && f[32] && f[6] && f[7]) score += 2
          if (full && !f[26]) score += 1.65 + 0.8 * f[23] + 0.8 * f[22] + 0.5 * f[25]
        }
        if (sight) {
          // Prefer a well-known landmark to a homonymous small town.
          score += 3 * f[64] + 2.4 * f[2] - 4 * f[8] + full - 1.7 * f[65]
          if (f[67] && full && !f[31]) {
            if (f[40] && f[0] <= 0.5) score += 10
            else if (f[2] || f[30]) score += 5
            else score -= 6
          }
          if (full && f[8] && f[2] && f[12] && f[64] > 1 && !f[47]) score += 4
          if (f[31] && f[13]) score -= 4
          if (full && !f[65] && !f[66] && f[2] && !f[47]) score += 1.5
          if (!full && f[2] && !f[65] && !f[66] && !f[8]) score += f[68]
          if (!full && f[65] && !f[68] && !f[34]) score -= 2
          if (f[34] && !full) score -= 1.5
          if (full && f[65] && f[8] && /\b(?:sector|district|arrondissement|zona|zone)\b/i.test(text))
            score += 12
          if (!f[65] && !f[66] && (full || (f[32] && f[34])) && (f[2] || f[67])) {
            score += 3 + 3 * f[72] + 3 * f[8]
          }
          if (f[65] && full && !f[8]) score += f[27] ? 1.5 : 0.5
          if (!full && f[67] && f[40] && f[68]) {
            score += 5
            if (/\([A-Z]{3}\)/.test(text)) score += 10
          }
          // A named feature with a matching town or a country qualifier
          // usually gives better coordinates than its enclosing city.
          if (f[2] && !f[65] && !f[66] && !f[8]) {
            if (f[68] >= 2 || (f[72] && f[32])) score += 3
            if (full && f[84]) score += 1.5
          }
          if (full && f[64] >= 1 && !f[65] && !f[66] && !f[67] && !f[2] && !f[8]) score += 2
          if (f[34] && f[32] && !f[65] && !f[66] && f[72] && f[2]) score += 2
          if (f[66] && !full && !f[34] && !f[68]) score -= 3
          if (!full && f[67] && f[40] && /airport|international|terminal/i.test(text)) score += 9
          if (full && f[64] > 1.6 && !f[65]) score += 4
        }
        if (local && full && edit && !f[26] && !two) score += 0.7
        if (f[38] && !full && !f[68]) score -= 1

        if (f[82] && !edit && !f[38] && !full) score += 6
        if (address) {
          if (!full && !f[83]) score += language(country)
          // Rural Canadian forward sortation areas can cover hundreds of
          // kilometres. Prefer a named locality within the same area.
          if (ruralCA && country === "CA" && !edit && !code && !f[12] && f[69] && (f[42] || f[4] || f[15]))
            score += 26
          if (f[59] && f[75] && !f[60] && !f[68] && f[0] >= 0.5) {
            if (f[72] || address.has(country)) score += 2
            if (f[79] && f[81]) score += 2
          }
          if (local && f[9] && (f[42] || f[5]) && f[34] && !edit && !f[12]) score += 2
          if (
            f[59] &&
            !f[85] &&
            f[0] <= 0.5 &&
            !f[83] &&
            !f[68] &&
            /^\s*\d{1,4}\s+.*\b(?:street|road|lane|avenue|drive|blvd|rd|ave|st|dr|ln)\b/i.test(text)
          )
            score -= 7
          if (f[59] && f[75] && f[72] && !f[60] && f[0] >= 0.5) score += 3
          if (f[59] && f[83] && !f[60]) score += 3
          if (f[59] && f[0] >= 0.5 && !f[60] && address.has(country) && address.size === 1) score += 3
          if (!f[59] && f[42] && !f[12] && f[18] && !edit && !f[38]) score += 1.5
          if (local && !edit && !f[12] && f[0] >= 0.5 && !full) {
            score += 1.5 * f[42] + f[18] * 0.7 + f[15] + f[69]
            if (f[35] && !f[6]) score -= 3
            // In a run-on address the locality usually immediately
            // precedes the final province, after the street address.
            if (f[17] && f[78] && !f[4] && f[43] && f[15]) score += 4
            if (f[4] && f[43] && f[9] && f[17] && !f[7]) score -= 2
          }
          if (code && !f[60] && f[0] >= 0.5 && (f[72] || f[83])) score += 3
          if (code && f[68] === 3) score += 3
          if (sight && !full && (f[65] || f[66]) && f[42]) score += 3

          if (f[27] && f[82] && !edit && !sight) score += 4
          if (f[27] && !edit && !sight && !f[38] && f[18] && f[4] && /[가-힣ぁ-ヿ一-龥]/.test(text))
            score += 1.5
          if (code && f[75] && f[0] >= 0.5 && f[15] && !f[60] && !f[68] && !f[14] && !f[83]) score -= 2
          if (f[27] && !edit && !f[82] && f[18] && f[4] && /[ก-๛א-תء-ي]/u.test(text)) score += f[18]
          if (
            f[59] &&
            f[0] >= 0.5 &&
            f[75] &&
            !f[60] &&
            address.has(country) &&
            /[가-힣ぁ-ヿ一-龥а-яёก-๛]/i.test(text)
          )
            score += 4
          if (f[27] && /[一-龥]/.test(text) && f[26] && f[18]) score += 2 + f[18] + f[4]
          if (f[59] && f[75] && !f[60] && f[0] >= 0.5 && address.has(country)) score += 1.5
          if (f[59] && country === "JP" && f[0] === 0.875 && !f[60]) score += 6
          if (f[27] && f[26] && f[18]) score += f[18] + f[4]
          if (f[59] && f[75] && f[0] >= 0.5 && f[79]) score += 1.5
          if (address.has(country)) score += 2.5
          if (f[59]) {
            if (f[83]) score += 5
            if (f[85] && !f[68] && !f[83]) score -= 20
            score += 2 * f[75] + 2 * f[72] + 2 * f[61] + 1.5 * f[15] + 2 * f[68] - 2 * f[60]
            if (address.has(country) && f[75] && f[0] >= 0.5) score += 4
            if (country === "US" && f[0] === 0.625 && !f[60] && (!address.size || address.has("US")))
              score += 2.5
            if (f[0] === 0.5 && !f[60] && address.has(country)) {
              if (country === "AT" && /gasse|straße/i.test(text)) score += 3
              if (country === "CH" && /strasse|gässli/i.test(text)) score += 3
              if (country === "AU" && /^\d+ [a-z ]+ (?:street|road|avenue|st|rd)\b/i.test(text)) score += 2
            }
            if (f[0] < 0.5 && !f[61]) score -= 5
          } else if (f[9] && f[8]) score += f[5] + f[42] + f[43] - f[44] + f[72]
        }
        // A region is context for a town, even when the local spelling
        // is absent from the administrative dictionary.
        if (!full && !edit && !code) {
          if (f[66] && f[5] && f[47] && f[71]) score -= 8
          if (f[6] && f[7] && f[47] && !f[5] && !f[12] && (local || f[65]) && f[71])
            score += 3 + 2 * f[68]
          if (f[87]) score += 14
          if (f[86]) score += (f[5] || (f[6] && f[7]) ? 10 : 4) + 2 * (f[69] + f[68])
          if (country === "IT" && !f[5] && f[68] && (address?.has(country) || /\(.*\)$/.test(text))) score += 7
        }
        if (full && f[86]) score += 6
        if (full && sight && f[65] && !f[8] && !f[47] && !f[30] && !f[13] && f[27]) score += 2
        if (score > top) {
          if (hit && (hit.lat !== lat || hit.lng !== lng)) second = top
          top = score
          features = f
          hit = { lat, lng, country, confidence: 0 }
        } else if (hit.lat !== lat || hit.lng !== lng) second = Math.max(second, score)
      })
      if (hit) {
        if (
          precisePlace &&
          precisePlace.country === hit.country &&
          !features[59] &&
          !features[63] &&
          Math.hypot(
            hit.lat - precisePlace.lat,
            (hit.lng - precisePlace.lng) * Math.cos((hit.lat * Math.PI) / 180),
          ) < 0.065
        ) {
          hit.lat = precisePlace.lat
          hit.lng = precisePlace.lng
        }
        hit.confidence = confidence(text, features, evidence, top, second)
      }
      if (hit?.country === "DD") hit.country = "DE"
      return hit
    },
  }
}
export { unpack }

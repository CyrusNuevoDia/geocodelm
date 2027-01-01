import { plain, streetKey, numberKey } from "./names.mjs"
import { metres } from "./search.mjs"

// Match the Latin output of plain(), which also strips accents and turns đ into d.
const latin = "a b v g d d e z z i j k l lj m n nj o p r s t c u f h c c dz s".split(" ")
const serbian = Object.fromEntries([..."абвгдђежзијклљмнњопрстћуфхцчџш"].map((c, i) => [c, latin[i]]))
const english = new Set(["US", "CA", "NZ", "AU", "SG", "HK"])

function equivalents(groups) {
  const map = new Map()
  for (const group of groups.split(/\s+/)) {
    const words = group.split("/")
    for (const word of words) map.set(word, words[0])
  }
  return map
}

const streetTypes = equivalents(`st/street/rue/calle/carrer/rua/r/c/ulica/ul/via/cl/str/strasse
ave/av/avenue/avenida/avinguda/avda/viale blvd/boulevard/boul/bulevar/bd
pl/plazuela/place/platz/plaza/plz/placa/piazza/praca/pc ch/chemin/camino/caminho imp/impasse
rte/route all/allee lg/largo tv/travessa/traversa bc/beco estr/estrada/est rod/rodovia al/alameda
pct/praceta ctra/carretera pso/paseo/passeig priv/privada prol/prolongacion psje/pasaje/pje
ronda travesia escnh/escadinhas urbanizacion/urbanitzacio/urb cc/calcada vr/vereda andador circuito corso strada nam/namestie`)
const endings =
  equivalents(`ave/av/avenue st/street dr/drive blvd/boulevard rd/road ln/lane hwy/highway ct/crt/court
pl/place ter/terr/terrace cir/circle trl/trail cres/crescent pkwy/pky/parkway sq/square way/wy expy/expressway
gdns/gardens hl/hill xing/crossing ctr/center tpke/turnpike rte/route ext/extension hts/heights plz/plaza pt/point
cmns/commons loop rdg/ridge lndg/landing vw/view vly/valley crk/creek jct/junction spg/spring bch/beach cl/close
pde/parade grv/grove cmn/common park/pk path walk row run mews bend/bnd gate`)
const directions = equivalents(
  "n/north/norte s/south/sur e/east/este/oriente w/west/oeste/poniente/ouest ne/northeast se/southeast nw/northwest sw/southwest",
)
const particles = new Set(
  "de del della delle di dei degli dell d da do dos das la las el los les le des du l a o os as the al dels en y".split(
    " ",
  ),
)
const titles = equivalents(`dr/doctor/docteur/doutor/doktor/doktora gen/general/generala
sr/senhor/senor sra/senhora/senora nsa/nossa fr/frei eng/engenheiro prof/professor/profesor/profr
sta/santa/ste/sainte sto/santo/san/sant/saint/sint ks/ksiedza sw/swietej/swietego
ir/ingenieur burg/burgemeester mr/meester`)

function languageNumbers(...strings) {
  const result = new Map()
  for (const s of strings) s.split(" ").forEach((word, i) => result.set(word, String(i + 1)))
  return result
}

const numbersEN = languageNumbers(
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty",
  "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth",
)
const numbersES = languageNumbers(
  "uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte",
  "primera segunda tercera cuarta quinta sexta septima octava novena decima",
)
const numbersPT = languageNumbers(
  "um dois tres quatro cinco seis sete oito nove dez onze doze treze catorze quinze dezesseis dezessete dezoito dezenove vinte",
)
const numbersIT = languageNumbers(
  "uno due tre quattro cinque sei sette otto nove dieci undici dodici tredici quattordici quindici sedici diciassette diciotto diciannove venti",
  "prima seconda terza quarta quinta sesta settima ottava nona decima",
)
const numbersFR = languageNumbers(
  "un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize",
)
const numerals = {
  PT: numbersPT,
  BR: numbersPT,
  FR: numbersFR,
  IT: numbersIT,
  ES: numbersES,
  MX: numbersES,
  CL: numbersES,
  UY: numbersES,
}
const modifiers = {
  PT: equivalents("s/sao/santa/santo/sta/sto br/bairro cc/calcada escnh/escadinhas d/dom cor/coronel vr/vereda"),
  CA: equivalents("park/parc cre/croissant/crescent/cres cir/cercle/circle"),
  ES: equivalents("travesia/travessia pto/puerto gl/general urbanizacion/urb plazuela/plaza ronda"),
}

function token(cc, word) {
  const n = (english.has(cc) ? numbersEN : numerals[cc])?.get(word)
  if (n) return n
  if (numerals[cc] && /^\d+[ao]$/.test(word)) return word.slice(0, -1)
  return modifiers[cc]?.get(word) ?? titles.get(word) ?? word
}

// Keep type and direction for ranking. Removing them outright merges e.g. Pine St and Pine Ave.
function parse(cc, street) {
  let text = street.toLowerCase().replace(/\s*\([^)]*\)/g, " ")
  if (/^(FR|BE|ES|IT)$/.test(cc)) text = text.replace(/\b[dl][’']/g, " ")
  if (cc === "RS") text = text.replace(/[а-яђјљњћџ]/g, (c) => serbian[c] ?? c)
  const words = (text.replace(/['’]/g, "").match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).map(plain)
  let type = "",
    dir = ""
  if (english.has(cc) || cc === "MX") {
    if (words.length > 1 && directions.has(words.at(-1))) dir = directions.get(words.pop())
    if (words.length > 1 && directions.has(words[0])) dir = directions.get(words.shift())
  }
  if (english.has(cc)) {
    for (let i = 0; i < words.length; i++) words[i] = words[i].replace(/^(\d+)(?:st|nd|rd|th)$/, "$1")
    if (words.length > 1 && !/^(le|the)$/.test(words[0]) && endings.has(words.at(-1))) {
      type = endings.get(words.pop())
    } else if (words.length > 1 && /^(highway|hwy|route|rte)$/.test(words[0])) {
      type = endings.get(words.shift())
    }
  }
  if (words.length > 1 && (!english.has(cc) || cc === "CA") && streetTypes.has(words[0])) {
    const prefix = streetTypes.get(words.shift())
    type ||= prefix
  }
  if (words.length > 1 && /^(ulica|ul)$/.test(words.at(-1))) type = streetTypes.get(words.pop())
  if (cc === "CA" && words[0] === "parc" && words.length > 1) {
    words.shift()
    words.push("park")
  }
  const important = words.filter((t) => !particles.has(t))
  const tokens = (important.length ? important : words).map((t) => token(cc, t))
  return { core: tokens.join(""), tokens, type, dir }
}

function alternatives(cc, name) {
  // Bilingual labels use a spaced dash. Keep the entire label too.
  const parts = name.split(/\s+[-–—/]\s+/)
  return (parts.length === 1 ? parts : [name, ...parts]).map((s) => parse(cc, s)).filter((a) => a.core)
}

function qualifierScore(a, b) {
  const type = a.type === b.type ? 0 : a.type && b.type ? 0.12 : 0.035
  const dir = a.dir === b.dir ? 0 : a.dir && b.dir ? 0.23 : 0.05
  return 1 - type - dir
}

function features(a) {
  const value = "^" + a.core + "$"
  const grams = new Set()
  for (let i = 0; i < value.length - 2; i++) grams.add(value.slice(i, i + 3))
  for (const t of a.tokens) if (t.length > 1) grams.add(":" + t)
  return grams
}

function editSimilarity(a, b) {
  if (a.length > 128 || b.length > 128) return 0
  const row = new Uint16Array(b.length + 1)
  for (let j = 0; j <= b.length; j++) row[j] = j
  for (let i = 1; i <= a.length; i++) {
    let diagonal = i - 1
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]
      row[j] = a[i - 1] === b[j - 1] ? diagonal : 1 + Math.min(row[j - 1], above, diagonal)
      diagonal = above
    }
  }
  return 1 - row[b.length] / Math.max(a.length, b.length)
}

function nameScore(q, a) {
  const s = q.tokens,
    t = a.tokens
  let common = 0,
    total = 0,
    whole = 0
  for (const u of s) {
    const w = Math.min(u.length, 8)
    total += w
    if (t.includes(u)) common += w
  }
  for (const v of t) whole += Math.min(v.length, 8)
  const agreement = Math.min(1, (2 * common) / (whole + total))
  let score = Math.max(editSimilarity(q.core, a.core), agreement)

  // People’s names often keep the surname while losing titles or shrinking to initials.
  const last = s.at(-1),
    other = t.at(-1)
  if (last.length >= 4 && other.length >= 4) {
    if (last === other) score = Math.max(score, 0.67 + 0.28 * agreement)
    else if (s.length === 1 || t.length === 1) score = Math.max(score, 0.85 * editSimilarity(last, other))
  }
  if (s.length > 1 && t.length > 1 && s[0] === t[0] && last !== other) score -= 0.05
  if (
    s.length === t.length &&
    s.every((word, i) => word === t[i] || (word[0] === t[i][0] && Math.min(word.length, t[i].length) === 1))
  ) {
    score = Math.max(score, 0.94)
  }
  const shorter = Math.min(total, whole)
  if (common >= 3 && common >= shorter) score = Math.max(score, 0.74 + 0.23 * agreement)
  else if (common >= 4 && common >= shorter * 0.45) score = Math.max(score, 0.52 + 0.42 * agreement)
  if (Math.min(q.core.length, a.core.length) >= 5 && (q.core.startsWith(a.core) || a.core.startsWith(q.core))) {
    score = Math.max(score, 0.68 + 0.28 * score)
  }
  return qualifierScore(q, a) * score
}

function shortlist(query, postings) {
  const scores = new Map()
  for (const g of features(query)) {
    const entries = postings.get(g)
    if (!entries || entries.length > 96) continue
    const weight = (g[0] === ":" ? 3 : 1) / Math.log2(2 + entries.length)
    for (const row of entries) scores.set(row, (scores.get(row) ?? 0) + weight)
  }
  return [...scores].sort((a, b) => b[1] - a[1]).slice(0, 24)
}

// Prefer a location supported by other points with the same address, then by the street.
// A city's geometric centre is a poor prior when the index covers several towns.
function resolve(idx, first) {
  const { nextHouse, road, data } = idx
  const { lon, lat, starts, source } = data
  const j = road[first]
  let best = -1,
    rank = -Infinity
  for (let i = first; i !== -1; i = nextHouse[i]) {
    const c = Math.cos((lat[i] * Math.PI) / 180)
    const distance2 = (k) => (c * (lon[i] - lon[k])) ** 2 + (lat[i] - lat[k]) ** 2
    let near = 0,
      local = 0,
      consensus = 0
    for (let k = starts[j]; k < starts[j + 1]; k++) {
      const radius2 = distance2(k)
      if (radius2 < (1000 / 111195) ** 2) local++
      if (radius2 < (100 / 111195) ** 2) near++
    }
    for (let k = first; k !== -1; k = nextHouse[k]) {
      if (distance2(k) < (100 / 111195) ** 2) consensus++
    }
    const score = 10 * (source[i] > 1) + Math.log1p(consensus) + 0.3 * Math.log1p(near) + 0.2 * Math.log1p(local)
    if (score > rank) {
      rank = score
      best = i
    }
  }
  return best
}

// In Colombia the first component describes the crossing street and the second is an offset.
function crossing(idx, j, number) {
  const address = number.split("#").at(-1)
  const exact = idx.pick(j, plain(address))
  if (exact !== -1) return [exact, 0]
  const parts = address.match(/^(\d+[a-z]*)-(\d+)$/)
  if (!parts) return null
  const { numbers, suffixes, suffix, starts } = idx.data
  const street = parseInt(parts[1], 10),
    offset = Number(parts[2])
  let best = -1,
    distance = Infinity
  for (let k = starts[j]; k < starts[j + 1]; k++) {
    if (numbers[k] !== street) continue
    const m = suffixes[suffix[k]].match(/^([a-zA-Z]*)\s+(\d+)\b/)
    if (!m || street + m[1].toLowerCase() !== parts[1]) continue
    const delta = Math.abs(Number(m[2]) - offset)
    const cost = delta + (delta % 2) * 6
    if (cost < distance) {
      best = k
      distance = cost
    }
  }
  return best === -1 ? null : [best, Math.log1p(distance)]
}

function nearby(idx, j, number) {
  const {
    city: { cc },
    starts,
    numbers,
    suffix,
  } = idx.data
  if (cc === "CO") {
    const match = crossing(idx, j, number)
    if (match) return match
  }
  const parts = number.match(/\d+/g)
  if (!parts) return [-1, Infinity]
  const unitFirst = ((cc === "NZ" || cc === "AU") && number.includes("/")) || (cc === "CA" && number.includes("-"))
  const n = Number(unitFirst && parts[1] ? parts[1] : parts[0])
  const base = idx.pick(j, String(n))
  if (base !== -1) return [base, 0]
  let best = -1,
    distance = Infinity
  for (let k = starts[j]; k < starts[j + 1]; k++) {
    if (numbers[k] < 0) continue
    const delta = Math.abs(numbers[k] - n)
    const cost = delta + (delta % 2) * 3 + (suffix[k] ? 0.05 : 0)
    if (cost < distance) {
      distance = cost
      best = k
    }
  }
  return [best, distance]
}

function add(map, key, row) {
  let hits = map.get(key)
  if (!hits) map.set(key, (hits = []))
  hits.push(row)
}

export function prepare(idx) {
  const {
    data: {
      city: { cc },
      names,
      source,
    },
    streets,
    byName,
  } = idx
  const byCore = new Map(),
    postings = new Map()
  for (let j = 0; j < names.length; j++) {
    for (const a of alternatives(cc, names[j])) {
      const row = { j, a }
      add(byCore, a.core, row)
      for (const g of features(a)) add(postings, g, row)
    }
  }

  // Only homonyms require a neighbourhood scan. Every spelling that maps to
  // the same candidate list gets the same answer, independent of query order.
  const homonyms = new Map()
  function pick(first) {
    if (idx.nextHouse[first] === -1) return first
    if (!homonyms.has(first)) homonyms.set(first, resolve(idx, first))
    return homonyms.get(first)
  }

  return (street, number) => {
    const key = numberKey(cc, number),
      direct = streets.get(streetKey(cc, street))
    const hit = byName.get(direct)?.get(key)
    if (hit !== undefined) return pick(hit)

    // Sometimes the two streets of a Colombian intersection land in opposite fields.
    if (cc === "CO" && /^(?:cra|calle|carrera|kr|cl)\b/i.test(number)) {
      const cross = street.match(/(\d+[a-zA-Z]*\s*-\s*\d+)$/)
      const road = streets.get(streetKey(cc, number))
      if (cross && road !== undefined) return nearby(idx, road, numberKey(cc, cross[1]))[0]
    }

    const options = new Map()
    if (direct !== undefined) options.set(direct, 1.04)
    let best = -1,
      rank = -Infinity
    function consider(j, score) {
      if (score < 0.4 || score <= (options.get(j) ?? 0)) return
      options.set(j, score)
      const labels = byName.get(j)
      const i = labels.get(key)
      if (i === undefined) return
      const priority = score + 0.11 * (source[i] > 1) + 0.008 * Math.log1p(labels.size)
      if (priority > rank) {
        best = i
        rank = priority
      }
    }

    const queries = alternatives(cc, street)
    for (const q of queries) {
      for (const { j, a } of byCore.get(q.core) ?? []) consider(j, qualifierScore(q, a))
    }
    if (rank > 0.92) return pick(best)
    for (const q of queries) {
      for (const [{ j, a }, weight] of shortlist(q, postings)) {
        if (weight >= 0.2 && q.core !== a.core) consider(j, nameScore(q, a))
      }
    }
    if (rank >= 0.89) return pick(best)

    // A weak name overlap with the right number can lose to the next house on an exact street.
    let fallback = -1,
      nearestRank = -Infinity
    for (const [j, score] of options) {
      const [i, distance] = nearby(idx, j, key)
      const r = score - 0.035 * Math.log1p(distance)
      if (r > nearestRank) {
        fallback = i
        nearestRank = r
      }
    }
    if (best === -1) return fallback
    if (rank + 0.15 >= nearestRank) return pick(best)

    // A nearby candidate with the requested number has support from both the
    // street spelling and the location of the best numeric neighbour.
    const { lon, lat } = idx.data
    let closest = 150,
      result = fallback
    for (const j of options.keys()) {
      for (let i = byName.get(j).get(key) ?? -1; i !== -1; i = idx.nextHouse[i]) {
        const distance = metres(lon[fallback], lat[fallback], lon[i], lat[i])
        if (distance < closest) {
          result = i
          closest = distance
        }
      }
    }
    return result
  }
}

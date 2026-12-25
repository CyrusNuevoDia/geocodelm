// node train/collect.ts <package> <judge|dev|large|real|blanks|more> <out prefix> [scale]   (SHARDS processes, 24 unless set)
//
// Runs a package over many searches and records what it knows about every candidate, for train/judge.py.
//   judge   searches from data/train that a "fit" build hasn't stored, plus text that names no place
//   dev     bench dev, for a package that has every training name
//   large   the same, ten times as many
//   real    the tuning half of bench/outside.ts
//   blanks  the tuning half of the first set of bench/blanks.ts, and "more" that of the added set
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { distanceKm } from "../../../bench/places.ts"
import { random } from "../../encoder/places.ts"
import { fold, normaliseQuery } from "../../encoder/src/text.ts"
import { loadPlaces } from "../places.ts"
import { everyday, phrases } from "../src/everyday.ts"
import { nonsense } from "./nonsense.ts"

const SHARDS = +(process.env.SHARDS ?? 24)
const [folder, set, out, scale = "1", shard] = process.argv.slice(2)
if (shard !== undefined) {
  await record()
  process.exit(0)
}

/** `km` is how close an answer has to be. A search without a point should get no answer. */
type Search = { text: string; group: string; lat?: number; lng?: number; km?: number; weight?: number }
const { places, aliases } = shard === undefined ? loadPlaces() : { places: [], aliases: [] }

const owned = new Set(set === "judge" || set === "extra" ? [...places.flatMap((p) => [fold(p.name), fold(p.ascii)]), ...aliases.map((a) => fold(a.text))] : [])

function judged(): Search[] {
  const work = (name: string) => new URL(`../work/prep/${name}`, import.meta.url)
  const next = random("joined judge")
  type Row = { text: string; place: number }
  const pool = (split: string, wanted: number) => {
    const column = (name: string) => { const b = readFileSync(work(`${split}.${name}.bin`)); return new Int32Array(b.buffer, b.byteOffset, b.length / 4) }
    const [texts, place, kinds] = [readFileSync(work(`${split}.txt`), "utf8").split("\n"), column("place"), column("kind")]
    const rows: Row[] = []
    for (let i = 0; i < kinds.length; i++) if (kinds[i] === wanted) rows.push({ text: texts[i], place: place[i] })
    return rows
  }
  const draw = (rows: Row[], count: number, weight: (r: Row) => number) =>
    rows.map((r) => [Math.log(next()) / weight(r), r] as const).sort((a, b) => b[0] - a[0]).slice(0, count * +scale).map(([, r]) => r)
  const groups: [string, Row[]][] = []
  for (const [name, split, kind, count] of [["name", "train", 0, 500], ["hinted", "validation", 7, 800], ["known latin", "train", 1, 1000], ["known other", "train", 2, 700], ["new latin", "validation", 1, 3000], ["new other", "validation", 2, 2000], ["typo", "validation", 3, 1500]] as const) {
    const rows = pool(split, kind)
    groups.push([`${name} even`, draw(rows, count, () => 1)], [`${name} weighted`, draw(rows, count, (r) => places[r.place].population + 1)])
  }
  const byId = new Map(places.map((p, i) => [p.id, i]))
  const messy = readFileSync(work("messy.jsonl"), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).map((m) => ({ text: m.query, place: byId.get(m.id)! }))
  groups.push(["area", draw(areas(), 1500, () => 1)], ["messy", draw(messy, 2000, () => 1)], ["long", draw(pool("validation", 9), 2000, () => 1)], ["fake", draw(pool("validation", 4), 5000, () => 1)], ["nonsense", nonsense(8000 * +scale, next).filter((text) => !named(text)).map((text) => ({ text, place: -1 }))])
  groups.push(["word", draw(words(next), 700, () => 1)], ["noisy", draw(noisy(draw(pool("train", 0), 4000, (r) => places[r.place].population + 1), next), 4000, () => 1)])
  // Names that look like something else: very short, or with a number in them.
  groups.push(["odd name", draw(pool("train", 0).filter(({ text }) => text.length < 5 || /\d/.test(text)), 700, () => 1).map((r) => (next() < 0.3 ? { ...r, text: r.text.toUpperCase() } : r))])
  if (set === "extra") groups.splice(0, groups.length, ...groups.filter(([name]) => ["area", "nonsense"].includes(name)))
  return groups.flatMap(([group, rows]) => rows.map(({ text, place }) => ({ text, group, ...(place >= 0 && { lat: places[place].lat, lng: places[place].lng }) })))
}
/** An everyday word only means a place if that's the main name of a town of some size. TBC is also a code for Tuba City. */
const TOWN = 10_000
const owner = new Map<string, number>()
if (owned.size) for (const [i, p] of places.entries()) for (const key of [fold(p.name), fold(p.ascii)]) if (!owner.has(key) || places[owner.get(key)!].population < p.population) owner.set(key, i)
const isEveryday = (text: string) => { const marks = everyday(text); return marks.length > 0 && normaliseQuery(text).split("").every((letter, i) => marks[i] || /[ ,]/.test(letter)) }
const named = (text: string) => (isEveryday(text) ? (places[owner.get(fold(text))!]?.population ?? 0) >= TOWN : owned.has(fold(text)))
/** Places whose name is an everyday word: on its own if they're large enough, and with where it is if they aren't. */
function words(next: () => number) {
  return [...new Set(phrases())].flatMap((text) => {
    const place = owner.get(fold(text))
    if (place === undefined) return []
    const { population, regionName, country } = places[place]
    const hint = next() < 0.5 ? regionName : new Intl.DisplayNames("en", { type: "region" }).of(country)
    const written = text[0].toUpperCase() + text.slice(1)
    return [...(population >= TOWN ? [{ text: written, place }] : []), { text: `${written}, ${hint}`, place }]
  })
}
const SENTENCES = `I live in X,living in X,we live near X,based in X,I am from X,born in X,I work in X,moving to X soon,we moved to X last year,visiting X this summer,the weather in X,flights to X,our office is in X,looking for a flat in X,somewhere near X,a village close to X,just arrived in X,X is lovely,see you in X,meet me in X
j'habite à X,je vis à X,basé à X,je suis de X,né à X,je travaille à X,près de X,on part à X,ich wohne in X,ich lebe in X,ich komme aus X,geboren in X,ich arbeite in X,in der Nähe von X,Umzug nach X,vivo en X,soy de X,trabajo en X,nacido en X,cerca de X,nos mudamos a X,abito a X,vivo a X,lavoro a X,vengo da X,vicino a X,moro em X,vivo em X,trabalho em X,sou de X,perto de X
ik woon in X,ik kom uit X,ik werk in X,in de buurt van X,mieszkam w X,pracuję w X,jestem z X,niedaleko X,jag bor i X,jeg bor i X,asun kaupungissa X,bydlím v X,X yakınında,X şehrinde yaşıyorum,живу в X,я из X,работаю в X,недалеко от X,живу у місті X,أعيش في X,أنا من X,我住在X,我在X工作,Xに住んでいます,X在住,X出身,X에 살아요,X 근처,tôi sống ở X,saya tinggal di X`.split(/[,\n]/)
/** Copied from a web page without its accents being decoded, or decoded wrongly. */
const webbed = (text: string) => text.replace(/[^\0-\x7f]/g, (c) => `&#${c.codePointAt(0)};`)
const garbled = (text: string) => String.fromCharCode(...new TextEncoder().encode(text))
/** Real places in the kind of text that people put around them. */
function noisy(rows: { text: string; place: number }[], next: () => number) {
  const pick = <T>(items: ArrayLike<T>) => items[Math.floor(next() * items.length)]
  const every = phrases()
  const nations = new Intl.DisplayNames("en", { type: "region" })
  const forms: ((name: string, nation: string, region: string) => string)[] = [
    (n) => `${n}${pick([" or ", " / ", ", ", " - ", " and ", " & ", " &amp; ", " | "])}${pick(every)}`, (n, nation) => `${pick(every)}, ${n}, ${nation}`, (n) => `${pick(every)}${pick([": ", " / ", ", ", " - "])}${n}`,
    (n) => `${pick(["#", "📍 ", "📍", "@ ", "in ", "near ", "from ", "city: ", "location: ", "greater ", "downtown ", "central "])}${n}`, (n) => `${n} ${pick(["area", "metro area", "region", "city", "city centre", "downtown", "suburbs", "airport"])}`, (n) => `greater ${n} area`,
    ...Array.from({ length: 5 }, () => (n: string) => pick(SENTENCES).replace("X", n)), ...Array.from({ length: 2 }, () => (n: string) => pick([(t: string) => `<${pick(["td", "p", "span", "b"])}>${t}</${pick(["td", "p", "span", "b"])}>`, webbed, garbled])(n)),
    (n, _, region) => `${pick(["City of", "Town of", "Village of", "Township of", "County of", "Ville de", "Stadt", "Ciudad de", "Comune di"])} ${n}, ${region}`, (n) => `${pick(["City of", "Town of", "Ville de", "Stadt", "Ciudad de", "Comune di", "Gemeinde"])} ${n}`, (n, nation) => `${n} / ${nation}`, (n, nation) => `${1000 + Math.floor(next() * 90000)} ${n}, ${nation}`, (n) => `(${n})`, (n, nation) => `${n} (${nation})`, (n) => `"${n}"`,
  ]
  return rows.map(({ text, place }) => ({ place, text: pick(forms)(text, nations.of(places[place].country)!, places[place].country === "US" && next() < 0.7 ? places[place].region : places[place].regionName) }))
}
/**
 * Countries in many languages, and regions with and without their country, each with its largest place. If a place has the name too,
 * a country is meant unless that place is larger still: Peru is Lima and not Peru, Indiana, but Granada isn't the island. A region
 * loses to any place that has its name, in the country if that's given: Washington is the city.
 */
function areas() {
  const largest = new Map<string, number>()
  const nations = new Intl.DisplayNames("en", { type: "region" })
  const claim = (name: string, i: number) => { if (!largest.has(name) || places[largest.get(name)!].population < places[i].population) largest.set(name, i) }
  places.forEach((p, i) => { for (const name of [p.country, p.code, `name:${fold(p.name)}`, `name:${fold(p.name)}:${p.country}`]) claim(name, i) })
  const languages = "en fr de es it pt nl pl ru uk tr ar fa zh ja ko hi sv da fi cs hu ro el he id vi th".split(" ").map((l) => new Intl.DisplayNames(l, { type: "region" }))
  const named = (text: string) => largest.get(`name:${fold(text)}`)
  return [...largest].filter(([area]) => !area.startsWith("name:")).flatMap(([area, place]) => {
    const { regionName, country, population } = places[place]
    if (area.length === 2) {
      const names = [...new Set(languages.map((l) => l.of(area)!))]
      return names.map((text) => ({ text, place: named(text) !== undefined && places[named(text)!].population > population ? named(text)! : place }))
    }
    if (!regionName) return []
    const town = largest.get(`name:${fold(regionName)}:${country}`) ?? place
    return [{ text: regionName, place: named(regionName) ?? place }, { text: `${regionName}, ${nations.of(country)}`, place: town }, { text: `${regionName} ${country}`, place: town }]
  })
}
async function real(): Promise<Search[]> {
  const { cases, isHeld } = await import("../../../bench/cases.ts")
  return cases.filter((c) => !isHeld(c.query) && !c.kind.startsWith("reverse")).map((c) => ({ text: c.query, group: c.kind, ...c.truth }))
}
function blanks(file: string): Search[] {
  const { nonplaces, places } = JSON.parse(readFileSync(new URL(`../../../bench/${file}.json`, import.meta.url), "utf8"))
  const isHeld = (text: string) => createHash("sha256").update(`blanks:${fold(text) || text}`).digest()[0] % 2 === 1
  return [...nonplaces.map((r: any) => ({ ...r, type: `no: ${r.type}` })), ...places].filter((r) => !isHeld(r.text)).map((r) => ({ text: r.text, group: r.type, lat: r.lat, lng: r.lng }))
}
const jsonl = (file: string) => readFileSync(new URL(`../../../data/bench/${file}`, import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const bench = (split: string): Search[] => jsonl(`${split}.jsonl`).filter((r) => r.kind !== "reverse").map((r) => ({ text: r.query, group: r.sample ? `${r.kind} ${r.sample}` : r.kind, lat: r.lat, lng: r.lng, weight: r.weight }))

const searches = set === "judge" || set === "extra" ? judged() : set === "dev" ? bench("dev") : set === "large" ? bench("dev-large") : set === "blanks" ? blanks("blanks") : set === "more" ? blanks("blanks-more") : await real()
writeFileSync(`${out}.searches`, JSON.stringify(searches))
const runs = Array.from({ length: SHARDS }, (_, i) => new Promise<number | null>((done) => spawn(process.execPath, [import.meta.filename, folder, set, out, scale, String(i)], { stdio: "inherit" }).on("exit", done)))
process.exit((await Promise.all(runs)).some((code) => code !== 0) ? 1 : 0)

/** One process's share of the searches. */
async function record() {
  const searches: Search[] = JSON.parse(readFileSync(`${out}.searches`, "utf8"))
  const names = [...new Set(searches.map((s) => s.group))]
  const { open } = await import(resolve(folder, "dist/index.js"))
  const geocoder = await open()
  const [rows, near, from, at, counts, groups, weights, texts]: [number[][], number[], number[], number[], number[], number[], number[], string[]] = [[], [], [], [], [], [], [], []]
  searches.forEach(({ text, group, lat, lng, km = 25, weight = 1 }, i) => {
    if (i % SHARDS !== +shard) return
    const seen = geocoder.consider(text)
    seen?.places.forEach((p: number, k: number) => {
      const [y, x] = geocoder.at(p)
      rows.push(seen.rows[k])
      near.push(+(lat !== undefined && distanceKm(y, x, lat, lng!) <= km))
      from.push(seen.from[k])
      at.push(y, x)
    })
    counts.push(seen?.places.length ?? 0)
    groups.push(names.indexOf(group))
    weights.push(weight)
    texts.push(text.replaceAll("\n", " "))
  })
  const write = (name: string, bytes: Uint8Array | string) => writeFileSync(`${out}.${shard}.${name}`, bytes)
  const width = rows.find(Boolean)?.length ?? 0
  const packed = new Float32Array(rows.length * width)
  rows.forEach((row, i) => packed.set(row, i * width))
  write("rows", new Uint8Array(packed.buffer))
  write("near", Uint8Array.from(near))
  write("from", Uint8Array.from(from))
  write("at", new Uint8Array(Float32Array.from(at).buffer))
  write("counts", Uint8Array.from(counts))
  write("group", Uint8Array.from(groups))
  write("weight", new Uint8Array(Float32Array.from(weights).buffer))
  write("text", texts.join("\n"))
  if (shard === "0") writeFileSync(`${out}.json`, JSON.stringify({ shards: SHARDS, width, groups: names }))
}

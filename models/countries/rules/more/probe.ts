// node models/countries/rules/more/probe.ts : which large towns GeoNames has no name for in their own script, and how far off the postcode file's points are
import { existsSync, readFileSync } from "node:fs"
import { distanceKm } from "../../../../evals/places.ts"
import { fold } from "../../engine/fold.ts"

const S = "datasets/packs/engine/source"
const rows = (f: string) => (existsSync(`${S}/${f}`) ? readFileSync(`${S}/${f}`, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")) : [])
const OWN: Record<string, [RegExp, number]> = { PK: [/\p{Script=Arabic}/u, 100_000], BD: [/\p{Script=Bengali}/u, 60_000], TH: [/\p{Script=Thai}/u, 60_000], EG: [/\p{Script=Arabic}/u, 60_000], IN: [/[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Oriya}]/u, 250_000] }
for (const [c, [script, least]] of Object.entries(OWN)) {
  const big = rows(`${c}.tsv`).filter((r) => r[6] === "P" && r[7] !== "PPLX" && +r[14] >= least).sort((a, b) => +b[14] - +a[14])
  const without = big.filter((r) => !script.test(r[3]))
  console.log(`${c}: ${without.length} of ${big.length} towns of ${least} or more have none: ${without.map((r) => r[1]).join("|")}`)
}
const plain = (n: string) => fold(n.replace(/\(.*/, "").replace(/^(Kabupaten|Kota) /, "")).replace(/ (north|south|east|west|central|rural|urban|city|tehsil|h o|s o|b o|taluk|corporation)\b/g, "").replaceAll(" ", "")
for (const c of ["IN", "ID", "TR", "PK", "BD", "PH", "TH", "VN", "NG", "EG"]) {
  const post = rows(`${c}.post.tsv`)
  if (!post.length) { console.log(c, "has no postcodes"); continue }
  const named = new Map<string, { lat: number; lng: number; people: number }[]>()
  for (const r of rows(`${c}.tsv`)) if (r[6] === "P") for (const n of new Set([r[1], r[2], ...r[3].split(",")].map(plain))) { const t = { lat: +r[4], lng: +r[5], people: +r[14] }; named.get(n)?.push(t) ?? named.set(n, [t]) }
  const far = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => distanceKm(a.lat, a.lng, b.lat, b.lng)
  const seat = (n: string, at: { lat: number; lng: number }, least = 20_000) => (n ? (named.get(plain(n)) ?? []).filter((t) => t.people >= least && far(t, at) < 80).sort((a, b) => b.people - a.people)[0] : undefined)
  for (const accuracy of ["1", "3", "4", "5", "6", ""]) {
    const these = post.filter((r) => (r[11] ?? "") === accuracy)
    if (these.length < 50) continue
    const tally: Record<string, number[]> = { file: [], taluk: [], district: [], paren: [] }
    for (const r of these) {
      const at = { lat: +r[9], lng: +r[10] }
      const same = (named.get(plain(r[2])) ?? []).filter((t) => far(t, at) < 80)
      if (same.length !== 1) continue // the one settlement of that name around is the truth here
      const add = (k: string, p?: { lat: number; lng: number }) => p && tally[k].push(far(p, same[0]))
      add("file", at); add("taluk", seat(r[7], at)); add("district", seat(r[5], at)); add("paren", seat(r[2].match(/\((.*?)\)/)?.[1] ?? "", at))
    }
    const say = (k: string) => { const l = tally[k].sort((a, b) => a - b); return `${k} ${l.length}: median ${l[l.length >> 1]?.toFixed(0)} km, ${((100 * l.filter((d) => d <= 25).length) / l.length).toFixed(0)}% within 25` }
    console.log(`${c} accuracy ${accuracy || "-"}, ${these.length} rows: ${Object.keys(tally).map(say).join("; ")}; examples ${these.slice(0, 2).map((r) => r.slice(1, 12).join("/")).join("  ")}`)
  }
}

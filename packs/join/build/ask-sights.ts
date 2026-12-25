// node packs/join/build/ask-sights.ts   Collects the choices between a sight and the town found for a search, for fit-sights.py.
//
// Tuning rows only: the router's tuning searches (towns, areas, addresses, text that names no place), typed addresses, the travellers' sights of bench/world/voyage.py, and the places of bench/world/lookups.py, drawn by how often people look them up. Without those, fame counts for nothing.
import { spawn } from "node:child_process"
import { availableParallelism } from "node:os"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { distanceKm } from "../../../bench/places.ts"
import type { Seen } from "../sights.ts"

type Row = { set: string; query: string; country?: string; lat?: number; lng?: number; km?: number; given?: boolean }
type Item = { set: string; query: string; x: number[][]; right: boolean[]; rival: boolean; wins: number; names?: string[] }
const OUT = "data/packs/join-packs/sights"
const load = (file: string, set: string, given = false): Row[] => readFileSync(file, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => !r.doubt).map((r) => ({ set: r.set ?? set, query: r.query, country: r.country, lat: r.lat, lng: r.lng, km: r.km, given }))
const sets = () => [
  ...load("data/packs/router/tuning.jsonl", "router"), ...load("data/world/addresses-tuning.jsonl", "typed"), ...load("data/world/addresses-tuning.jsonl", "typed, country given", true),
  ...load("data/world/sights-tuning.jsonl", "sights"), ...load("data/world/sights-town-tuning.jsonl", "sights with a town"), ...load("data/world/sights-tuning.jsonl", "sights, country given", true),
  ...load("data/world/lookups-tuning.jsonl", "lookups"), ...load("data/world/lookups-none-tuning.jsonl", "no place"),
]
const [what, share, shares] = [process.argv[2], +process.argv[3], +process.argv[4]]
if (what === "part") {
  const { geocode } = await import("../index.ts")
  const out: string[] = []
  let seen: { sights: Seen[]; rival: any }[] = []
  let query = ""
  ;(globalThis as any).watchSights = (text: string, sights: Seen[], rival: any) => { if (text === query) seen.push({ sights, rival }) }
  // One country after another, so that few packs are opened twice.
  const rows = sets().sort((a, b) => ((a.country ?? "") < (b.country ?? "") ? -1 : 1))
  for (const r of rows.slice(Math.floor((rows.length * share) / shares), Math.floor((rows.length * (share + 1)) / shares))) {
    ;[seen, query] = [[], r.query]
    await geocode(r.query, r.given ? { country: r.country } : {}).catch(() => null)
    const ok = (p?: { lat: number; lng: number }) => !!p && r.lat !== undefined && distanceKm(p.lat, p.lng, r.lat, r.lng!) <= (r.km ?? 25)
    for (const { sights, rival } of seen) if (sights.length) out.push(JSON.stringify({ set: r.set, query: r.query, x: sights.map((s) => s.features.map((f) => +f.toFixed(4))), right: sights.map((s) => ok(s.sight)), rival: r.lat === undefined || ok(rival), names: sights.map((s) => `${s.sight.name}, ${s.country}`), wins: 1 / seen.length } satisfies Item))
  }
  writeFileSync(`${OUT}/${share}.jsonl`, out.join("\n") + "\n")
  process.exit()
}
const cores = Number(process.env.JOBS) || Math.min(16, availableParallelism())
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const codes = await Promise.all(Array.from({ length: cores }, (_, i) => new Promise((done) => spawn(process.execPath, ["--max-old-space-size=3500", import.meta.filename, "part", `${i}`, `${cores}`], { stdio: "inherit" }).on("close", done))))
if (codes.some(Boolean)) throw Error("a process failed")

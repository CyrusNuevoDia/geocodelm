// node extras/api/fit/facts.ts <out.json> <asked.jsonl>...   What fit.py learns from.
import { readFileSync, writeFileSync } from "node:fs"
import { facts, pairs } from "../src/choose.ts"
import type { Asked } from "./ask.ts"

const [out, ...files] = process.argv.slice(2)
const rows = files.flatMap((file) => readFileSync(file, "utf8").trimEnd().split("\n").map((l): Asked & { package: string } => ({ ...JSON.parse(l), package: file.replace(/.*asked-|\.jsonl/g, "") })))
writeFileSync(out, JSON.stringify(rows.map((r) => ({
  package: r.package, set: r.set, kind: r.kind, group: r.group, nothing: !!r.nothing, text: r.text,
  hasTown: !!r.town, sure: r.town?.confidence ?? 0, townRight: r.townRight, areaRight: r.areaRight, codeRight: r.codeRight,
  // An area is only looked at when there's no postcode.
  x: r.area && !r.code ? pairs(facts(r.text, r.clue ?? {}, r.area, r.town)) : null,
  code: !!r.code,
}))))

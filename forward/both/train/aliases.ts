// node train/aliases.ts <train folder> <out prefix>   ->   <out prefix>.{tokens,place}.bin, one row per line of aliases.jsonl, for train/doubt.py
import { readFileSync, writeFileSync } from "node:fs"
import { normaliseQuery } from "../../encoder/src/text.ts"
import { loadPlaces } from "../places.ts"

const LONGEST = 40
const [folder, out] = process.argv.slice(2)
const vocabulary: string[] = JSON.parse(readFileSync(new URL("../../lab/work/vocabulary.json", import.meta.url), "utf8"))
const token = new Map(vocabulary.map((letter, i) => [letter, i + 2]))
const { aliases } = loadPlaces({ folder })
const tokens = new Uint16Array(aliases.length * LONGEST)
aliases.forEach(({ text }, i) => [...normaliseQuery(text)].slice(0, LONGEST).forEach((letter, j) => (tokens[i * LONGEST + j] = token.get(letter) ?? 1)))
writeFileSync(`${out}.tokens.bin`, tokens)
writeFileSync(`${out}.place.bin`, Int32Array.from(aliases, (a) => a.place))

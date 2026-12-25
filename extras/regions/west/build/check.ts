// node extras/regions/west/build/check.ts <KB>: codes in src/words.ts whose region isn't in the file. It should print none.
import { readFileSync } from "node:fs"
import { openFile } from "../src/file.ts"
import { key } from "../src/letters.ts"
import { ALSO, area, SHORT } from "../src/words.ts"

const { regions } = openFile(new Uint8Array(readFileSync(new URL(`../../../../data/regions/west/west-${process.argv[2]}.bin`, import.meta.url))))
const has = (country: string, name: string) => regions.some((r) => r.country === country && [key(area(r.name).core), key(r.name), ...r.keys].includes(key(area(name).core)))
const lost = [...Object.entries(SHORT).flatMap(([c, codes]) => Object.entries(codes).filter(([, name]) => !/^[A-Z]{2}$/.test(name) && !has(c, name)).map(([code, name]) => `${c} ${code}=${name}`)), ...Object.entries(ALSO).filter(([k, name]) => !has(k.slice(0, 2), name)).map(([k]) => k)]
console.log(lost.length ? lost.join("\n") : "every code has its region")
for (const c of ["GB", "RU", "LV", "GR", "CH", "ES"]) console.log(c, regions.filter((r) => r.country === c).slice(0, 12).map((r) => [r.name, ...r.keys, Math.round(r.km)].join("/")).join("; "))

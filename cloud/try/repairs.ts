// PACKS=<folder> node cloud/try/repairs.ts   Searches that failed on 24 December, asked of the country files, with the five likeliest places for whole regions.
import { readFileSync } from "node:fs"
import { openPack } from "../../packs/engine/index.ts"
const folder = process.env.PACKS ?? "packs/dist", packs = new Map<string, any>()
const pack = (c: string) => { if (!packs.has(c)) { const b = readFileSync(`${folder}/${c}.bin`); packs.set(c, openPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer)) } return packs.get(c) }
const show = (f: any) => `${f.name}/${f.kind}/${f.region ?? "-"} ${f.confidence.toFixed(2)}`
for (const line of "AU|2042 NSW;AU|New South Wales 2042;AU|3056 VIC;AU|NSW;CA|T2P 1J9 AB;CA|M5V 3L9 ON;CA|Ontario;GB|York;GB|York, England;GB|12 Coney Street York;GB|Yorkshire;GB|North Yorkshire;BR|01310-100;BR|São Paulo 04538-133;BR|80010-000;BR|Curitiba 80420-090".split(";")) {
  const [c, q] = line.split("|")
  console.log(c, q, "->", pack(c).find(q, 1).map(show).join(" ; ") || "nothing")
}
if (folder === "packs/dist") for (const line of "BR|Rio Grande do Sul;DE|Schleswig-Holstein;DE|Baden-Württemberg;DE|Sachsen;DE|Bayern;FR|Grand Est;MX|Morelos;MX|Hidalgo;BR|Tocantins;BR|São Paulo;US|Delaware;US|Wyoming;US|New York;US|Washington;US|Texas;ES|Andalucía;IT|Toscana;IN|Kerala;CA|Québec".split(";")) {
  const [c, q] = line.split("|")
  console.log("region", c, q, "->", pack(c).find(q, 6).map(show).join(" ; ") || "nothing")
}

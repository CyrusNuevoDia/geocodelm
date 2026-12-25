// node extras/api/test/compare.ts <joined package> <forward package> [set...]
//
// Asks both every tuning search in bench/ and lists each one that the forward package had right by itself and the joined one hasn't.
// An answer counts above the cut-off that lets 5% of the invented names in dev through, as in bench/.
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { isRight, type Search, searches } from "../fit/searches.ts"

const [joined, alone, ...sets] = process.argv.slice(2)
const open = async (dir: string) => (await import(pathToFileURL(resolve(dir, "dist/index.js")).href)).open()
const [after, before] = await Promise.all([open(joined), open(alone)])
const wanted = sets.length ? sets : ["outside", "blanks"]
const all = searches()
const say = (hit: any) => (hit ? `${hit.kind ?? "town"} ${hit.name}, ${hit.country} ${hit.confidence.toFixed(2)}` : "nothing")

const cutOff = (package_: any) => {
  const sure = all.filter((s) => s.set === "fakes").map((s) => package_.forward(s.text)?.confidence ?? -Infinity).sort((a, b) => b - a)
  return sure[Math.floor(sure.length * 0.05)]
}
const [cutBefore, cutAfter] = [cutOff(before), cutOff(after)]
console.log(`cut-offs: ${cutBefore.toFixed(3)} alone, ${cutAfter.toFixed(3)} joined`)
/** Without a cut-off a wrong answer to nothing can't be told from an unsure one, so there it always counts. */
const judge = (s: Search, hit: any, cut: number) => (s.nothing ? !hit || hit.confidence <= cut : !!hit && hit.confidence > cut && isRight(s, hit, hit.kind ?? "town"))
for (const [kind, of] of Map.groupBy(all.filter((s) => wanted.includes(s.set)), (s) => `${s.set}: ${s.kind}`)) {
  const rows = of.map((s) => { const [a, b] = [before.forward(s.text), after.forward(s.text)]; return { s, a, b, was: judge(s, a, cutBefore), is: judge(s, b, cutAfter) } })
  const lost = rows.filter((r) => r.was && !r.is), won = rows.filter((r) => !r.was && r.is)
  // A town that was right and still comes first, but now lies under the higher cut-off.
  const under = lost.filter((r) => !r.s.nothing && isRight(r.s, r.b, r.b?.kind ?? "town"))
  console.log(`${kind.padEnd(44)} ${rows.length} rows, right ${rows.filter((r) => r.was).length} -> ${rows.filter((r) => r.is).length}, won ${won.length}, lost ${lost.length} (${under.length} only to the cut-off)`)
  for (const { s, a, b } of lost.filter((r) => !under.includes(r))) console.log(`    ${JSON.stringify(s.text)}: ${say(a)} -> ${say(b)}`)
}

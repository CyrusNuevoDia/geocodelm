// node extras/text/build/why.ts "a text" ...   Every span of a text with its score and what made it.
import { ALONE, ASKED, TOGETHER } from "../src/made/weights.ts"
import { biggest, readNames } from "../src/names.ts"
import { FEATURES, judge, propose } from "../src/spans.ts"
import { read } from "./files.ts"

const names = readNames(read("data/text/package"))
const forward = await (await import(`${process.cwd()}/data/text/package/dist/index.js`)).open()
for (const text of process.argv.slice(2)) {
  const { spans, languages } = propose(text, names, biggest)
  const scores = judge(text, spans, { alone: ALONE, together: TOGETHER, asked: ASKED }, (t) => forward.forward(t))
  console.log(`\n${text}   [${languages.join(" ")}]`)
  spans.forEach((s, i) => {
    if (scores[i] < -8) return
    const why = s.features.map((f, k) => [FEATURES[k], f * ASKED[s.script][k]] as const).filter(([, w]) => Math.abs(w) > 0.15).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    console.log(`  ${text.slice(s.start, s.end)} -> ${s.town ? `${s.town.name}, ${s.town.country}` : "unknown"}  ${scores[i].toFixed(2)}: ${why.map(([name, w]) => `${name} ${w.toFixed(1)}`).join(", ")}`)
  })
}

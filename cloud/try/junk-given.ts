// How often each country file answers text that names nothing, when the caller names the country. node cloud/try/junk-given.ts
import { readFileSync } from "node:fs"
import { geocode } from "../../packs/engine/given.ts"
const JUNK = "asdfgh|qwerty|John Smith|Maria Garcia|hello world|good morning|invoice 60311|order 100243 shipped|555-0199|20241105|Password 90210|Audi 80331|Client 75008|SKU 94043|1024 MB|lorem ipsum|happy birthday|meeting at noon|pizza|bicycle repair|null|undefined|test|foo bar|blue shirt size 42|chicken soup|see you tomorrow|N/A|xxxxx|weekend plans|iPhone 15 Pro|Harry Potter|quarterly report|abc123|the quick brown fox|remote|worldwide|my house|home office|everywhere".split("|")
const more = JSON.parse(readFileSync("bench/blanks.json", "utf8")).nonplaces.map((b: { text: string }) => b.text)
const COUNTRIES = ["US", "DE", "FR", "JP", "GB", "BR", "IN", "CN", "NG", "TR"]
for (const [name, list] of [["mine, 40", JUNK], [`bench/blanks.ts, ${more.length}`, more]] as [string, string[]][]) {
  console.log(`== ${name}: % answered at a confidence of 0.05 / 0.1 / 0.2 / 0.5 or more`)
  for (const country of COUNTRIES) {
    const said = list.map((text) => ({ text, hit: geocode(text, { country }) }))
    const share = (c: number) => ((100 * said.filter((s) => (s.hit?.confidence ?? 0) >= c).length) / list.length).toFixed(1)
    const worst = name.startsWith("mine") ? said.filter((s) => (s.hit?.confidence ?? 0) >= 0.5).slice(0, 5).map((s) => `${s.text} > ${s.hit!.name} ${s.hit!.confidence.toFixed(2)}`).join("; ") : ""
    console.log(country, share(0.05), share(0.1), share(0.2), share(0.5), worst)
  }
}

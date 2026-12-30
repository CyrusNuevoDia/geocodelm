import { quantize } from "./quantize.js"
import fs from "node:fs"
const source = (name) => fs.readFileSync(name, "utf8")
const src = source("common.js") + source("spell.js").replace(/^import .*\n/gm, "") + source("cross.js") + source("address.js") + source("gate.js") +
  "\nconst makePrint=(()=>{" + source("sight-key.js") + "\nreturn makePrint})()\n" +
  source("sights.js").replace(/^import .*\n/gm, "") + source("postal.js") + "\n" +
  source("script.js")
    .replace(/^import roman .*/m, "const roman=ROMAN")
    .replace(/^import rules .*/m, "const rules=RULES") +
  source("runtime.js").replace(/^import .*\n/gm, "")
// Parse the data tables as JSON instead of compiling thousands of JS literals.
const literal = (json) => "JSON.parse(" + JSON.stringify(json) + ")"
fs.writeFileSync(
  "dist/index.js",
  src
    .replace("RULES", () => literal(source("rules.json")))
    .replace("ROMAN", () => literal(source("roman.json")))
    .replace("WEIGHTS", () => literal(quantize("net.json")))
    .replace("CONFIDENCE", () => literal(quantize("confidence.json")))
    .replace("PAIRNET", () => literal(quantize("pair.json")))
    .replaceAll(/export (?!async function (?:open|create))/g, ""),
)

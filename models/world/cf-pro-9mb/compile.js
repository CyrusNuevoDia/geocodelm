import fs from "node:fs"
const source = (name) => fs.readFileSync(name, "utf8")
const src =
  source("common.js") +
  source("spell.js").replace(/^import .*\n/gm, "") +
  source("geo-context.js") +
  source("language.js").replace(/^import .*\n/gm, "") +
  source("address.js") +
  source("words.js") +
  source("confidence.js").replace(/^import .*\n/gm, "") +
  "\nconst makePrint=(()=>{" +
  source("sight-key.js") +
  "\nreturn makePrint})()\n" +
  source("sights.js").replace(/^import .*\n/gm, "") +
  source("postal.js") +
  "\n" +
  source("script.js")
    .replace(/^export \{ *variants *\}.*$/m, "")
    .replace(/^import roman .*/m, "const roman=ROMAN")
    .replace(/^import rules .*/m, "const rules=RULES") +
  source("runtime.js").replace(/^import .*\n/gm, "")
function quantize(path) {
  const { w, b, o, bias } = JSON.parse(source(path))
  const rows = w.map((row, i) => {
    const v = [b[i], ...row]
    const scale = Math.max(...v.map(Math.abs)) / 127
    return [Math.round(o[i] * scale * 1e7) / 1e7, ...v.map((x) => Math.round(x / scale))]
  })
  return JSON.stringify({ rows, bias })
}
fs.writeFileSync(
  "dist/index.js",
  src
    .replace("RULES", source("rules.json"))
    .replace("ROMAN", source("roman.json"))
    .replace("WEIGHTS", quantize("net.json"))
    .replace("MODEL_LENGTH", String(fs.statSync("dist/model.bin").size))
    .replaceAll(/export (?!async function open|function create)/g, "")
    .replace(/^\{ *unpack *\}.*$/m, ""),
)

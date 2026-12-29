import fs from "node:fs"
export function quantize(path) {
  const { w, b, o, bias } = JSON.parse(fs.readFileSync(path, "utf8"))
  const rows = w.map((row, i) => {
    const v = [b[i], ...row]
    const scale = Math.max(...v.map(Math.abs)) / 127
    return [Math.round(o[i] * scale * 1e7) / 1e7, ...v.map((x) => Math.round(x / scale))]
  })
  return JSON.stringify({ rows, bias })
}

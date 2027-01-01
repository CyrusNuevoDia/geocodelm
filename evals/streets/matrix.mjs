// The cohorts share the same predeclared settings. Every size is a complete
// file decoded by the serving code, including the zero-error reference.
import { spawn } from "node:child_process"
import { mkdirSync, openSync, closeSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { root } from "./data.mjs"

export const variants = [
  ["joint", "fusion", "0,0.5,1,2,5,20,50,90,99"],
  ["mapped", "photon", "0,2,99"],
  ["small", "photon", "2,90,99,102,105,110"],
  ["small", "fusion", "2,90,99,102,105,110"],
  ["control", "reg", "0,2"],
  ["control", "archive", "0,2"],
]

if (import.meta.main) {
  const [, , split, workers = "5", ...selected] = process.argv
  const n = Number(workers)
  if (!Number.isInteger(n) || n < 1 || !["tune", "pilot", "expansion", "additional", "sparse"].includes(split))
    throw Error("Expected split [parallel jobs] [run/profile ...]")
  const extension = ["additional", "sparse"].includes(split)
  const folder = extension ? join(root, "extra") : root
  const experiments = extension
    ? [
        ["confirm", "fusion", "2"],
        ["confirm", "photon", "2,99"],
      ]
    : variants
  const requested = experiments.filter(
    ([name, profile]) => !selected.length || selected.includes(name + "/" + profile),
  )
  if (selected.length && requested.length !== selected.length) throw Error("Unknown or repeated configuration")
  for (const [name, profile, radii] of requested) {
    const compact = name === "small" || (name === "confirm" && profile === "photon")
    const args = [
      "--run",
      name,
      "--profile",
      profile,
      "--radii",
      radii,
      "--save",
      radii,
      "--split",
      split,
      "--layer",
      name === "control" ? "osm" : "audit",
    ]
    if (compact) args.push("--compact", "--quality", "11")
    const logs = join(folder, "logs", split, name, profile)
    mkdirSync(logs, { recursive: true })
    console.log(split, name, profile, radii)
    const results = await Promise.all(
      Array.from(
        { length: n },
        (_, i) =>
          new Promise((resolve, reject) => {
            const fd = openSync(join(logs, i + ".log"), "a")
            const child = spawn(
              process.execPath,
              [
                "--max-old-space-size=12000",
                fileURLToPath(new URL("./bench.mjs", import.meta.url)),
                ...args,
                "--job",
                i + "/" + n,
              ],
              { env: { ...process.env, STREETS: folder }, stdio: ["ignore", fd, fd] },
            )
            closeSync(fd)
            child.on("exit", resolve)
            child.on("error", reject)
          }),
      ),
    )
    if (!results.every((code) => code === 0)) throw Error("Failed city build, inspect " + logs)
  }
}

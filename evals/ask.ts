// Runs a package over many queries, in one or more processes (see runner.ts).
import { spawn } from "node:child_process"
import { once } from "node:events"
import { realpathSync } from "node:fs"
import { availableParallelism } from "node:os"
import { resolve } from "node:path"
import { text } from "node:stream/consumers"
import { pathToFileURL } from "node:url"

export type Query = { kind: string; query: string }
export type Result<Hit> = { hit?: Hit; ms: number; skipped?: boolean }

const runner = resolve(import.meta.dirname, "runner.ts")
// In the cloud, Node sees the whole machine. Modal puts the number of cores the job asked for in this variable.
export const ALL_CORES = Math.min(16, Number(process.env.OMP_NUM_THREADS) || availableParallelism())

/** Every process loads the package and takes every nth query. In the sandbox it can read its own dist and nothing else. */
export async function ask<Hit>(dir: string, queries: Query[], processes = 1, sandbox = true): Promise<{ startup: number; results: Result<Hit>[] }> {
  // The permission flag only matches real paths, and in the cloud dist is a link.
  const dist = realpathSync(resolve(dir, "dist"))
  const flags = sandbox ? ["--permission", `--allow-fs-read=${dist}/*`, `--allow-fs-read=${runner}`] : []
  const shares = await Promise.all(
    Array.from({ length: processes }, async (_, share) => {
      const child = spawn(process.execPath, [...flags, runner, pathToFileURL(resolve(dist, "index.js")).href], { stdio: ["pipe", "pipe", "inherit"] })
      child.stdin.end(JSON.stringify(queries.filter((_, i) => i % processes === share)))
      const [output, [code]] = await Promise.all([text(child.stdout), once(child, "close")])
      if (code !== 0) throw Error(`${dir} failed, see above`)
      return JSON.parse(output) as { startup: number; results: Result<Hit>[] }
    }),
  )
  return { startup: shares[0].startup, results: queries.map((_, i) => shares[i % processes].results[Math.floor(i / processes)]) }
}

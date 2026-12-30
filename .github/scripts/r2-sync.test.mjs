// node .github/scripts/r2-sync.test.mjs
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { createHash, randomUUID, subtle } from "node:crypto"
import { existsSync } from "node:fs"
import { once } from "node:events"
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join, matchesGlob, resolve } from "node:path"
import { buffer } from "node:stream/consumers"
import { test } from "node:test"
import { promisify } from "node:util"
import { brotliCompressSync, gzipSync } from "node:zlib"

const exec = promisify(execFile)
const root = resolve(import.meta.dirname, "../..")
const hash = bytes => createHash("sha256").update(bytes).digest("hex")
const access = randomUUID(), secret = randomUUID()

// Check the actual wire request, including host:port, payload and signed object metadata.
async function verifySignature({ headers, method, url }, body) {
  const timestamp = headers["x-amz-date"]
  assert.match(timestamp, /^\d{8}T\d{6}Z$/)
  assert.equal(headers["x-amz-content-sha256"], hash(body))
  const date = timestamp.slice(0, 8)
  const scope = date + "/auto/s3/aws4_request"
  const names = ["cache-control", "content-encoding", "content-type", "host", "x-amz-content-sha256", "x-amz-date"]
    .filter(name => name in headers)
  const signed = names.join(";")
  const lines = names.map(name => name + ":" + headers[name])
  const canonical = [method, url, "", ...lines, "", signed, hash(body)].join("\n")
  const message = `AWS4-HMAC-SHA256\n${timestamp}\n${scope}\n${hash(canonical)}`
  let key = Buffer.from("AWS4" + secret)
  for (const value of [date, "auto", "s3", "aws4_request", message]) {
    const hmac = await subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
    key = Buffer.from(await subtle.sign("HMAC", hmac, Buffer.from(value)))
  }
  assert.equal(headers.authorization,
    `AWS4-HMAC-SHA256 Credential=${access}/${scope}, SignedHeaders=${signed}, Signature=${key.toString("hex")}`)
}

const marker = "r2-manifest.json"

async function localR2(t, dir, prefix = "") {
  const objects = new Map(), writes = [], errors = []
  const reads = []
  const objectPrefix = prefix ? prefix + "/" : ""
  const cdn = "/cdn/" + objectPrefix
  const bucket = "/test-bucket/" + objectPrefix
  let fail
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, "http://localhost").pathname
      if (req.method === "GET") {
        assert(path.startsWith(cdn))
        assert.equal(req.headers.authorization, undefined)
        const name = path.slice(cdn.length)
        reads.push(name)
        const saved = objects.get(name)
        const headers = Object.fromEntries(["cache-control", "content-type", "content-encoding"]
          .filter(header => saved?.headers[header]).map(header => [header, saved.headers[header]]))
        return res.writeHead(fail === "GET" ? 503 : saved ? 200 : 404, headers).end(saved?.body)
      }
      assert(path.startsWith(bucket))
      const name = path.slice(bucket.length)
      const body = await buffer(req)
      await verifySignature(req, body)
      writes.push(req.method + " " + name)
      if (name === fail) return res.writeHead(500).end()
      if (req.method === "DELETE") objects.delete(name)
      else {
        assert.equal(req.method, "PUT")
        objects.set(name, { body, headers: req.headers })
      }
      res.writeHead(200).end()
    } catch (error) {
      errors.push(error)
      res.writeHead(400).end()
    }
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())
  const endpoint = "http://127.0.0.1:" + server.address().port
  const env = {
    R2_ACCOUNT_ID: "local", R2_ACCESS_KEY_ID: access, R2_SECRET_ACCESS_KEY: secret,
    R2_BUCKET: "test-bucket", R2_PUBLIC_URL: endpoint + "/cdn/", R2_ENDPOINT: endpoint,
  }
  async function run(...flags) {
    writes.length = 0
    try {
      const args = [".github/scripts/r2-sync.mjs", dir, "--concurrency", "2", ...flags]
      if (prefix) args.push("--prefix", "/" + prefix + "/")
      return (await exec(process.execPath, args, { cwd: root, env })).stdout
    } finally {
      assert.deepEqual(errors, [])
    }
  }
  return { run, env, objects, reads, writes, baseUrl: endpoint + cdn, setFailure: value => { fail = value } }
}

test("sync a verified CDN export through a local R2 endpoint", async t => {
  const temp = await mkdtemp(join(tmpdir(), "geocodelm-r2-"))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const dir = join(temp, "export")
  const raw = Buffer.from("country data"), br = brotliCompressSync(raw), gz = gzipSync(raw)
  for (const [folder, data] of [["br", br], ["gz", gz], ["wasm", Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])]]) {
    await mkdir(join(temp, "files", folder), { recursive: true })
    await writeFile(join(temp, "files", folder, folder === "wasm" ? "map.wasm" : "DE.bin"), data)
  }
  const DE = { raw: raw.length, br: br.length, gz: gz.length, sha256: hash(raw) }
  await writeFile(join(temp, "manifest.json"), JSON.stringify({ files: { DE }, wasm: ["map.wasm"] }))
  await exec(process.execPath, ["scripts/cdn-export.ts", temp, dir], { cwd: root })

  const { run, env, objects, writes, setFailure } = await localR2(t, dir, "v1/assets")

  const assets = ["DE.bin", "br/DE.bin", "gz/DE.bin", "wasm/map.wasm", "_headers", "manifest.json"]
  await t.test("missing configuration and explicit dry runs never upload", async () => {
    delete env.R2_ACCESS_KEY_ID
    assert.match(await run(), /Missing R2_ACCESS_KEY_ID[\s\S]*Dry run: 6 files hashed, 6 uploads/)
    assert.deepEqual(writes, [])
    env.R2_ACCESS_KEY_ID = access
    assert.match(await run("--force", "--dry-run"), /Dry run/)
    assert.deepEqual(writes, [])
    await assert.rejects(run("--concurrency=0"), /positive integer/)
  })

  await t.test("cold 404 uploads exact bytes and object metadata before the sync manifest", async () => {
    await run()
    assert.deepEqual(writes.slice(-2), ["PUT manifest.json", "PUT " + marker])
    assert.deepEqual([...objects.keys()].sort(), [...assets, marker].sort())
    const types = { "_headers": "text/plain; charset=utf-8", "wasm/map.wasm": "application/wasm" }
    const recorded = JSON.parse(objects.get(marker).body).files
    assert.deepEqual(Object.keys(recorded).sort(), [...assets].sort())
    for (const [name, { body, headers }] of objects) {
      const json = name.endsWith(".json")
      assert.equal(headers["content-type"], json ? "application/json" : types[name] ?? "application/octet-stream")
      assert.equal(headers["content-encoding"], undefined)
      assert.equal(headers["cache-control"], json ? "public, max-age=300, must-revalidate" : "public, max-age=31536000, immutable")
      if (name === marker) continue
      assert.deepEqual(body, await readFile(join(dir, name)))
      assert.equal(recorded[name], hash(body))
    }
  })

  await t.test("unprefixed objects use revalidating cache directives", async t => {
    const { run, objects } = await localR2(t, dir)
    await run()
    for (const [name, { headers }] of objects) {
      assert.equal(headers["cache-control"], name.endsWith(".json") ?
        "public, max-age=300, must-revalidate" : "public, max-age=3600, stale-while-revalidate=86400")
    }
  })

  await t.test("no-op skips every PUT, force republishes all objects", async () => {
    assert.match(await run(), /0 uploads, 0 deletions, r2-manifest.json unchanged/)
    assert.deepEqual(writes, [])
    await run("--force")
    assert.equal(writes.at(-1), "PUT " + marker)
    assert.deepEqual(writes.slice(0, -1).sort(), assets.map(name => "PUT " + name).sort())
  })

  await t.test("older metadata is refreshed once even when asset hashes match", async t => {
    const { run, objects, writes } = await localR2(t, dir)
    await run()
    const saved = objects.get(marker)
    const previous = JSON.parse(saved.body)
    const legacy = "DE.bin.br"
    const compressed = objects.get("br/DE.bin")
    objects.set(legacy, compressed)
    saved.body = Buffer.from(JSON.stringify({ version: 1, files: { ...previous.files, [legacy]: hash(compressed.body) } }))
    objects.get("DE.bin").headers["cache-control"] = "public, max-age=31536000, immutable"

    await run()
    assert.deepEqual(writes.slice(0, -1).sort(), assets.map(name => "PUT " + name).sort())
    assert.equal(writes.at(-1), "PUT " + marker)
    assert.equal(objects.get("DE.bin").headers["cache-control"], "public, max-age=3600, stale-while-revalidate=86400")
    assert(objects.has(legacy))
    await run()
    assert.deepEqual(writes, [])
    await run("--prune")
    assert.deepEqual(writes, ["DELETE " + legacy, "PUT " + marker])
    assert(!objects.has(legacy))
  })

  await t.test("one new file and one changed file produce exactly two asset PUTs", async () => {
    await writeFile(join(dir, "DE.bin"), "replacement")
    await writeFile(join(dir, "JP.bin"), "new")
    await run()
    assert.equal(writes.at(-1), "PUT " + marker)
    assert.deepEqual(writes.slice(0, -1).sort(), ["PUT DE.bin", "PUT JP.bin"])
    await run()
    assert.deepEqual(writes, [])
  })

  await t.test("prune can still remove a stale file after unrelated updates", async () => {
    await rm(join(dir, "JP.bin"))
    await writeFile(join(dir, "DE.bin"), "changed again")
    await run()
    assert.deepEqual(writes, ["PUT DE.bin", "PUT " + marker])
    assert(objects.has("JP.bin"))
    await run("--prune")
    assert.deepEqual(writes, ["DELETE JP.bin", "PUT " + marker])
    assert(!objects.has("JP.bin"))
    await run("--prune")
    assert.deepEqual(writes, [])
  })

  await t.test("read and upload errors leave the previous manifest intact", async () => {
    setFailure("GET")
    await assert.rejects(run(), /HTTP 503/)
    assert.deepEqual(writes, [])
    setFailure("DE.bin")
    await writeFile(join(dir, "DE.bin"), "retry")
    await assert.rejects(run(), /HTTP 500/)
    assert.deepEqual(writes, ["PUT DE.bin"])
    setFailure(undefined)
    await run()
    assert.deepEqual(writes, ["PUT DE.bin", "PUT " + marker])
  })
})

const dist = join(root, "dist")
test("geocoder reads a real country pack from synced CDN objects", {
  skip: existsSync(dist) ? false : "Build dist to run the SDK integration test",
}, async t => {
  const temp = await mkdtemp(join(tmpdir(), "geocodelm-r2-sdk-"))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const source = join(temp, "dist")
  const exported = join(temp, "export")
  const manifest = JSON.parse(await readFile(join(dist, "manifest.json"), "utf8"))
  const files = { FR: manifest.files.FR, words: manifest.files.words }
  for (const folder of ["br", "gz"]) {
    await mkdir(join(source, "files", folder), { recursive: true })
    for (const name of Object.keys(files)) {
      await copyFile(join(dist, "files", folder, name + ".bin"), join(source, "files", folder, name + ".bin"))
    }
  }
  await writeFile(join(source, "manifest.json"), JSON.stringify({
    ...manifest, files, wasm: [],
  }))
  await exec(process.execPath, ["scripts/cdn-export.ts", source, exported], { cwd: root })
  const { run, objects, reads, baseUrl } = await localR2(t, exported)
  await run()
  const { createGeocoder } = await import("../../dist/index.js")
  const keys = []
  const r2 = { async get(key) {
    keys.push(key)
    const object = objects.get(key)
    return object ? { arrayBuffer: async () => Uint8Array.from(object.body).buffer } : null
  } }
  for (const [name, config] of [
    ["default HTTP", { baseUrl }],
    ["raw HTTP", { baseUrl, transport: "http" }],
    ["R2 binding", { r2 }],
  ]) {
    await t.test(name, async () => {
      reads.length = 0
      const result = await createGeocoder(config).geocode("75008", { country: "FR" })
      assert.equal(result?.name, "Paris")
      assert.equal(result.postcode, "75008")
      assert.equal(result.matchCode.postcode, "exact")
      if (config.r2) {
        assert.deepEqual(keys, ["br/words.bin", "br/FR.bin"])
        assert.deepEqual(reads, [])
      } else if (config.transport === "http") {
        assert.deepEqual(reads, ["words.bin", "FR.bin"])
      } else {
        assert.equal(reads.length, 2)
        const folder = reads[0].split("/")[0]
        assert.match(folder, /^(br|gz)$/)
        assert.deepEqual(reads, [folder + "/words.bin", folder + "/FR.bin"])
      }
    })
  }
})

async function yaml(path) {
  // YAML 1.1 treats the workflow key "on" as a boolean.
  const { stdout } = await exec("bun", ["-e", "console.log(JSON.stringify(Bun.YAML.parse(await Bun.file(process.argv[1]).text())))",
    path], { cwd: root })
  return JSON.parse(stdout)
}

function step(job, name) {
  const found = job.steps.find(step => step.name === name)
  assert(found, `Missing ${name} in ${job.name}`)
  return found
}

async function workflow(name) {
  const workflow = await yaml(`.github/workflows/${name}.yml`)
  const { changes } = workflow.jobs
  assert.equal(step(changes, "filter[changes]").uses, "dorny/paths-filter@v3")
  assert.equal(step(changes, "filter[changes]").with.filters, ".github/change-filters.yml")
  for (const job of Object.values(workflow.jobs)) {
    assert.equal(job["runs-on"], "ubuntu-latest")
    assert(job["timeout-minutes"] > 0)
    if (job.name === "deploy[pages]") continue
    const checkout = step(job, "checkout")
    assert.equal(checkout.uses, "actions/checkout@v6")
    assert.equal(checkout.with["persist-credentials"], false)
    if (job !== changes) {
      const setup = step(job, "setup[tools]")
      assert.equal(setup.uses, "jdx/mise-action@v3")
      assert.equal(setup.with.cache, true)
    }
  }
  return workflow
}

async function deployment(target) {
  const deploy = await workflow("deploy-" + target)
  assert.equal(deploy.name, `deploy[${target}]`)
  assert.deepEqual(deploy.on.push, { branches: ["main"] })
  assert(Object.hasOwn(deploy.on, "workflow_dispatch"))
  assert.deepEqual(deploy.concurrency, { group: "deploy-" + target, "cancel-in-progress": false })
  assert.deepEqual(deploy.permissions, { contents: "read" })
  const { changes } = deploy.jobs
  assert.deepEqual(changes.permissions, { contents: "read", actions: "read" })
  assert.equal(step(changes, "checkout").with["fetch-depth"], 0)
  const baseline = step(changes, "resolve[baseline]")
  assert(baseline.run.includes(`/actions/workflows/deploy-${target}.yml/runs?branch=main&status=success`))
  assert(baseline.run.includes('git merge-base --is-ancestor "$baseline" "$GITHUB_SHA"'))
  const filter = step(changes, "filter[changes]")
  assert.equal(filter.if, "steps.baseline.outputs.force == 'false'")
  assert.equal(filter.with.base, "${{ steps.baseline.outputs.sha }}")
  assert.equal(filter.with.ref, "${{ github.sha }}")
  assert(changes.outputs[target].includes("steps.baseline.outputs.force == 'true'"))
  assert(changes.outputs[target].includes(`steps.filter.outputs.${target} == 'true'`))
  return deploy
}

test("change filters separate runtime inputs from tests and workflow checks", async () => {
  const filters = await yaml(".github/change-filters.yml")
  const matches = (filter, path) => filters[filter].flat(Infinity).some(pattern => matchesGlob(path, pattern))
  for (const [path, targets] of [
    ["mise.toml", ["pages", "r2"]],
    ["dist/manifest.json", ["pages", "r2"]],
    ["apps/web/index.html", ["pages"]],
    ["scripts/restore-inputs.sh", ["pages", "r2"]],
    ["models/autocomplete/index.ts", ["pages"]],
    ["models/countries/engine/index.ts", ["pages"]],
    ["models/landmarks/sights.test.ts", []],
    ["packages/forward/src/geocoder.ts", ["pages"]],
    ["scripts/cdn-export.ts", ["r2"]],
    [".github/scripts/r2-sync.mjs", ["r2"]],
    [".github/workflows/deploy-r2.yml", ["r2"]],
    [".github/workflows/deploy-pages.yml", ["pages"]],
    [".github/scripts/r2-sync.test.mjs", []],
    ["packages/forward/test/sdk.test.ts", []],
    ["README.md", []],
  ]) {
    assert.deepEqual(["pages", "r2"].filter(target => matches(target, path)), targets, path)
    for (const target of targets) assert(matches(target + "_checks", path), path)
  }
  assert(matches("r2_checks", ".github/scripts/r2-sync.test.mjs"))
  for (const path of ["packages/forward/test/sdk.test.ts", "packages/forward/package.json", "models/world/ribbon-2mb/runtime.js",
    "evals/product-evals.sha256", "scripts/build.ts", "package.json", "bun.lock", "tsconfig.json"]) {
    assert(matches("checks", path), path)
  }
  for (const path of ["models/reverse/src/index.ts", "models/reverse/2mb/dist/index.js", "models/reverse/5mb/dist/map.wasm"])
    assert.deepEqual(["checks", "pages", "pages_checks", "r2", "r2_checks"].filter(target => matches(target, path)),
      ["checks", "pages", "pages_checks"], path)
})

function checkPagesBuild(job) {
  assert.equal(step(job, "restore[inputs]").run, "bash scripts/restore-inputs.sh pages")
  assert.equal(step(job, "build[pages]").run, "just site")
}

test("Pages deploys the built artifact and smoke tests the resulting URL", async () => {
  const { jobs: { build, pages } } = await deployment("pages")
  assert.equal(build.needs, "changes")
  assert.equal(build.if, "needs.changes.outputs.pages == 'true'")
  assert.equal(build.permissions, undefined)
  checkPagesBuild(build)
  const upload = step(build, "upload[pages]")
  assert.equal(upload.uses, "actions/upload-pages-artifact@v3")
  assert.equal(upload.with.path, "datasets/page/site")
  assert.equal(pages.needs, "build")
  assert.deepEqual(pages.permissions, { pages: "write", "id-token": "write" })
  const url = "${{ steps.deploy.outputs.page_url }}"
  assert.deepEqual(pages.environment, { name: "github-pages", url })
  const deploy = step(pages, "deploy[pages]")
  assert.equal(deploy.uses, "actions/deploy-pages@v4")
  assert.equal(deploy.id, "deploy")
  const smoke = step(pages, "smoke[pages]")
  assert.equal(smoke.env.PAGE_URL, url)
  assert.match(smoke.run, /curl .*--fail .*--retry \d+ .*"\$PAGE_URL"/)
})

test("R2 gates production sync on checks and confines credentials to the sync step", async () => {
  const workflow = await deployment("r2")
  const { check, r2 } = workflow.jobs
  assert.equal(check.needs, "changes")
  assert.equal(check.if, "needs.changes.outputs.r2 == 'true'")
  assert.equal(step(check, "test[r2-sync]").run, "node .github/scripts/r2-sync.test.mjs")
  assert.deepEqual(r2.needs, ["changes", "check"])
  assert(r2.if.includes("needs.check.result == 'success'"))
  assert.equal(r2.environment, "production")
  const sync = step(r2, "sync[r2]")
  const build = step(r2, "export[cdn]")
  assert(r2.steps.indexOf(build) < r2.steps.indexOf(sync))
  assert.equal(step(r2, "restore[inputs]").run, "bash scripts/restore-inputs.sh r2")
  assert(build.run.includes("node scripts/cdn-export.ts dist /tmp/geocodelm-cdn"))
  assert(sync.run.includes("node .github/scripts/r2-sync.mjs /tmp/geocodelm-cdn"))
  for (const [key, value] of [["dry_run", true], ["force", false]]) {
    const input = workflow.on.workflow_dispatch.inputs[key]
    assert.equal(input.type, "boolean")
    assert.equal(input.default, value)
    assert.equal(sync.env[key.toUpperCase()], "${{ inputs." + key + " }}")
    assert(sync.run.includes("--" + key.replace("_", "-")))
  }
  for (const key of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_URL"]) {
    assert(sync.env[key].includes("secrets." + key))
    assert(sync.run.includes(`-z "$${key}"`))
  }
  assert.doesNotMatch(JSON.stringify(workflow, (_, value) => value === sync ? undefined : value), /secrets\./)
})

test("PR checks build Pages and the SDK, typecheck strictly and run the fast suites", async () => {
  const ci = await workflow("ci")
  assert.deepEqual(Object.keys(ci.on), ["pull_request"])
  assert.deepEqual(ci.permissions, { contents: "read", "pull-requests": "read" })
  const { changes, geocodelm, pages, r2 } = ci.jobs
  for (const [job, output, filter] of [[geocodelm, "checks", "checks"], [pages, "pages", "pages_checks"], [r2, "r2", "r2_checks"]]) {
    assert.equal(job.needs, "changes")
    assert.equal(job.if, `needs.changes.outputs.${output} == 'true'`)
    assert.equal(changes.outputs[output], "${{ steps.filter.outputs." + filter + " }}")
  }
  checkPagesBuild(pages)
  assert.equal(step(r2, "test[r2-sync]").run, "node .github/scripts/r2-sync.test.mjs")
  assert.equal(step(geocodelm, "install[dependencies]").run, "bun install --frozen-lockfile")
  assert.equal(step(geocodelm, "restore[inputs]").run, "bash scripts/restore-inputs.sh ci")
  assert.equal(step(geocodelm, "build[sdk]").run, "just build")
  assert.equal(step(geocodelm, "check[eval-integrity]").run, "just eval-integrity")
  assert.equal(step(geocodelm, "typecheck").run, "just typecheck")
  assert.equal(step(geocodelm, "test[all]").run, "just test")
  const justfile = await readFile(new URL("../../justfile", import.meta.url), "utf8")
  const config = JSON.parse(await readFile(join(root, "tsconfig.json"), "utf8"))
  assert.equal(config.compilerOptions.strict, true)
  assert.match(justfile, /\btsc\b[^\n]*tsconfig\.json/)
  for (const path of ["core/test/timezone", "autocomplete/test/suggest-engine", "forward/test/sdk", "reverse/test/reverse",
    "forward/test/compat", "forward/test/adapters", "forward/test/cli"]) {
    assert(justfile.includes(`packages/${path}.test.ts`), path)
  }
  assert(justfile.includes("models/landmarks/sights.test.ts"))
})

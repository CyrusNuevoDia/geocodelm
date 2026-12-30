import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { openRouter, passesFromNothing, ROUTER_BARS, type Given } from "./index.ts"

const bytes = new Uint8Array(readFileSync(new URL("../dist/router.bin", import.meta.url))).buffer
const [bar, barGiven] = new Float32Array(bytes, 48, 2)
const router = openRouter(bytes)

// Reproduce packages/forward/src/geocoder.ts on a copy so the original header stays intact.
const copy = bytes.slice(0)
const [all, ...barred] = [1, 0.02, 0.1, 0.2, 0.5, 0.8].map((threshold) => {
  new Float32Array(copy, 48, 1)[0] = threshold
  return openRouter(copy)
})
function legacy(text: string, near?: Given["near"]) {
  const routes = all.route(text, 6, { near })
  const passes = barred.filter((r) => r.route(text, 1, { near }).length).length / barred.length
  return { routes, passes }
}

assert.deepEqual(ROUTER_BARS, [0.02, 0.1, 0.2, 0.5, 0.8])
assert.equal(passesFromNothing(0, false), 0)
assert.equal(passesFromNothing(0), 1)
for (const [i, threshold] of ROUTER_BARS.entries()) {
  assert.equal(passesFromNothing(threshold), (5 - i) / 5)
  assert.equal(passesFromNothing(threshold + Number.EPSILON), (4 - i) / 5)
}

// Expected pass ratios from the original six routers without a location hint.
const expected = new Map<string, number>([
  ["Paris", 1], ["Paris, Texas", 1], ["London", 1], ["São Paulo", 1], ["75008 Paris", 1],
  ["深圳市南山区 518057", 1], ["420111 Казань", 1], ["90210", 0.8], ["Main Street", 0.8],
  ["hello", 0.6], ["foo bar", 0.4], ["hello world", 0.2], ["John", 0],
  ["invoice 60311", 0], ["(415) 555-0132", 0], ["2024-11-05", 0], ["SKU 94043", 0],
])
const empty = ["", "   ", "… 🗺️?!"]
const texts = [...empty, ...expected.keys()]
const toronto = { lat: 43.65, lng: -79.38 }
const cases = [undefined, toronto].flatMap((near) => texts.map((text) => ({ text, near })))
for (const { text, near } of cases) {
  const hasWords = !empty.includes(text)
  const { nothing, routes, bar: actualBar, barGiven: actualBarGiven } = router.inspect(text, 6, { near })
  assert.equal(actualBar, bar)
  assert.equal(actualBarGiven, barGiven)
  assert.ok(nothing >= 0 && nothing <= 1)
  if (!hasWords) assert.equal(nothing, 1)
  assert.equal(routes.length, hasWords ? 6 : 0)
  assert.ok(routes.every((r, i) => r.probability >= 0 && (!i || r.probability <= routes[i - 1].probability)))
  assert.ok(routes.reduce((sum, r) => sum + r.probability, 0) <= 1)
  const passes = passesFromNothing(nothing)
  if (!near) assert.equal(passes, expected.get(text) ?? 0, text)
  assert.deepEqual({ routes, passes }, legacy(text, near), text)
  assert.deepEqual(router.route(text, undefined, { near }), nothing > bar ? [] : routes.slice(0, 3), text)

  // Join only passes near to the five barred routers. A country changes the cutoff and ranking, never the score.
  const given = { near, country: "ca" }
  const forced = hasWords ? [{ country: "CA", probability: 1 }] : []
  assert.deepEqual(router.inspect(text, 6, given), { nothing, routes: forced, bar, barGiven }, text)
  assert.deepEqual(router.route(text, 6, given), nothing > barGiven ? [] : forced, text)
}
assert.equal(router.inspect("Paris").routes.length, 3)
assert.deepEqual(router.route("Paris", 0), [])
assert.deepEqual(router.route("Paris", 0, { country: "fr" }), [{ country: "FR", probability: 1 }])
assert.equal(router.route("London")[0].country, "GB")
assert.equal(router.route("London", 1, { near: toronto })[0].country, "CA")
console.log(`Parity passed for ${cases.length} queries with and without a country, covering all six pass ratios.`)

function single(text: string, near?: Given["near"]) {
  const { routes, nothing } = router.inspect(text, 6, { near })
  return { routes, passes: passesFromNothing(nothing) }
}
const rounds = 50
function time(run: typeof single) {
  for (const { text, near } of cases) run(text, near)
  const start = performance.now()
  for (let i = 0; i < rounds; i++) for (const { text, near } of cases) run(text, near)
  return performance.now() - start
}
const six = time(legacy), one = time(single)
console.log(`${cases.length * rounds} queries: 6× route ${six.toFixed(1)} ms, inspect + passes ${one.toFixed(1)} ms (${(six / one).toFixed(2)}×)`)

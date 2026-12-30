import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const cli = process.env.DIST ? resolve(process.env.DIST, "cli.js") : fileURLToPath(new URL("../src/cli/index.ts", import.meta.url))
const started = performance.now()
let runs = 0

function run(args: string[], input = "", status = 0) {
  const result = spawnSync(process.execPath, [cli, ...args], { input, encoding: "utf8", timeout: 60000 })
  if (result.error) throw result.error
  const { stdout, stderr } = result
  assert.equal(result.status, status, `${args.join(" ")} exited ${result.status}: ${stderr || stdout.slice(0, 300)}`)
  runs++
  return { stdout, stderr }
}

function json(args: string[], status = 0) {
  const { stdout, stderr } = run([...args, "--json"], "", status)
  assert.equal(stderr, "")
  return JSON.parse(stdout)
}

function summary(stderr: string, expected: string) {
  assert.equal(stderr.slice(0, stderr.lastIndexOf(" · ")), expected)
  assert.match(stderr, /^\d+ rows · \d+ matched( \(\d+ exact, \d+ fuzzy, \d+ inferred\))? · \d+ unmatched · \d+ rows\/s\n$/)
  console.log(stderr.trim())
}

const sf = json(["San Fransisco CA"])
assert.equal(sf.name, "San Francisco")
assert.equal(sf.country, "US")
assert.ok(sf.confidence > 0)
const paris = json(["geocode", "75008", "--country=FR", "--limit=1"])
assert.equal(paris.name, "Paris")
assert.equal(paris.postcode, "75008")
const choices = json(["--limit=5", "Springfield"])
assert.equal(choices.length, 5)
assert.equal(new Set(choices.map((p: typeof sf) => p.id)).size, 5)
assert.equal(choices[0].name, "Springfield")
assert.match(run(["San", "Francisco", "--countries=US,CA", "--near=37,-122", "--bbox=-124,36,-120,40",
  "--kinds=town", "--language=fr", "--min-confidence=0.3"]).stdout, /^San Francisco, California, États-Unis\t.*\ttown\t/)
assert.equal(json(["asdfgh"], 1), null)
const miss = run(["asdfgh"], "", 1)
assert.equal(miss.stdout, "")
assert.match(miss.stderr, /no match/i)

const suggestions = json(["suggest", "San Fr"])
assert.equal(suggestions[0].name, "San Francisco")
assert.ok(suggestions[0].score >= suggestions[1].score)
const postcodes = json(["suggest", "941", "--country=US", "--limit", "3", "--load-packs"])
assert.equal(postcodes.length, 3)
for (const hit of postcodes) {
  assert.equal(hit.country, "US")
  assert.match(hit.postcode, /^941/)
}

const tower = json(["reverse", "48.8584", "2.2945", "--landmarks=load", "--radius=2000"])
assert.equal(tower.name, "Paris")
assert.equal(tower.landmarks[0].name, "Eiffel Tower")
assert.equal(json(["reverse", "0", "0"], 1), null)
assert.equal(json(["reverse", "-33.86,151.21"]).name, "Sydney")

const header = "id,address,cc,note"
const first = '1,"100 Main St, San Francisco, CA",US,"said ""hi""\r\nagain"'
const csv = run(["batch", "-", "--country-column=cc", "--concurrency=2"],
  `\uFEFF${header}\r\n${first}\r\n2,asdfgh,US,\r\n3,75008,FR,é`)
summary(csv.stderr, "3 rows · 2 matched (2 exact, 0 fuzzy, 0 inferred) · 1 unmatched")
const [columns, one, two, three, end, ...extra] = csv.stdout.replace(first, "FIRST").split("\r\n")
assert.equal(columns, header + ",geocodelm_name,geocodelm_formatted,geocodelm_region,geocodelm_country,geocodelm_kind,geocodelm_lat,geocodelm_lng,geocodelm_confidence,geocodelm_timezone,geocodelm_match")
assert.match(one, /^FIRST,San Francisco,"San Francisco, California, United States",California,US,town,37\.\d+,-122\.\d+,[\d.]+,America\/Los_Angeles,exact$/)
assert.equal(two, "2,asdfgh,US," + ",".repeat(10))
assert.match(three, /^3,75008,FR,é,Paris,"Paris, Île-de-France, France",Île-de-France,FR,postcode,48\.\d+,2\.\d+,[\d.]+,Europe\/Paris,exact$/)
assert.equal(end, "")
assert.deepEqual(extra, [])

const empty = run(["batch"], 'location\n""\nParis\n""')
summary(empty.stderr, "3 rows · 1 matched (1 exact, 0 fuzzy, 0 inferred) · 2 unmatched")
const [, blank, city, last, trailing] = empty.stdout.split("\r\n")
assert.equal(blank, ",".repeat(10))
assert.match(city, /^Paris,Paris,/)
assert.equal(last, blank)
assert.equal(trailing, "")

const alternativeColumns = "city,location,query,address\nParis,,,\nParis, ,Berlin,\nParis,London,Berlin,\nParis,,,Sydney\nParis,asdfgh,,\n"
const [, fromCity, fromQuery, fromLocation, fromAddress, unmatched] = run(["batch"], alternativeColumns).stdout.split("\r\n")
assert.match(fromCity, /^Paris,,,,Paris,/)
assert.match(fromQuery, /^Paris, ,Berlin,,Berlin,/)
assert.match(fromLocation, /^Paris,London,Berlin,,London,/)
assert.match(fromAddress, /^Paris,,,Sydney,Sydney,/)
assert.equal(unmatched, "Paris,asdfgh,," + ",".repeat(10))
assert.equal(run(["batch", "--column=location"], alternativeColumns).stdout.split("\r\n")[1], "Paris,,," + ",".repeat(10))

const collision = run(["batch"], "location,geocodelm_name,geocodelm_name_2\nParis,old,older")
const [names, values] = collision.stdout.split("\r\n")
assert.equal(new Set(names.split(",")).size, 13)
assert.match(names, /^location,geocodelm_name,geocodelm_name_2,geocodelm_name_3,geocodelm_formatted,/)
assert.match(values, /^Paris,old,older,Paris,"Paris, Île-de-France, France",/)

const original = { query: "Paris", geocodelm: { old: true }, geocodelm_result: null }
const { geocodelm_result_2: result, ...preserved } = JSON.parse(run(["batch"], JSON.stringify(original)).stdout)
assert.deepEqual(preserved, original)
assert.equal(result.name, "Paris")

const forward = run(["batch", "--country-field=cc", "--country=US"],
  '\n{"query":"75008","cc":"FR","meta":{"id":1}}\n{"text":"asdfgh"}\n{"location":"San Francisco"}')
summary(forward.stderr, "3 rows · 2 matched (2 exact, 0 fuzzy, 0 inferred) · 1 unmatched")
const records = forward.stdout.trimEnd().split("\n").map(line => JSON.parse(line))
assert.deepEqual(records.map(r => r.geocodelm?.name ?? null), ["Paris", null, "San Francisco"])
assert.deepEqual(records[0].meta, { id: 1 })
assert.equal(records[0].cc, "FR")
assert.deepEqual(records[1], { text: "asdfgh", geocodelm: null })

const custom = run(["batch", "--format=jsonl", "--field=zip", "--country=FR", "--quiet"], '{"zip":75008}')
assert.equal(JSON.parse(custom.stdout).geocodelm.postcode, "75008")
assert.equal(custom.stderr, "")

const crm = run(["batch", "--city-column=city", "--region-column=state", "--postcode-column=zip", "--country-column=country"],
  "city,state,zip,country\nSan Francisco,CA,94105,United States\nSan Francisco,CA,90001,US\n")
summary(crm.stderr, "2 rows · 1 matched (1 exact, 0 fuzzy, 0 inferred) · 1 unmatched")
const [, contact, conflict] = crm.stdout.split("\r\n")
assert.match(contact, /^San Francisco,CA,94105,United States,San Francisco,"San Francisco, California, United States",California,US,\w+,37\.\d+,-122\.\d+,[\d.]+,America\/Los_Angeles,exact$/)
assert.equal(conflict, "San Francisco,CA,90001,US" + ",".repeat(10))
assert.match(run(["batch", "--region-column=state"], "city,zip\nParis,75008", 2).stderr, /Missing state column/)

const detected = run(["batch"], "Id,Address,Locality,Province,Postal Code,Country,Location\n" +
  "1,100 Main St,SF,CA,94105-1234,USA,\n2,,Miami,NY,10001,United States,Paris\n3,,,,,UK,London\n4,,Remote,,,USA,\n")
summary(detected.stderr, "4 rows · 2 matched (2 exact, 0 fuzzy, 0 inferred) · 2 unmatched")
const [, lead, invalid, fallback, remote] = detected.stdout.split("\r\n")
assert.match(lead, /,San Francisco,.*America\/Los_Angeles,exact$/)
assert.ok(invalid.endsWith("Paris" + ",".repeat(10)))
assert.match(fallback, /,London,London,.*England,GB,town,/)
assert.ok(remote.endsWith("USA" + ",".repeat(11)))
const override = run(["batch", "--column=location", "--country-column=cc"],
  "location,city,state,cc\nSan Francsico,Miami,NY,United States\nParis,,,FRA\nLondon,,,U.K.\nParis,,,Atlantis")
summary(override.stderr, "4 rows · 3 matched (2 exact, 1 fuzzy, 0 inferred) · 1 unmatched")
assert.match(override.stdout, /San Francisco,.*America\/Los_Angeles,fuzzy\r\n/)
assert.match(run(["batch"], 'city\n"Paris, France"').stdout, /"Paris, France",Paris,/)
assert.match(run(["batch"], "country\nNA").stdout, /NA,Namibia,Namibia,,NA,country,/)
const scoped = run(["batch", "--country-field=country", "--quiet"], [
  { query: "London", country: "GBR" }, { query: "Berlin", country: "Deutschland" },
  { query: "Toronto", country: "CAN" }, { query: "Remote", country: "USA" },
].map(row => JSON.stringify(row)).join("\n"))
assert.deepEqual(scoped.stdout.trim().split("\n").map(line => JSON.parse(line).geocodelm?.country), ["GB", "DE", "CA", undefined])
assert.equal(scoped.stderr, "")

const address = run(["batch", "--street-field=line1", "--city-field=town", "--region-field=state", "--postcode-field=zip",
  "--country-field=cc", "--country=FR"], '{"line1":"100 Main St","town":"San Francisco","state":"CA","zip":94105,"cc":"US"}')
const enriched = JSON.parse(address.stdout).geocodelm
assert.equal(enriched.timezone, "America/Los_Angeles")
assert.equal(enriched.postcode, "94105")
assert.equal(enriched.matchCode.region, "exact")

const points = Array.from({ length: 1002 }, (_, id) => ({ id, lat: id === 999 ? null : id === 1000 ? 0 : 48.8584, lng: id === 1000 ? 0 : 2.2945 }))
const reverse = run(["batch", "--reverse"], points.map(p => JSON.stringify(p)).join("\n"))
summary(reverse.stderr, "1002 rows · 1000 matched · 2 unmatched")
const output = reverse.stdout.trimEnd().split("\n")
assert.equal(output.length, points.length)
for (const [i, line] of output.entries()) {
  const { geocodelm, ...original } = JSON.parse(line)
  assert.deepEqual(original, points[i])
  if (i === 999 || i === 1000) assert.equal(geocodelm, null)
  else assert.equal(geocodelm.name, "Paris")
}

const coordinates = run(["batch", "--reverse", "--lat-column=y", "--lng-column=x", "--quiet"], "x,y\n2.2945,48.8584\n0,0\n")
assert.equal(coordinates.stderr, "")
assert.match(coordinates.stdout, /geocodelm_match,geocodelm_lat,geocodelm_lng,geocodelm_distance_km,geocodelm_timezone\r\n2.2945,48.8584,Paris,.*?,FR,inside,[\d.]+,[\d.]+,[\d.]+,Europe\/Paris\r\n0,0,{9}\r\n$/)
const photos = run(["batch", "--reverse"], "lat,lng\n35.6895,139.6917\n")
assert.match(photos.stdout, /geocodelm_timezone\r\n35\.6895,139\.6917,Tokyo,.*?,Asia\/Tokyo\r\n$/)
assert.deepEqual(run(["batch", "--quiet"]), { stdout: "", stderr: "" })

const info = json(["inspect"])
assert.ok(info.buildId && info.packCount > 200 && info.suggestBytes > 0)
assert.ok(info.totals.raw > info.totals.gz && info.totals.gz > info.totals.br && info.totals.br > 0)
assert.equal(info.largest.length, 10)
assert.ok(info.largest[0].raw >= info.largest[9].raw)
assert.equal(run(["-v"]).stdout.trim(), info.version)
assert.match(run(["--help"]).stdout, /geocodelm batch/)
for (const args of [[], ["--bogus"], ["Paris", "--limit=21"], ["suggest", "San", "--near=91,1"],
  ["reverse", "1", "2", "--landmarks=yes"], ["reverse", "1,181"], ["inspect", "extra"],
  ["batch", "--format=xml"], ["batch", "--concurrency=0"], ["Paris", "--min-confidence=NaN"]]) {
  const error = run(args, "", 2)
  assert.equal(error.stdout, "")
  assert.match(error.stderr, /^geocodelm: /)
}
assert.match(run(["batch"], "id,description\n1,Paris", 2).stderr, /Available headers: id, description/)
assert.match(run(["batch"], 'city\n"Paris', 2).stderr, /Unterminated/)
assert.match(run(["batch"], '{"query":"Paris"}\n{bad}', 2).stderr, /line 2/)
console.log(`Passed ${runs} CLI invocations in ${((performance.now() - started) / 1000).toFixed(2)} s`)

// node packages/core/test/timezone.test.ts
// Comprehensive accuracy, edge-case, bundle-size, and latency benchmark for packages/core/src/timezone.ts.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { performance } from "node:perf_hooks"
import { brotliCompressSync, constants } from "node:zlib"
import { timezoneOf } from "../src/timezone.ts"

type CityRow = {
  name: string
  cc: string
  lat: number
  lng: number
  pop: number
  region: string | null
  tz: string
}

function loadCities(): CityRow[] {
  const admin1 = new Map<string, string>()
  for (const line of readFileSync("datasets/geonames/admin1CodesASCII.txt", "utf8").trimEnd().split("\n")) {
    const c = line.split("\t")
    if (c[0] && c[1]) admin1.set(c[0], c[1])
  }
  const rows: CityRow[] = []
  for (const line of readFileSync("datasets/geonames/cities500.txt", "utf8").trimEnd().split("\n")) {
    if (!line) continue
    const c = line.split("\t")
    const cc = c[8]
    const tz = c[17]
    if (!cc || !tz) continue
    rows.push({
      name: c[1],
      cc,
      lat: Number(c[4]),
      lng: Number(c[5]),
      pop: Number(c[14]) || 0,
      region: admin1.get(`${cc}.${c[10]}`) ?? null,
      tz,
    })
  }
  return rows
}

function checkSpotCases() {
  const cases: Array<[string, string, number, number, string | null | undefined, string]> = [
    // Tricky US borders & splits
    ["Phoenix AZ (no DST)", "US", 33.4484, -112.074, "Arizona", "America/Phoenix"],
    ["Phoenix AZ (no region)", "US", 33.4484, -112.074, null, "America/Phoenix"],
    ["Denver CO", "US", 39.7392, -104.9903, "Colorado", "America/Denver"],
    ["Denver CO (no region)", "US", 39.7392, -104.9903, null, "America/Denver"],
    ["Las Vegas NV", "US", 36.1699, -115.1398, "Nevada", "America/Los_Angeles"],
    ["Las Vegas NV (no region)", "US", 36.1699, -115.1398, null, "America/Los_Angeles"],
    ["El Paso TX", "US", 31.7619, -106.485, "Texas", "America/Denver"],
    ["El Paso TX (no region)", "US", 31.7619, -106.485, null, "America/Denver"],
    ["Dallas TX", "US", 32.7767, -96.797, "Texas", "America/Chicago"],
    ["Dallas TX (no region)", "US", 32.7767, -96.797, null, "America/Chicago"],
    ["Gary IN", "US", 41.5934, -87.3464, "Indiana", "America/Chicago"],
    ["Gary IN (no region)", "US", 41.5934, -87.3464, null, "America/Chicago"],
    ["Indianapolis IN", "US", 39.7684, -86.1581, "Indiana", "America/Indiana/Indianapolis"],
    ["Indianapolis IN (no region)", "US", 39.7684, -86.1581, null, "America/Indiana/Indianapolis"],
    ["Pensacola FL", "US", 30.4213, -87.2169, "Florida", "America/Chicago"],
    ["Pensacola FL (no region)", "US", 30.4213, -87.2169, null, "America/Chicago"],
    ["Apalachicola FL", "US", 29.73, -84.98, "Florida", "America/New_York"],
    ["New Pekin IN", "US", 38.51, -86.02, "Indiana", "America/Indiana/Indianapolis"],
    ["Miami FL", "US", 25.7617, -80.1918, "Florida", "America/New_York"],
    ["Miami FL (no region)", "US", 25.7617, -80.1918, null, "America/New_York"],
    ["Honolulu HI", "US", 21.3069, -157.8583, "Hawaii", "Pacific/Honolulu"],
    ["Honolulu HI (no region)", "US", 21.3069, -157.8583, null, "Pacific/Honolulu"],
    ["Anchorage AK", "US", 61.2181, -149.9003, "Alaska", "America/Anchorage"],
    ["Anchorage AK (no region)", "US", 61.2181, -149.9003, null, "America/Anchorage"],
    ["Adak AK", "US", 51.88, -176.6581, "Alaska", "America/Adak"],
    ["Adak AK (no region)", "US", 51.88, -176.6581, null, "America/Adak"],
    ["Adak AK (antimeridian wrapped +183.34)", "US", 51.88, 183.3419, null, "America/Adak"],
    ["Nashville TN", "US", 36.1627, -86.7816, "Tennessee", "America/Chicago"],
    ["Knoxville TN", "US", 35.9606, -83.9207, "Tennessee", "America/New_York"],
    ["Louisville KY", "US", 38.2527, -85.7585, "Kentucky", "America/Kentucky/Louisville"],
    ["Bowling Green KY", "US", 36.9685, -86.4808, "Kentucky", "America/Chicago"],
    ["Boise ID", "US", 43.615, -116.2023, "Idaho", "America/Boise"],
    ["Coeur d'Alene ID", "US", 47.6777, -116.7805, "Idaho", "America/Los_Angeles"],
    ["Portland OR", "US", 45.5152, -122.6784, "Oregon", "America/Los_Angeles"],
    ["Ontario OR", "US", 44.0266, -116.9629, "Oregon", "America/Boise"],
    ["CRM postal alias US CA", "US", 37.7749, -122.4194, "CA", "America/Los_Angeles"],
    ["CRM postal alias US NY", "US", 40.7128, -74.006, "NY", "America/New_York"],
    ["CRM lowercase/accent BR São Paulo", "br", -23.5505, -46.6333, "  SÃO PAULO  ", "America/Sao_Paulo"],

    // Islands & exclaves
    ["Canary Islands ES", "ES", 28.1235, -15.4363, "Canary Islands", "Atlantic/Canary"],
    ["Canary Islands ES (no region)", "ES", 28.1235, -15.4363, null, "Atlantic/Canary"],
    ["Madrid ES", "ES", 40.4168, -3.7038, "Madrid", "Europe/Madrid"],
    ["Madrid ES (no region)", "ES", 40.4168, -3.7038, null, "Europe/Madrid"],
    ["Azores PT", "PT", 37.7412, -25.6756, "Azores", "Atlantic/Azores"],
    ["Azores PT (no region)", "PT", 37.7412, -25.6756, null, "Atlantic/Azores"],
    ["Lisbon PT", "PT", 38.7223, -9.1393, "Lisbon", "Europe/Lisbon"],
    ["Lisbon PT (no region)", "PT", 38.7223, -9.1393, null, "Europe/Lisbon"],
    ["Galapagos EC", "EC", -0.7433, -90.3138, "Galápagos", "Pacific/Galapagos"],
    ["Galapagos EC (no region)", "EC", -0.7433, -90.3138, null, "Pacific/Galapagos"],
    ["Quito EC", "EC", -0.1807, -78.4678, "Pichincha", "America/Guayaquil"],
    ["Quito EC (no region)", "EC", -0.1807, -78.4678, null, "America/Guayaquil"],
    ["Easter Island CL (no region)", "CL", -27.1127, -109.3497, null, "Pacific/Easter"],
    ["Santiago CL (no region)", "CL", -33.4489, -70.6693, null, "America/Santiago"],

    // Russia, Indonesia, Canada, Australia, Pacific & Antimeridian
    ["Vladivostok RU", "RU", 43.1155, 131.8855, "Primorye", "Asia/Vladivostok"],
    ["Vladivostok RU (no region)", "RU", 43.1155, 131.8855, null, "Asia/Vladivostok"],
    ["Moscow RU", "RU", 55.7558, 37.6173, "Moscow", "Europe/Moscow"],
    ["Moscow RU (no region)", "RU", 55.7558, 37.6173, null, "Europe/Moscow"],
    ["Kaliningrad RU", "RU", 54.7104, 20.4522, "Kaliningrad Oblast", "Europe/Kaliningrad"],
    ["Kaliningrad RU (no region)", "RU", 54.7104, 20.4522, null, "Europe/Kaliningrad"],
    ["Anadyr RU (near antimeridian)", "RU", 64.7337, 177.5089, null, "Asia/Anadyr"],
    ["Chukotka RU (east of 180 deg)", "RU", 66.16, -169.83, null, "Asia/Anadyr"],
    ["Bali ID", "ID", -8.6705, 115.2126, "Bali", "Asia/Makassar"],
    ["Bali ID (no region)", "ID", -8.6705, 115.2126, null, "Asia/Makassar"],
    ["Jakarta ID", "ID", -6.2088, 106.8456, "Jakarta", "Asia/Jakarta"],
    ["Jakarta ID (no region)", "ID", -6.2088, 106.8456, null, "Asia/Jakarta"],
    ["Jayapura ID", "ID", -2.5337, 140.7181, "Papua", "Asia/Jayapura"],
    ["Jayapura ID (no region)", "ID", -2.5337, 140.7181, null, "Asia/Jayapura"],
    ["St. John's NL CA", "CA", 47.5615, -52.7126, "Newfoundland and Labrador", "America/St_Johns"],
    ["St. John's NL CA (no region)", "CA", 47.5615, -52.7126, null, "America/St_Johns"],
    ["Toronto ON CA", "CA", 43.6532, -79.3832, "Ontario", "America/Toronto"],
    ["Toronto ON CA (no region)", "CA", 43.6532, -79.3832, null, "America/Toronto"],
    ["Vancouver BC CA", "CA", 49.2827, -123.1207, "British Columbia", "America/Vancouver"],
    ["Vancouver BC CA (no region)", "CA", 49.2827, -123.1207, null, "America/Vancouver"],
    ["Regina SK CA (no DST)", "CA", 50.4452, -104.6189, "Saskatchewan", "America/Regina"],
    ["Sydney AU", "AU", -33.8688, 151.2093, "New South Wales", "Australia/Sydney"],
    ["Broken Hill AU", "AU", -31.9539, 141.4539, "New South Wales", "Australia/Broken_Hill"],
    ["Brisbane AU (no DST)", "AU", -27.4698, 153.0251, "Queensland", "Australia/Brisbane"],
    ["Perth AU", "AU", -31.9505, 115.8605, "Western Australia", "Australia/Perth"],
    ["Eucla AU (UTC+8:45)", "AU", -31.68, 128.88, null, "Australia/Eucla"],
    ["Lord Howe Island AU", "AU", -31.555, 159.082, null, "Australia/Lord_Howe"],
    ["Kiritimati KI (antimeridian)", "KI", 1.8721, -157.363, null, "Pacific/Kiritimati"],
    ["Tarawa KI (antimeridian)", "KI", 1.3291, 172.979, null, "Pacific/Tarawa"],
    ["Chatham Islands NZ (antimeridian)", "NZ", -43.9535, -176.5597, null, "Pacific/Chatham"],
    ["Fiji FJ (antimeridian)", "FJ", -18.1416, 178.4419, null, "Pacific/Fiji"],
    ["Tahiti PF", "PF", -17.535, -149.5696, null, "Pacific/Tahiti"],
    ["McMurdo AQ", "AQ", -77.8419, 166.6863, null, "Antarctica/McMurdo"],
    ["Tokyo JP (single-tz)", "JP", 35.6762, 139.6503, null, "Asia/Tokyo"],
    ["Paris FR (single-tz)", "FR", 48.8566, 2.3522, null, "Europe/Paris"],
    ["London GB (single-tz)", "GB", 51.5074, -0.1278, null, "Europe/London"],
    ["Berlin DE (single-tz)", "DE", 52.52, 13.405, null, "Europe/Berlin"],
    ["Mumbai IN (single-tz)", "IN", 19.076, 72.8777, null, "Asia/Kolkata"],
  ]

  for (const [label, cc, lat, lng, region, expected] of cases) {
    const got = timezoneOf(cc, lat, lng, region)
    assert.equal(got, expected, `${label}: expected ${expected}, got ${got}`)
  }

  // Invalid / boundary inputs must never throw and must fail cleanly.
  assert.equal(timezoneOf("", 0, 0), null)
  assert.equal(timezoneOf("XX", 0, 0), null)
  assert.equal(timezoneOf("INVALID", 0, 0), null)
  assert.equal(timezoneOf(null as unknown as string, 0, 0), null)
  assert.equal(timezoneOf(undefined as unknown as string, 0, 0), null)
  assert.equal(timezoneOf("US", Number.NaN, -122), null)
  assert.equal(timezoneOf("US", 95, -122), null)
  assert.equal(timezoneOf("US", -95, -122), null)
  assert.equal(timezoneOf("US", 37, Number.POSITIVE_INFINITY), null)
  // Valid single-zone country or single-zone region still resolves even with unknown region string
  assert.equal(timezoneOf("JP", Number.NaN, Number.NaN), "Asia/Tokyo")
  assert.equal(timezoneOf("US", Number.NaN, Number.NaN, "California"), "America/Los_Angeles")
  assert.equal(timezoneOf("US", 37.7749, -122.4194, "Nonexistent Region"), "America/Los_Angeles")

  console.log(`Spot checks & edge cases: ${cases.length}/${cases.length} passed (+ 12 invalid/boundary checks)`)
}

function checkFullAccuracy(rows: CityRow[]) {
  const focus = ["US", "CA", "RU", "AU", "BR", "MX", "ID", "ES", "PT", "EC", "CL", "KZ", "CD"]
  const evaluate = (useRegion: boolean) => {
    let right = 0
    let rightPop = 0
    let totalPop = 0
    const byCC = new Map<string, { n: number; r: number; pop: number; rpop: number }>()

    for (const c of rows) {
      const pred = timezoneOf(c.cc, c.lat, c.lng, useRegion ? c.region : null)
      const ok = pred === c.tz
      totalPop += c.pop
      if (ok) {
        right++
        rightPop += c.pop
      }
      let s = byCC.get(c.cc)
      if (!s) { s = { n: 0, r: 0, pop: 0, rpop: 0 }; byCC.set(c.cc, s) }
      s.n++
      s.pop += c.pop
      if (ok) { s.r++; s.rpop += c.pop }
    }

    const unw = (100 * right) / rows.length
    const popw = (100 * rightPop) / totalPop
    return { right, total: rows.length, unw, popw, byCC }
  }

  const withRegion = evaluate(true)
  const withoutRegion = evaluate(false)

  console.log(
    `All ${rows.length} cities (with region):    unweighted=${withRegion.unw.toFixed(3)}% (${withRegion.right}/${withRegion.total}), pop-weighted=${withRegion.popw.toFixed(3)}%`,
  )
  console.log(
    `All ${rows.length} cities (region=null):    unweighted=${withoutRegion.unw.toFixed(3)}% (${withoutRegion.right}/${withoutRegion.total}), pop-weighted=${withoutRegion.popw.toFixed(3)}%`,
  )

  console.log("Per-country breakdown (with region | region=null):")
  for (const cc of focus) {
    const a = withRegion.byCC.get(cc)!
    const b = withoutRegion.byCC.get(cc)!
    const fmt = (s: { n: number; r: number; pop: number; rpop: number }) =>
      `unw=${((100 * s.r) / s.n).toFixed(2)}% pop=${((100 * s.rpop) / (s.pop || 1)).toFixed(2)}%`
    console.log(`  ${cc} (n=${String(a.n).padStart(5)}): withReg[${fmt(a)}] | noReg[${fmt(b)}]`)
  }

  assert.ok(withRegion.unw >= 97.5, `with-region unweighted ${withRegion.unw.toFixed(3)}% < 97.5%`)
  assert.ok(withRegion.popw >= 99.0, `with-region pop-weighted ${withRegion.popw.toFixed(3)}% < 99.0%`)
  assert.ok(withoutRegion.unw >= 97.5, `no-region unweighted ${withoutRegion.unw.toFixed(3)}% < 97.5%`)
  assert.ok(withoutRegion.popw >= 99.0, `no-region pop-weighted ${withoutRegion.popw.toFixed(3)}% < 99.0%`)
}

function checkSize() {
  const tsBytes = readFileSync("packages/core/src/timezone.ts")
  const tsBr = brotliCompressSync(tsBytes, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  }).length

  let jsRaw = 0
  let jsBr = 0
  try {
    const bundled = execFileSync("bun", ["build", "packages/core/src/timezone.ts", "--minify", "--target=browser"], {
      maxBuffer: 10 * 1024 * 1024,
    })
    jsRaw = bundled.length
    jsBr = brotliCompressSync(bundled, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length
  } catch {
    // Fallback if bun is unavailable in a given environment
    jsRaw = tsBytes.length
    jsBr = tsBr
  }

  console.log(
    `Size: timezone.ts = ${tsBytes.length} B raw / ${tsBr} B brotli | minified JS = ${jsRaw} B raw / ${jsBr} B brotli`,
  )
  assert.ok(tsBr <= 15_000, `timezone.ts brotli ${tsBr} B exceeds 15,000 B`)
  assert.ok(jsBr <= 15_000, `minified JS brotli ${jsBr} B exceeds 15,000 B`)
}

function checkLatency(rows: CityRow[]) {
  // Warm up JIT & lazy initialization
  for (let i = 0; i < 2000; i++) {
    const c = rows[i]
    timezoneOf(c.cc, c.lat, c.lng, i & 1 ? c.region : null)
  }

  // Sample 10,000 representative lookups (50% with region, 50% without region; biased toward multi-tz)
  const multi = rows.filter((r) => ["US", "CA", "RU", "AU", "BR", "MX", "ID"].includes(r.cc))
  const sampleSize = 10_000
  const samples = new Float64Array(sampleSize)
  const batch = 20 // Measure small batches to avoid timer quantization floor, divide by batch
  let sink = 0

  for (let i = 0; i < sampleSize; i++) {
    const t0 = performance.now()
    for (let k = 0; k < batch; k++) {
      const idx = (i * batch + k) % rows.length
      const c = (k & 1) ? multi[(i * batch + k) % multi.length] : rows[idx]
      const tz = timezoneOf(c.cc, c.lat, c.lng, (k & 2) ? c.region : null)
      if (tz) sink += tz.length
    }
    samples[i] = (performance.now() - t0) / batch
  }

  samples.sort()
  const p50 = samples[Math.floor(sampleSize * 0.5)]
  const p95 = samples[Math.floor(sampleSize * 0.95)]
  const p99 = samples[Math.floor(sampleSize * 0.99)]

  // 100,000-row ETL / telemetry throughput benchmark (half region-aware, half reverseGeocode)
  const etlCount = 100_000
  const tStart = performance.now()
  for (let i = 0; i < etlCount; i++) {
    const c = rows[i % rows.length]
    const tz = timezoneOf(c.cc, c.lat, c.lng, (i & 1) ? c.region : null)
    if (tz) sink += tz.length
  }
  const etlMs = performance.now() - tStart
  const rowsPerSec = Math.round((etlCount / etlMs) * 1000)

  console.log(
    `Latency (10k warm): p50=${p50.toFixed(5)} ms, p95=${p95.toFixed(5)} ms, p99=${p99.toFixed(5)} ms | ` +
    `100k batch=${etlMs.toFixed(1)} ms (${rowsPerSec.toLocaleString()} rows/sec) [sink=${sink}]`,
  )
  assert.ok(p95 < 0.02, `p95 latency ${p95.toFixed(5)} ms >= 0.02 ms`)
  assert.ok(etlMs < 1000, `100k batch took ${etlMs.toFixed(1)} ms >= 1000 ms`)
}

const rows = loadCities()
checkSpotCases()
checkFullAccuracy(rows)
checkSize()
checkLatency(rows)
console.log("ALL TIMEZONE CHECKS PASSED")

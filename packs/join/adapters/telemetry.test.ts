// node packs/join/adapters/telemetry.test.ts
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { performance } from "node:perf_hooks"
import { createGeocoder } from "../dist/index.js"
import { createReverseGeocoder } from "../dist/packages/reverse/index.js"
import {
  enrichGeoJson,
  enrichGpxTrack,
  extractExifGps,
  parseGpxTrack,
  reverseExifPhoto,
  type EnrichedGeoJsonFeature,
  type EnrichedGeoJsonFeatureCollection,
  type GeoJsonPlace,
  type GeoJsonTrackSummary,
  type ReverseSource,
} from "./telemetry.ts"

type ExifSpec = {
  littleEndian: boolean
  lat: number
  lng: number
  altitudeMeters?: number
  dateStamp?: string
  timeStamp?: [number, number, number]
  prependApp0AndXmp?: boolean
  zeroLatDenom?: boolean
  zeroAltDenom?: boolean
  corruptGpsPointer?: number
  badByteOrder?: boolean
  badMagic?: boolean
  omitGps?: boolean
}

function toDmsRationals(degAbs: number): [number, number][] {
  const d = Math.floor(degAbs)
  const minFloat = (degAbs - d) * 60
  const m = Math.floor(minFloat)
  const s = Math.round((minFloat - m) * 60 * 10000)
  return [[d, 1], [m, 1], [s, 10000]]
}

/** Build a real minimal binary JPEG with an APP1 EXIF GPS segment from scratch. */
function buildExifJpeg(spec: ExifSpec): Uint8Array<ArrayBuffer> {
  const le = spec.littleEndian
  const chunks: number[] = [0xFF, 0xD8] // SOI

  if (spec.prependApp0AndXmp) {
    // APP0 JFIF segment (16 bytes total length = 2 len + 14 payload)
    chunks.push(0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0)
    // Non-EXIF APP1 XMP segment before EXIF
    const xmp = Array.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>", (c) => c.charCodeAt(0))
    const xmpLen = xmp.length + 2
    chunks.push(0xFF, 0xE1, (xmpLen >> 8) & 0xFF, xmpLen & 0xFF, ...xmp)
  }

  // Build TIFF payload in a fixed scratch buffer and slice to exact used size.
  const tiff = new Uint8Array(1024)
  const view = new DataView(tiff.buffer)
  // Byte order + magic 42 + IFD0 offset (8)
  view.setUint16(0, spec.badByteOrder ? 0x5858 : le ? 0x4949 : 0x4D4D, false)
  view.setUint16(2, spec.badMagic ? 43 : 42, le)
  view.setUint32(4, 8, le)

  let cursor = 8
  if (spec.omitGps) {
    // IFD0 with 1 unrelated tag (Orientation = 1)
    view.setUint16(cursor, 1, le)
    view.setUint16(cursor + 2, 0x0112, le)
    view.setUint16(cursor + 4, 3, le)
    view.setUint32(cursor + 6, 1, le)
    view.setUint16(cursor + 10, 1, le)
    view.setUint32(cursor + 14, 0, le)
    cursor += 18
  } else {
    // IFD0: 2 entries (Orientation + GPSInfoIFDPointer)
    const ifd0Count = 2
    const gpsIfdOffset = cursor + 2 + ifd0Count * 12 + 4
    view.setUint16(cursor, ifd0Count, le)
    // Entry 0: Orientation (0x0112)
    view.setUint16(cursor + 2, 0x0112, le)
    view.setUint16(cursor + 4, 3, le)
    view.setUint32(cursor + 6, 1, le)
    view.setUint16(cursor + 10, 1, le)
    // Entry 1: GPSInfoIFDPointer (0x8825)
    view.setUint16(cursor + 14, 0x8825, le)
    view.setUint16(cursor + 16, 4, le)
    view.setUint32(cursor + 18, 1, le)
    view.setUint32(cursor + 22, spec.corruptGpsPointer ?? gpsIfdOffset, le)
    view.setUint32(cursor + 26, 0, le)

    // GPS IFD entries
    type GpsTag = { tag: number; type: number; count: number; data: Uint8Array }
    const tags: GpsTag[] = []

    const ascii = (s: string) => Uint8Array.from([...s, "\0"], (c) => c.charCodeAt(0))
    const rationals = (pairs: [number, number][]) => {
      const buf = new Uint8Array(pairs.length * 8)
      const dv = new DataView(buf.buffer)
      pairs.forEach(([num, den], idx) => {
        dv.setUint32(idx * 8, num, le)
        dv.setUint32(idx * 8 + 4, den, le)
      })
      return buf
    }

    const latDms = toDmsRationals(Math.abs(spec.lat))
    if (spec.zeroLatDenom) latDms[1] = [10, 0]
    const lngDms = toDmsRationals(Math.abs(spec.lng))

    tags.push({ tag: 0x0001, type: 2, count: 2, data: ascii(spec.lat < 0 ? "S" : "N") })
    tags.push({ tag: 0x0002, type: 5, count: 3, data: rationals(latDms) })
    tags.push({ tag: 0x0003, type: 2, count: 2, data: ascii(spec.lng < 0 ? "W" : "E") })
    tags.push({ tag: 0x0004, type: 5, count: 3, data: rationals(lngDms) })

    if (spec.altitudeMeters !== undefined) {
      tags.push({ tag: 0x0005, type: 1, count: 1, data: new Uint8Array([spec.altitudeMeters < 0 ? 1 : 0]) })
      const altNum = Math.round(Math.abs(spec.altitudeMeters) * 100)
      tags.push({ tag: 0x0006, type: 5, count: 1, data: rationals([[altNum, spec.zeroAltDenom ? 0 : 100]]) })
    }
    if (spec.timeStamp) {
      const [h, m, s] = spec.timeStamp
      const secNum = Math.round(s * 1000)
      tags.push({ tag: 0x0007, type: 5, count: 3, data: rationals([[h, 1], [m, 1], [secNum, 1000]]) })
    }
    if (spec.dateStamp) {
      const raw = ascii(spec.dateStamp)
      tags.push({ tag: 0x001D, type: 2, count: raw.length, data: raw })
    }

    view.setUint16(gpsIfdOffset, tags.length, le)
    let dataCursor = gpsIfdOffset + 2 + tags.length * 12 + 4
    tags.forEach((t, idx) => {
      const entry = gpsIfdOffset + 2 + idx * 12
      view.setUint16(entry, t.tag, le)
      view.setUint16(entry + 2, t.type, le)
      view.setUint32(entry + 4, t.count, le)
      if (t.data.byteLength <= 4) {
        tiff.set(t.data, entry + 8)
      } else {
        view.setUint32(entry + 8, dataCursor, le)
        tiff.set(t.data, dataCursor)
        dataCursor += t.data.byteLength
      }
    })
    view.setUint32(gpsIfdOffset + 2 + tags.length * 12, 0, le)
    cursor = dataCursor
  }

  const exifHeader = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] // "Exif\0\0"
  const app1Len = 2 + exifHeader.length + cursor
  chunks.push(0xFF, 0xE1, (app1Len >> 8) & 0xFF, app1Len & 0xFF, ...exifHeader)
  for (let i = 0; i < cursor; i++) chunks.push(tiff[i])
  // Minimal SOS + EOI trailer
  chunks.push(0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00, 0xFF, 0xD9)
  return new Uint8Array(chunks)
}

let passed = 0
function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve(fn()).then(() => {
    passed++
    console.log(`  ok  ${name}`)
  })
}

const sdk = createGeocoder()
const reverseOnly = createReverseGeocoder()
await sdk.preload({ reverse: true })
await reverseOnly.preload()

console.log("1. Binary EXIF GPS extraction & offline photo reverse geocoding")

await test("Little-endian (II) N/E: Tokyo Tower + altitude + UTC timestamp", async () => {
  const jpeg = buildExifJpeg({
    littleEndian: true,
    lat: 35.6586,
    lng: 139.7454,
    altitudeMeters: 333,
    dateStamp: "2025:06:15",
    timeStamp: [8, 45, 12],
    prependApp0AndXmp: true,
  })
  const gps = extractExifGps(jpeg)
  assert.ok(gps)
  assert.ok(Math.abs(gps.lat - 35.6586) < 1e-4)
  assert.ok(Math.abs(gps.lng - 139.7454) < 1e-4)
  assert.equal(gps.altitudeMeters, 333)
  assert.equal(gps.timestamp, "2025-06-15T08:45:12Z")

  // Also test ArrayBuffer input and non-zero byteOffset Uint8Array view
  assert.deepEqual(extractExifGps(jpeg.buffer.slice(0)), gps)
  const padded = new Uint8Array(jpeg.byteLength + 23)
  padded.set(jpeg, 17)
  const sliced = new Uint8Array(padded.buffer, 17, jpeg.byteLength)
  assert.deepEqual(extractExifGps(sliced), gps)

  // Extra 0xFF marker fill bytes before APP1 must still parse cleanly
  const withFill = new Uint8Array(jpeg.byteLength + 2)
  withFill[0] = 0xFF
  withFill[1] = 0xD8
  withFill[2] = 0xFF
  withFill[3] = 0xFF
  withFill.set(jpeg.subarray(2), 4)
  assert.deepEqual(extractExifGps(withFill), gps)

  const photo = await reverseExifPhoto(sdk, jpeg)
  assert.ok(photo)
  assert.ok(photo.place)
  assert.equal(photo.place.country, "JP")
  assert.equal(photo.place.timezone, "Asia/Tokyo")
  assert.match(photo.place.formatted, /Tokyo/)
  assert.equal(photo.altitudeMeters, 333)
  assert.equal(photo.timestamp, "2025-06-15T08:45:12Z")

  // Options forwarding (e.g. localized country name)
  const photoFr = await reverseExifPhoto(sdk, jpeg, { language: "fr" })
  assert.ok(photoFr)
  assert.ok(photoFr.place)
  assert.match(photoFr.place.formatted, /Japon/)
})

await test("Big-endian (MM) N/W: San Francisco Golden Gate + sub-second timestamp", async () => {
  const jpeg = buildExifJpeg({
    littleEndian: false,
    lat: 37.8199,
    lng: -122.4783,
    altitudeMeters: 67.5,
    dateStamp: "2025:07:04",
    timeStamp: [19, 2, 30.5],
  })
  const photo = await reverseExifPhoto(reverseOnly, jpeg)
  assert.ok(photo)
  assert.ok(photo.place)
  assert.ok(Math.abs(photo.lat - 37.8199) < 1e-4)
  assert.ok(Math.abs(photo.lng - -122.4783) < 1e-4)
  assert.equal(photo.altitudeMeters, 67.5)
  assert.equal(photo.timestamp, "2025-07-04T19:02:30.500Z")
  assert.equal(photo.place.name, "San Francisco")
  assert.equal(photo.place.country, "US")
  assert.equal(photo.place.timezone, "America/Los_Angeles")
})

await test("Little-endian (II) S/E: Sydney Opera House + below-sea-level altitude", async () => {
  const jpeg = buildExifJpeg({
    littleEndian: true,
    lat: -33.8568,
    lng: 151.2153,
    altitudeMeters: -4.25,
    dateStamp: "2025:12:31",
  })
  const photo = await reverseExifPhoto(sdk, jpeg)
  assert.ok(photo)
  assert.ok(photo.place)
  assert.ok(Math.abs(photo.lat - -33.8568) < 1e-4)
  assert.ok(Math.abs(photo.lng - 151.2153) < 1e-4)
  assert.equal(photo.altitudeMeters, -4.25)
  assert.equal(photo.timestamp, "2025-12-31")
  assert.equal(photo.place.name, "Sydney")
  assert.equal(photo.place.country, "AU")
  assert.equal(photo.place.timezone, "Australia/Sydney")
})

await test("Big-endian (MM) S/W: Rio de Janeiro", async () => {
  const jpeg = buildExifJpeg({
    littleEndian: false,
    lat: -22.9519,
    lng: -43.2105,
  })
  const photo = await reverseExifPhoto(sdk, jpeg)
  assert.ok(photo)
  assert.ok(photo.place)
  assert.ok(Math.abs(photo.lat - -22.9519) < 1e-4)
  assert.ok(Math.abs(photo.lng - -43.2105) < 1e-4)
  assert.equal(photo.altitudeMeters, undefined)
  assert.equal(photo.timestamp, undefined)
  assert.equal(photo.place.name, "Rio de Janeiro")
  assert.equal(photo.place.country, "BR")
  assert.equal(photo.place.timezone, "America/Sao_Paulo")
})

await test("Corrupt, truncated, non-JPEG, zero-denominator & no-EXIF buffers return null safely", async () => {
  const validJpeg = buildExifJpeg({ littleEndian: true, lat: 48.8584, lng: 2.2945 })
  const badInputs: Uint8Array[] = [
    new Uint8Array(0),
    new Uint8Array([0xFF, 0xD8]),
    new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), // PNG
    new Uint8Array([0xFF, 0xD8, 0xFF, 0xD9]), // JPEG without APP1
    new Uint8Array([0xFF, 0xD8, 0x00, 0x00, 0xFF, 0xD9]), // malformed marker
    validJpeg.slice(0, 12), // truncated mid-APP1 header
    validJpeg.slice(0, 32), // truncated mid-IFD0
    validJpeg.slice(0, 64), // truncated mid-GPS IFD
    buildExifJpeg({ littleEndian: true, lat: 35.6, lng: 139.7, omitGps: true }),
    buildExifJpeg({ littleEndian: true, lat: 35.6, lng: 139.7, badByteOrder: true }),
    buildExifJpeg({ littleEndian: false, lat: 35.6, lng: 139.7, badMagic: true }),
    buildExifJpeg({ littleEndian: true, lat: 35.6, lng: 139.7, zeroLatDenom: true }),
    buildExifJpeg({ littleEndian: false, lat: 35.6, lng: 139.7, corruptGpsPointer: 0x00FFFFFF }),
    buildExifJpeg({ littleEndian: true, lat: 95.0, lng: 10.0 }), // impossible latitude
  ]

  for (const buf of badInputs) {
    assert.equal(extractExifGps(buf), null)
  }
  assert.equal(await reverseExifPhoto(sdk, buildExifJpeg({ littleEndian: true, lat: 35.6, lng: 139.7, omitGps: true })), null)

  // Zero denominator in optional altitude keeps valid lat/lng and omits altitudeMeters
  const zeroAlt = extractExifGps(buildExifJpeg({ littleEndian: true, lat: 35.6586, lng: 139.7454, altitudeMeters: 100, zeroAltDenom: true }))
  assert.ok(zeroAlt)
  assert.equal("altitudeMeters" in zeroAlt, false)

  // Photo taken over mid-Pacific returns GPS coords with place: null
  const ocean = await reverseExifPhoto(sdk, buildExifJpeg({ littleEndian: false, lat: 0, lng: -160 }))
  assert.ok(ocean)
  assert.equal(ocean.place, null)
})

console.log("2. GPX Track parser, Eurostar enrichment & 10,000-point throughput benchmark")

await test("parseGpxTrack handles trkpt/wpt/rtept, attribute order, quotes, entities, and skips invalid coords", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1">
    <!-- <trkpt lat="1.0" lon="2.0" /> ignored comment -->
    <wpt lon='139.7454' lat='35.6586'>
      <ele> 333.5 </ele>
      <time>2025-06-15T08:00:00Z</time>
      <name><![CDATA[Tokyo & Tower]]></name>
    </wpt>
    <rtept lat="48.8584" lon="2.2945"><name>Tour &amp; Eiffel</name></rtept>
    <trk>
      <trkseg>
        <gpx:trkpt
          lon="-0.1263"
          lat="51.5319" />
        <trkpt lat="0" lon="0" />
        <trkpt lat="91.5" lon="2.0" />
        <trkpt lat="not-a-number" lon="2.0" />
        <trkpt lat="" lon="2.0" />
        <trkpt lon="2.0" />
      </trkseg>
    </trk>
  </gpx>`

  const pts = parseGpxTrack(xml)
  assert.deepEqual(pts, [
    { lat: 35.6586, lng: 139.7454, ele: 333.5, time: "2025-06-15T08:00:00Z", name: "Tokyo & Tower" },
    { lat: 48.8584, lng: 2.2945, name: "Tour & Eiffel" },
    { lat: 51.5319, lng: -0.1263 },
    { lat: 0, lng: 0 },
  ])
})

await test("parseGpxTrack ignores point tags inside CDATA/comments while preserving waypoint CDATA names", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1">
    <metadata>
      <desc><![CDATA[Example: <trkpt lat="10" lon="20"/><wpt lat="11" lon="21"><name>Fake</name></wpt><rtept lat="12" lon="22"/>]]></desc>
    </metadata>
    <!-- <wpt lat="30" lon="40" /> -->
    <wpt lat="35.6586" lon="139.7454">
      <name><![CDATA[Tokyo & Tower </wpt> <trkpt lat="1" lon="2"/>]]></name>
    </wpt>
    <trk><trkseg>
      <trkpt lat="48.8584" lon="2.2945"><name><![CDATA[Paris]]></name></trkpt>
    </trkseg></trk>
  </gpx>`

  const pts = parseGpxTrack(xml)
  assert.deepEqual(pts, [
    { lat: 35.6586, lng: 139.7454, name: 'Tokyo & Tower </wpt> <trkpt lat="1" lon="2"/>' },
    { lat: 48.8584, lng: 2.2945, name: "Paris" },
  ])
})

await test("Multi-city Eurostar GPX track (London -> Paris -> Brussels) enriches in one batch", async () => {
  const eurostarGpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1">
    <trk><name>Eurostar</name><trkseg>
      <trkpt lat="51.5319" lon="-0.1263"><ele>18</ele><time>2025-05-01T08:00:00Z</time><name>St Pancras</name></trkpt>
      <trkpt lat="51.5074" lon="-0.1278"><ele>15</ele><time>2025-05-01T08:05:00Z</time></trkpt>
      <trkpt lat="48.8809" lon="2.3553"><ele>45</ele><time>2025-05-01T10:15:00Z</time><name>Gare du Nord</name></trkpt>
      <trkpt lat="48.8584" lon="2.2945"><ele>35</ele><time>2025-05-01T10:30:00Z</time></trkpt>
      <trkpt lat="48.8606" lon="2.3376"><ele>36</ele><time>2025-05-01T10:45:00Z</time></trkpt>
      <trkpt lat="50.8357" lon="4.3365"><ele>28</ele><time>2025-05-01T12:10:00Z</time><name>Bruxelles-Midi</name></trkpt>
      <trkpt lat="50.8503" lon="4.3517"><ele>30</ele><time>2025-05-01T12:20:00Z</time></trkpt>
    </trkseg></trk>
  </gpx>`

  let batchCalls = 0
  const spy: ReverseSource = {
    reverseGeocode: (...args) => sdk.reverseGeocode(...args),
    reverseGeocodeBatch: (pts, opts) => {
      batchCalls++
      return sdk.reverseGeocodeBatch(pts, opts)
    },
  }

  const enriched = await enrichGpxTrack(spy, eurostarGpx)
  assert.equal(batchCalls, 1)
  assert.equal(enriched.summary.pointCount, 7)
  assert.equal(enriched.summary.matchedCount, 7)
  assert.deepEqual(enriched.summary.countries, ["GB", "FR", "BE"])
  assert.deepEqual(enriched.summary.timezones, ["Europe/London", "Europe/Paris", "Europe/Brussels"])
  assert.equal(enriched.points[0].name, "St Pancras")
  assert.equal(enriched.points[0].ele, 18)
  assert.equal(enriched.points[0].place?.country, "GB")
  assert.equal(enriched.points[2].place?.name, "Paris")
  assert.equal(enriched.points[5].place?.country, "BE")
  assert.equal(enriched.summary.places[0].name, "Paris")
  assert.equal(enriched.summary.places[0].count, 3)
  assert.ok(enriched.summary.stops.length >= 3)
  assert.equal(enriched.summary.stops[0].country, "GB")
  assert.equal(enriched.summary.stops[0].startTime, "2025-05-01T08:00:00Z")
  assert.equal(enriched.summary.stops[enriched.summary.stops.length - 1].country, "BE")
  assert.equal(enriched.summary.stops[enriched.summary.stops.length - 1].endTime, "2025-05-01T12:20:00Z")
})

await test("Empty GPX and round-trip GPX with ocean gap preserve stop contiguity", async () => {
  const empty = await enrichGpxTrack(sdk, "<gpx version='1.1'></gpx>")
  assert.deepEqual(empty, {
    points: [],
    summary: { pointCount: 0, matchedCount: 0, countries: [], timezones: [], places: [], stops: [] },
  })

  const roundTrip = `<gpx version="1.1"><trk><trkseg>
    <trkpt lat="51.5074" lon="-0.1278"><ele>-2.5</ele><time>2025-05-01T08:00:00Z</time></trkpt>
    <trkpt lat="0" lon="-160"><time>2025-05-01T09:00:00Z</time></trkpt>
    <trkpt lat="48.8584" lon="2.2945"><time>2025-05-01T10:00:00Z</time></trkpt>
    <trkpt lat="51.5074" lon="-0.1278"><time>2025-05-01T12:00:00Z</time></trkpt>
  </trkseg></trk></gpx>`
  const rt = await enrichGpxTrack(sdk, roundTrip)
  assert.equal(rt.summary.pointCount, 4)
  assert.equal(rt.summary.matchedCount, 3)
  assert.equal(rt.points[0].ele, -2.5)
  assert.equal(rt.points[1].place, null)
  assert.deepEqual(rt.summary.countries, ["GB", "FR"])
  assert.deepEqual(rt.summary.timezones, ["Europe/London", "Europe/Paris"])
  assert.equal(rt.summary.places.length, 2)
  assert.equal(rt.summary.places[0].count, 2) // London visited twice, aggregated once in places
  assert.equal(rt.summary.stops.length, 3) // London -> Paris -> London chronological stops
  for (const stop of rt.summary.stops) {
    assert.equal(stop.pointCount, stop.endIndex - stop.startIndex + 1)
  }
})

let bench10kMs = 0
await test("10,000-point synthetic GPX parse + offline reverse-enrichment benchmark (< 150 ms)", async () => {
  const waypoints = [
    { lat: 51.5074, lng: -0.1278 }, // London (GB, Europe/London)
    { lat: 48.8584, lng: 2.2945 },  // Paris (FR, Europe/Paris)
    { lat: 50.8503, lng: 4.3517 },  // Brussels (BE, Europe/Brussels)
  ]
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1"><trk><trkseg>']
  const total = 10_000
  for (let i = 0; i < total; i++) {
    const leg = i < 3334 ? 0 : i < 6667 ? 1 : 2
    const base = waypoints[leg]
    const jitter = ((i % 20) - 10) * 0.0005
    const lat = (base.lat + jitter).toFixed(5)
    const lon = (base.lng + jitter).toFixed(5)
    lines.push(`<trkpt lat="${lat}" lon="${lon}"><ele>${20 + (i % 30)}</ele><time>2025-05-01T10:00:00Z</time></trkpt>`)
  }
  lines.push("</trkseg></trk></gpx>")
  const bigGpx = lines.join("\n")

  const t0 = performance.now()
  const result = await enrichGpxTrack(sdk, bigGpx)
  bench10kMs = performance.now() - t0

  assert.equal(result.summary.pointCount, total)
  assert.equal(result.summary.matchedCount, total)
  assert.deepEqual(result.summary.countries, ["GB", "FR", "BE"])
  assert.deepEqual(result.summary.timezones, ["Europe/London", "Europe/Paris", "Europe/Brussels"])
  assert.equal(result.points.length, total)
  assert.ok(bench10kMs < 150, `Expected 10,000-point GPX enrichment < 150 ms, got ${bench10kMs.toFixed(2)} ms`)
  console.log(`      10,000-point GPX parse + reverse-enrich: ${bench10kMs.toFixed(2)} ms`)
})

console.log("3. GeoJSON FeatureCollection & Feature enrichment")

await test("enrichGeoJson handles Point, LineString, MultiPoint with [lng, lat] order and immutability", async () => {
  const input = {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        id: "tokyo-pt",
        geometry: { type: "Point" as const, coordinates: [139.7454, 35.6586] },
        properties: { label: "Tokyo Tower" },
      },
      {
        type: "Feature" as const,
        id: "sf-pt",
        geometry: { type: "Point" as const, coordinates: [-122.4783, 37.8199, 67] },
        properties: { label: "Golden Gate" },
      },
      {
        type: "Feature" as const,
        id: "eurostar-line",
        geometry: {
          type: "LineString" as const,
          coordinates: [
            [-0.1263, 51.5319], // London
            [2.3553, 48.8809],  // Paris
            [4.3365, 50.8357],  // Brussels
          ],
        },
        properties: { route: "Eurostar" },
      },
      {
        type: "Feature" as const,
        id: "multipoint",
        geometry: {
          type: "MultiPoint" as const,
          coordinates: [
            [151.2153, -33.8568], // Sydney
            [-43.2105, -22.9519], // Rio
          ],
        },
        properties: null,
      },
      {
        type: "Feature" as const,
        id: "bad-point",
        geometry: { type: "Point" as const, coordinates: [999, 999] },
        properties: { kind: "corrupt" },
      },
      {
        type: "Feature" as const,
        id: "polygon-pass",
        geometry: { type: "Polygon" as const, coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
        properties: { keep: true },
      },
    ],
  }
  const snapshot = structuredClone(input)

  let batchCalls = 0
  const spy: ReverseSource = {
    reverseGeocode: (...args) => sdk.reverseGeocode(...args),
    reverseGeocodeBatch: (pts, opts) => {
      batchCalls++
      return sdk.reverseGeocodeBatch(pts, opts)
    },
  }

  const out = (await enrichGeoJson(spy, input)) as EnrichedGeoJsonFeatureCollection
  assert.equal(batchCalls, 1)
  // Input must remain completely untouched
  assert.deepEqual(input, snapshot)
  assert.notEqual(out, input)
  assert.notEqual(out.features, input.features)
  assert.notEqual(out.features[0].properties, input.features[0].properties)

  const tokyo = out.features[0].properties.geocodelm as GeoJsonPlace
  assert.equal(out.features[0].properties.label, "Tokyo Tower")
  assert.equal(tokyo.country, "JP")
  assert.equal(tokyo.timezone, "Asia/Tokyo")
  assert.match(tokyo.formatted, /Tokyo/)
  assert.ok(typeof tokyo.match === "string")

  const sf = out.features[1].properties.geocodelm as GeoJsonPlace
  assert.equal(sf.name, "San Francisco")
  assert.equal(sf.country, "US")
  assert.equal(sf.timezone, "America/Los_Angeles")

  const line = out.features[2].properties.geocodelm as GeoJsonTrackSummary
  assert.equal(out.features[2].properties.route, "Eurostar")
  assert.equal(line.startPlace?.country, "GB")
  assert.equal(line.startPlace?.timezone, "Europe/London")
  assert.equal(line.endPlace?.country, "BE")
  assert.equal(line.endPlace?.timezone, "Europe/Brussels")
  assert.deepEqual(line.countries, ["GB", "FR", "BE"])
  assert.deepEqual(line.timezones, ["Europe/London", "Europe/Paris", "Europe/Brussels"])
  assert.equal(line.pointCount, 3)
  assert.equal(line.matchedCount, 3)

  const mp = out.features[3].properties.geocodelm as GeoJsonTrackSummary
  assert.equal(mp.startPlace?.name, "Sydney")
  assert.equal(mp.endPlace?.name, "Rio de Janeiro")
  assert.deepEqual(mp.countries, ["AU", "BR"])
  assert.deepEqual(mp.timezones, ["Australia/Sydney", "America/Sao_Paulo"])

  assert.equal(out.features[4].properties.geocodelm, null)
  assert.equal("geocodelm" in out.features[5].properties, false)
  assert.equal(out.features[5].properties.keep, true)

  // Single Feature input & options forwarding
  const single = (await enrichGeoJson(sdk, input.features[1], { language: "es" })) as EnrichedGeoJsonFeature
  assert.equal(single.type, "Feature")
  assert.equal((single.properties.geocodelm as GeoJsonPlace).name, "San Francisco")
  assert.match((single.properties.geocodelm as GeoJsonPlace).formatted, /Estados Unidos/)

  // Empty FeatureCollection
  const emptyFc = (await enrichGeoJson(sdk, { type: "FeatureCollection", features: [] })) as EnrichedGeoJsonFeatureCollection
  assert.deepEqual(emptyFc, { type: "FeatureCollection", features: [] })
})

await test("package-extras.ts declaration extraction compatibility", () => {
  const source = readFileSync(new URL("./telemetry.ts", import.meta.url), "utf8")
  const header = source.slice(0, source.indexOf("export function "))
  assert.ok(header.includes("export type ReverseSource"))
  assert.ok(header.includes("export type ExifGps"))
  assert.ok(header.includes("export type EnrichedGeoJson"))
  const signatures = source.match(/^export function .+$/gm) ?? []
  assert.equal(signatures.length, 5)
  assert.ok(signatures.every((line: string) => line.endsWith(" {")))
  assert.equal(source.match(/^export async function /gm), null)
})

console.log(`\nAll ${passed} telemetry tests passed (10k GPX: ${bench10kMs.toFixed(2)} ms)`)

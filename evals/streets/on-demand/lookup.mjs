import { open } from "./index.mjs"

const args = process.argv.slice(2)
const offline = args[0] === "--offline"
if (offline) args.shift()
const reverseOnly = args.length === 2
const [lat, lng] = args.map(Number)
if (reverseOnly ? !(Math.abs(lat) <= 90 && Math.abs(lng) <= 180) : args.length !== 1 || !args[0].trim()) {
  throw Error('Usage: node evals/streets/on-demand/lookup.mjs [--offline] "address" | lat lng')
}

const db = await open({ offline, reverseOnly })
try {
  const startup = db.stats?.()
  const [result] = reverseOnly ? await db.reverseGeocode(lat, lng) : await db.geocode(args[0])
  console.log(JSON.stringify(result ?? null, null, 2))
  if (startup) {
    const { bytes, gets } = db.stats()
    console.error({ startup, lookup: { bytes: bytes - startup.bytes, gets: gets - startup.gets } })
  }
} finally {
  db.close()
}

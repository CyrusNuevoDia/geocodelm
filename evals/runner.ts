// Runs one contender in a sandbox that can only read its own dist/. Queries come in on stdin, without answers.
import { text } from "node:stream/consumers"

const queries: { kind: string; query: string }[] = JSON.parse(await text(process.stdin))
const began = performance.now()
const { open } = await import(process.argv[2])
const geocoder = await open()
const startup = performance.now() - began

const results = queries.map(({ kind, query }) => {
  const reverse = kind === "reverse"
  if (!(reverse ? geocoder.reverse : geocoder.forward)) return { skipped: true }
  const at = performance.now()
  const hit = reverse ? geocoder.reverse(...query.split(",").map(Number)) : geocoder.forward(query)
  return { hit, ms: performance.now() - at }
})
process.stdout.write(JSON.stringify({ startup, results }))

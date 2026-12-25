// Runs a package in a sandbox that can only read its own files. Questions come in on stdin, without answers.
import { text } from "node:stream/consumers"

const { points, texts }: { points: [number, number][]; texts: string[] } = JSON.parse(await text(process.stdin))
const { open } = await import(process.argv[2])
const geocoder = await open()
const zoneAt = geocoder.timezone ? (lat: number, lng: number) => geocoder.timezone(lat, lng) : geocoder.reverse && ((lat: number, lng: number) => geocoder.reverse(lat, lng)?.timezone)

const began = performance.now()
const zones = zoneAt && points.map(([lat, lng]) => zoneAt(lat, lng) ?? null)
const ms = (performance.now() - began) / points.length
const found = geocoder.forward && texts.map((query) => geocoder.forward(query)).map((hit) => hit && { zone: hit.timezone ?? null, lat: hit.lat, lng: hit.lng })
process.stdout.write(JSON.stringify({ zones, found, ms }))

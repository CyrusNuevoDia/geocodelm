// node models/router/build/hints.ts <router.bin> : a look at what the hints do, by hand.
import { readFileSync } from "node:fs"
import { openRouter, type Given } from "../src/index.ts"

const router = openRouter(new Uint8Array(readFileSync(process.argv[2])).buffer)
const asks: [string, Given?][] = [["San José"], ["San José", { near: { lat: 9.9, lng: -84.1 } }], ["San José", { near: { lat: 37.3, lng: -121.9 } }], ["San José", { country: "cr" }], ["asdfgh", { country: "CR" }], ["asdfgh"], [""], ["Springfield", { near: { lat: -27.6, lng: 152.9 } }]]
for (const [text, given] of asks) console.log(JSON.stringify(text), JSON.stringify(given ?? {}), "->", router.route(text, 3, given).map((r) => `${r.country} ${r.probability.toFixed(2)}`).join(", ") || "nothing")

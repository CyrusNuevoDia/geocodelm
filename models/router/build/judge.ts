// RANK=1 ROUTER=<router.bin> node evals/countries/judge/score.ts models/router/build/judge.ts
// Lets the outside judge score the router: "abroad" is then how often the right country isn't the one at this rank. Everything else it prints is meaningless.
import { readFileSync } from "node:fs"
import { openRouter } from "../src/index.ts"

const router = openRouter(new Uint8Array(readFileSync(process.env.ROUTER!)).buffer)
const rank = Number(process.env.RANK ?? 1)
export const geocode = (text: string) => ({ lat: 0, lng: 0, country: router.route(text, 3)[rank - 1]?.country ?? "none" })

import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

export const data = resolve(import.meta.dirname, "../../../data")
export const KINDS = ["even", "by population", "border", "border, clocks differ", "traps", "traps by name", "sea"]

/** zones: every accepted answer. text: what to ask forward(). why: the published rule, on hand-written rows. */
export type Row = { kind: string; name: string; country: string; lat: number; lng: number; zones: string[]; text?: string; why?: string }

const digest = (key: string) => createHash("sha256").update(`zones ${key}`).digest()
/** A tenth of GeoNames settlements, by id. The samples come from these only, so a builder may use the time zone of any other. */
export const isReserved = (id: number) => digest(`reserved:${id}`)[0] < 26
export const order = (key: string) => digest(`order:${key}`).toString("hex", 0, 8)
export const isHeld = (key: string) => digest(`held:${key}`)[0] % 2 === 1

export const loadRows = (split: "tune" | "held"): Row[] =>
  readFileSync(`${data}/zones/test/${split}.jsonl`, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))

const memo = <T>(make: (zone: string) => T) => {
  const known = new Map<string, T>()
  return (zone: string) => known.get(zone) ?? known.set(zone, make(zone)).get(zone)!
}
// Intl also takes "+04:00", which is no IANA zone.
const at = (zone: string, instant: string) => {
  if (!/^[A-Za-z]/.test(zone)) throw RangeError(`not an IANA zone: ${zone}`)
  return Temporal.Instant.from(instant).toZonedDateTimeISO(zone)
}
/** Every offset change from 1970 to 2037, so two names for the same clock give the same string. Empty for an unknown name. */
export const rules = memo((zone) => {
  try {
    let time: Temporal.ZonedDateTime | null = at(zone, "1970-01-01T00:00Z")
    let offset = time.offset
    const changes = [offset]
    while ((time = time.getTimeZoneTransition("next")) && time.year < 2038) {
      if (time.offset !== offset) changes.push(`${time.epochMilliseconds} ${(offset = time.offset)}`)
    }
    return changes.join()
  } catch {
    return ""
  }
})
/** The offsets on 1 January and 1 July 2027. */
export const clock = memo((zone) => {
  try {
    return ["2027-01-01T00:00Z", "2027-07-01T00:00Z"].map((t) => at(zone, t).offset).join()
  } catch {
    return ""
  }
})

/** Wilson's 95% range, in percent. */
export function range(right: number, of: number) {
  const z = 1.96, p = right / of
  const middle = p + z ** 2 / (2 * of), half = z * Math.sqrt((p * (1 - p)) / of + z ** 2 / (4 * of ** 2))
  return [middle - half, middle + half].map((x) => Math.min(100, Math.max(0, (100 * x) / (1 + z ** 2 / of))))
}

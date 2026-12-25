// node extras/text/build/check.ts   What the brief asks for by name, and awkward input. None of it is from the test. Exits 1 if something is off.
import { open } from "../open.ts"

const geocoder = await open()
let wrong = 0
const say = (a: any) => (a ? `${a.name}, ${a.region}, ${a.country}` : "nothing")
function check(what: string, found: unknown, wanted: unknown) {
  const ok = JSON.stringify(found) === JSON.stringify(wanted)
  if (!ok) wrong++
  console.log(`${ok ? "ok   " : "WRONG"} ${what}: ${JSON.stringify(found)}${ok ? "" : ` instead of ${JSON.stringify(wanted)}`}`)
}
const found = (text: string, options = {}) => geocoder.places(text, options).map((p: any) => `${text.slice(p.start, p.end)}=${p.country}`)
const MISSOURI = { lat: 38.63, lng: -92.57 }
check("one place", found("We moved to Paris, Texas last year."), ["Paris, Texas=US"])
check("two places", found("I need a flight from Oslo to Lima."), ["Oslo=NO", "Lima=PE"])
check("Columbia near Missouri", geocoder.candidates("Columbia", { near: MISSOURI })[0]?.region, "Missouri")
check("Paris near Missouri", geocoder.candidates("Paris", { near: MISSOURI })[0]?.country, "FR")
check("Paris from beside the one in Texas", geocoder.candidates("Paris", { near: { lat: 33.7, lng: -95.5 } })[0]?.region, "Texas")
check("Paris from Dallas", geocoder.candidates("Paris", { near: { lat: 32.78, lng: -96.8 } })[0]?.country, "FR")
check("London in Canada", geocoder.candidates("London", { country: "CA" })[0]?.country, "CA")
check("limit", geocoder.candidates("Springfield", { limit: 3 }).length, 3)
// The package always guesses, and says so by its confidence.
check("no such name", (geocoder.candidates("qzxqzx")[0]?.confidence ?? 0) < 0.01, true)
for (const text of ["", " ", "\n\n", "12345 67890", "🙂🙂", "...", "\ud800", "a".repeat(5000), "Paris ".repeat(3000)]) {
  const started = performance.now()
  const places = geocoder.places(text)
  check(`${JSON.stringify(text.slice(0, 12))} of ${text.length} (${Math.round(performance.now() - started)} ms)`, places.every((p: any) => p.text === text.slice(p.start, p.end)), true)
}
check("indices after emoji", geocoder.places("🙂 Meet me in Madrid tomorrow").map((p: any) => p.start), [14])
for (const text of ["Mark and Rose will sing on Sunday.", "Please read the report before the meeting.", "Hello world, this is a test.", "The nurse gave Lincoln his medicine."]) check(`no place in "${text}"`, found(text), [])
// Shown and not judged: languages and habits the test leaves out.
for (const text of ["i live in berlin", "Jag bor i Göteborg", "Mieszkam pod Krakowem", "Asun Tampereella", "서울에서 부산까지 기차로 갑니다", "Я живу у Львові", "दिल्ली से मुंबई", "ฉันอยู่ที่กรุงเทพ", "Tôi sống ở Đà Nẵng", "Ζω στην Αθήνα", "Saya tinggal di Bandung", "גר בתל אביב", "From Texas to Peru", "The Hague and New York City", "Washington said so", "anyone near portland want coffee", "Lakom Budapesten", "Exports from Germany and Japan fell in May.", "Bavaria", "Jordan and Georgia are both seven.", "Chad and Paris went to Chad.", "日本から台湾へ", "Je pars en Italie, puis en Bavière", "OK, see you IN there OR not", "The Texas Rangers beat the China Daily"]) console.log(`      ${text} -> ${geocoder.places(text).map((p: any) => `${p.text}=${say(p)}`).join("; ") || "nothing"}`)
if (wrong) process.exit(1)

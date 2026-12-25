// The same calls for every engine. Runs in Node, workerd and Chromium, so it has no imports.
const TEXTS = ["San Fransisco CA", "New York", "Bavaria", "Deutschland", "Québec", "Georgia", "Tokio", "東京都渋谷区", "Калифорния", "القاهرة", "90210", "SW1A 1AA", "28 rue d'Aubervilliers 75018", "48.8566, 2.3522", "51°30'N 0°7'W", "0.0000, -30.0000", "N/A", "", "+1 415 555 0100", "\ud800 Paris", "München, Germany"]
export async function calls(g) {
  const answers = []
  const ask = async (name, ...given) => answers.push([name, ...given, await g[name](...given)])
  // The first ones at once, as a page would when it loads.
  if (g.geocode) {
    await Promise.all(TEXTS.slice(0, 5).map((text) => ask("geocode", text)))
    answers.sort((a, b) => (a[1] < b[1] ? -1 : 1))
    for (const text of TEXTS) await ask("geocode", text)
    await ask("geocode", "Georgia", { country: "us" })
    await ask("geocode", "London", { country: "CA" })
    await ask("candidates", "Springfield", { near: { lat: 42.1, lng: -72.6 }, limit: 3 })
    await ask("candidates", "Georgia")
    await ask("places", "We flew from Oslo to Lima, then drove around Bavaria. 昨日、大阪に着きました。")
  }
  if (g.reverseGeocode) for (const [lat, lng] of [[35.6595, 139.7005], [48.8584, 2.2945], [0, -30], [25, 5], [-90, 0], [40.7128, -74.006]]) await ask("reverseGeocode", lat, lng)
  return answers
}
export function sum(answers) {
  let hash = 7
  for (const c of JSON.stringify(answers)) hash = (Math.imul(hash, 31) + c.codePointAt(0)) | 0
  return `${answers.length} calls, checksum ${hash}`
}

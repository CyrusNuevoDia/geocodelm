// What Intl.DisplayNames knows here: how many languages have country names of their own, and how many different names that makes.
const letters = [..."abcdefghijklmnopqrstuvwxyz"]
export function survey() {
  const started = Date.now()
  const codes = letters.flatMap((a) => letters.map((b) => (a + b).toUpperCase()))
  const english = new Intl.DisplayNames("en", { type: "region", fallback: "none" })
  const known = codes.filter((c) => { const n = english.of(c); return n && n !== c })
  const languages = [...letters.flatMap((a) => letters.map((b) => a + b)), ...letters.flatMap((a) => letters.flatMap((b) => letters.map((c) => a + b + c))), "zh-Hant", "sr-Latn", "uz-Cyrl", "pa-Arab", "az-Cyrl", "bs-Cyrl", "yue-Hans"]
  const own = Intl.DisplayNames.supportedLocalesOf(languages)
  const names = new Set(), used = []
  for (const l of own) {
    const d = new Intl.DisplayNames(l, { type: "region", fallback: "none" })
    let fresh = 0
    for (const c of known) { const n = d.of(c); if (n && n !== english.of(c)) fresh++; if (n) names.add(n) }
    if (fresh > 20) used.push(l)
  }
  return { countries: known.length, supported: own.length, languages: used.length, names: names.size, letters: [...names].join("").length, used: used.join(" "), ka: new Intl.DisplayNames("ka", { type: "region" }).of("DE"), am: new Intl.DisplayNames("am", { type: "region" }).of("FR"), ms: Date.now() - started }
}

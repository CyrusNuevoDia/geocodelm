// Prints every country's name in 60 languages as the runtime knows them (CLDR), as JSON. Independent of GeoNames.
const LOCALES = "en de fr es it pt nl sv da nb fi pl cs sk hu ro bg ru uk be sr hr sl el tr ar he fa ur hi bn ta te ml kn gu mr pa th vi id ms ja ko zh zh-Hant ka hy az kk uz mn my km lo am sw et lv lt sq mk is ca eu gl cy ga af".split(" ")
const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
const names: Record<string, string[]> = {}
for (const style of ["long", "short"] as const)
  for (const locale of LOCALES) {
    const list = new Intl.DisplayNames([locale], { type: "region", style, fallback: "none" })
    for (const a of A) for (const b of A) {
      const name = list.of(a + b)
      if (name) (names[a + b] ??= []).push(name)
    }
  }
console.log(JSON.stringify(names))

import { loadAliases } from "../build/data.ts"
const c = new Map<string, number>()
for (const { text } of loadAliases()) for (const ch of text.normalize("NFC").toLowerCase()) if (!/[a-z0-9]/.test(ch)) c.set(ch, (c.get(ch) ?? 0) + 1)
const han = [...c].filter(([k]) => /\p{Script=Han}/u.test(k)), rest = [...c].filter(([k]) => !/\p{Script=Han}/u.test(k)).sort((a, b) => b[1] - a[1])
console.log("han", han.length, han.filter((x) => x[1] > 5).length, "rest", rest.length)
console.log(rest.filter(([k]) => /\p{Script=Latin}/u.test(k)).slice(0, 120).map(([k, v]) => k + v).join(" "))
console.log(rest.filter(([k]) => !/[\p{L}\p{M}\p{N}]/u.test(k)).slice(0, 60).map(([k, v]) => JSON.stringify(k) + v).join(" "))

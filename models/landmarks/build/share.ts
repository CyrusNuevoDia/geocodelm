import { readFileSync } from "node:fs"

/** How likely someone types a sight's name in this language, beside 1 for English and for the country's own. Rough shares of internet users. */
export const SHARE: Record<string, number> = { en: 1, mul: 1, zh: 0.8, es: 0.7, ar: 0.5, pt: 0.5, ja: 0.5, ru: 0.5, fr: 0.5, de: 0.5, id: 0.4, ko: 0.35, it: 0.35, hi: 0.35, tr: 0.3, fa: 0.3, pl: 0.3, vi: 0.3, nl: 0.25, uk: 0.25, th: 0.25, bn: 0.25, he: 0.15 }
export const OTHER = 0.1, ALIAS = 0.3
/** The languages of each country. */
export const spoken = new Map(readFileSync("datasets/geonames/countryInfo.txt", "utf8").split("\n").filter((l) => l && l[0] !== "#").map((l) => l.split("\t")).map((c) => [c[0], new Set(c[15].split(",").map((x) => x.split("-")[0]))]))

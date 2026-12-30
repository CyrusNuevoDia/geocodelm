// node models/countries/rules/asia/try/edge.ts: postcodes known by heart, odd input, and how long the first and the worst search take.
import { distanceKm } from "../../../../../evals/places.ts"
import { geocode } from "../judge.ts"
const CODES = `CN 100000 39.9 116.4, CN 200000 31.23 121.47, CN 518000 22.54 114.06, CN 310000 30.27 120.16, CN 610000 30.66 104.07, CN 710000 34.26 108.94, CN 215000 31.3 120.6, CN 361000 24.48 118.09, CN 266000 36.07 120.38, CN 116000 38.91 121.6, CN 214400 31.9 120.27, CN 322000 29.31 120.07, CN 650000 25.04 102.7, CN 830000 43.8 87.6, CN 850000 29.65 91.1, CN 570000 20.03 110.33, CN 430000 30.58 114.3, CN 510000 23.13 113.26, CN 250000 36.65 117, CN 350000 26.08 119.3, CN 541000 25.27 110.29, CN 672100 25.6 100.25, CN 674100 26.87 100.23, CN 730000 36.06 103.83, CN 150000 45.8 126.53
JP 100-0001 35.68 139.75, JP 530-0001 34.7 135.49, JP 600-8216 34.99 135.76, JP 060-0001 43.06 141.35, JP 810-0001 33.59 130.4, JP 900-0015 26.21 127.68, JP 〒980-0021 38.26 140.87, JP 7300011 34.4 132.46, KR 04524 37.57 126.98, KR 48058 35.17 129.13, KR 63122 33.49 126.5, KR 34126 36.36 127.35`
let right = 0, all = 0
for (const [, country, code, lat, lng] of CODES.matchAll(/([A-Z]{2}) (\S+) ([\d.]+) ([\d.]+)/g)) {
  const hit = geocode(code, { country }), off = hit ? distanceKm(hit.lat, hit.lng, +lat, +lng) : Infinity
  all++; if (off <= 25) right++; else console.log(`  ${country} ${code} -> ${hit ? `${hit.name}, ${hit.region}, ${Math.round(off)} km off` : "nothing"}`)
}
console.log(`${right} of ${all} postcodes`)
for (const country of ["CN", "JP", "TW", "HK", "MO", "KR"]) for (const text of ["", " ", "🙂🙂", "1", "a", "山", "\u0000", "x".repeat(5000), "北京市朝阳区".repeat(500), "???", "Password 90210", "Audi 80331", "hello world", "谢谢你", "ありがとうございます", "감사합니다", "null"]) {
  const began = performance.now(), hit = geocode(text, { country }), ms = performance.now() - began
  if (ms > 100 || (hit && hit.confidence > 0.3)) console.log(`  ${country} ${JSON.stringify(text.slice(0, 20))}: ${hit ? `${hit.name} sure ${hit.confidence}` : "nothing"}, ${ms.toFixed(0)} ms`)
}

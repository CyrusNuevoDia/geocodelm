// node models/countries/engine/suggest.test.ts
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { openPack, type Pack } from "./index.ts"

function open(country: string) {
  const file = readFileSync(new URL(`../dist/${country}.bin`, import.meta.url))
  const pack = openPack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer)
  assert.equal(pack.country, country)
  return pack
}

function names(pack: Pack, name: RegExp, ...prefixes: string[]) {
  for (const prefix of prefixes) {
    const hits = pack.suggest(prefix)
    assert.ok(hits.length && hits.length <= 5, `${pack.country} ${prefix}`)
    assert.match(hits[0].name, name, `${pack.country} ${prefix} -> ${hits[0].name}`)
    for (const [i, hit] of hits.entries()) {
      assert.equal(hit.country, pack.country)
      assert.ok(Number.isFinite(hit.score) && (!i || hits[i - 1].score >= hit.score))
    }
  }
}

function codes(pack: Pack, prefix: string, count: number) {
  const hits = pack.suggest(prefix, count, { kinds: ["postcode"] })
  assert.equal(hits.length, count, `${pack.country} ${prefix}`)
  assert.equal(new Set(hits.map((h) => h.postcode)).size, count)
  for (const hit of hits) {
    assert.equal(hit.kind, "postcode")
    assert.ok(hit.postcode?.startsWith(prefix))
  }
}

// Mix short, broad prefixes with longer names, local scripts and postcode ranges.
function benchmark(pack: Pack, places: string, numbers: string) {
  const prefixes = new Set(numbers.split(" "))
  const words = places.split(" ")
  for (let length = 1; length <= 6; length++) {
    for (const word of words) if (word.length >= length) prefixes.add(word.slice(0, length))
  }
  const queries = [...prefixes].slice(0, 100)
  assert.equal(queries.length, 100)
  for (const q of queries) pack.suggest(q)
  const times = queries.map((q) => {
    const start = performance.now()
    pack.suggest(q)
    return performance.now() - start
  })
  const p95 = times.sort((a, b) => a - b)[94]
  console.log(`${pack.country} warm suggest p95 over 100 prefixes: ${p95.toFixed(3)} ms`)
  assert.ok(p95 < 10, `${pack.country} took ${p95} ms at p95`)
}

const us = open("US")
const [password] = us.find("Password 90210")
assert.equal(password.name, "Basswood")
assert.equal(password.evidence?.exact, false)
assert.equal(password.evidence?.edits, 2)
assert.equal(password.evidence?.farCode, true)
const [sf] = us.find("San Francisco CA")
assert.equal(sf.name, "San Francisco")
assert.equal(sf.evidence?.exact, true)
assert.equal(sf.evidence?.edits, 0)
assert.equal(us.find("Portlnd OR")[0].evidence?.edits, 1)
const [zip] = us.find("94107")
assert.equal(zip.kind, "postcode")
assert.equal(zip.evidence?.postcode, "94107")
assert.equal(zip.evidence?.exact, true)
assert.ok(!zip.evidence?.codeOnly)
const guessed = us.find("94106")[0].evidence
assert.equal(guessed?.postcode, "94105")
assert.equal(guessed?.guessedCode, true)
assert.equal(guessed?.exact, false)
assert.deepEqual(us.find("94106", 5, true), [])
names(us, /^San Francisco$/, "San Fr", "  san   fr  ")
names(us, /^San Antonio$/, "sa")
names(us, /^New York$/, "New Yo", "nyc")
codes(us, "021", 5)
codes(us, "941", 5)
assert.deepEqual(us.suggest("94106", 5, { kinds: ["postcode"] }), [])
assert.deepEqual(us.suggest("   ..."), [])
assert.deepEqual(us.suggest("san", 0), [])
assert.deepEqual(us.suggest("021", 5, { kinds: ["area"] }), [])
assert.deepEqual(us.suggest("nyc", 5, { kinds: [] }), [])
assert.equal(us.suggest("New Yo", 1, { kinds: ["area"] })[0].kind, "area")
assert.equal(us.suggest("Portland", 1)[0].region, "Oregon")
const portlands = us.suggest("Portland", 2, { kinds: ["town"], near: { lat: 43.66, lng: -70.25 } })
assert.deepEqual(portlands.map((h) => h.region), ["Maine", "Oregon"])
assert.deepEqual(us.find("94107")[0], zip)
benchmark(us, "san new chicago los houston phoenix philadelphia seattle boston portland denver atlanta miami brooklyn dallas sacramento las austin washington oakland detroit baltimore minneapolis charlotte orlando springfield", "02 021 0210 10 100 11 303 606 77 80 90 902 94 941 9410 98")

const fr = open("FR")
const [audi] = fr.find("Audi 80331")
assert.equal(audi.kind, "postcode")
assert.equal(audi.covered, 0)
assert.equal(audi.evidence?.codeOnly, true)
assert.equal(audi.evidence?.postcode, "80331")
assert.equal(fr.find("75008")[0].evidence?.postcode, "75008")
names(fr, /^Paris$/, "Par")
codes(fr, "7500", 5)
benchmark(fr, "paris marseille lyon bordeaux lille nice saint strasbourg rennes dijon nantes montpellier grenoble amiens toulouse angers rouen brest toulon reims avignon orléans metz tours clermont limoges", "01 06 13 130 31 33 44 59 67 69 75 750 7500 75008 92 93")

const de = open("DE")
assert.equal(de.find("80331 München")[0].evidence?.exact, true)
assert.equal(de.find("Audi 80331")[0].evidence?.codeOnly, true)
names(de, /^Berlin$/, "Berl")
names(de, /^(Munich|München)$/, "Mün", "Mun", "Munich", "Münch")
benchmark(de, "berlin hamburg münchen köln frankfurt stuttgart düsseldorf dortmund essen leipzig bremen dresden hannover nürnberg duisburg bochum wuppertal bielefeld bonn mannheim karlsruhe kiel aachen mainz wolfsburg bayern", "01 10 101 20 30 40 50 60 70 80 803 8033 80331 90 95 99")

names(open("NL"), /^Amsterdam$/, "Amst")
const gb = open("GB")
names(gb, /^London$/, "Lond")
codes(gb, "SW1A", 1)
assert.equal(gb.suggest("sw1a")[0].postcode, "SW1A")
codes(open("CA"), "M5V", 1)

const jp = open("JP")
const [shibuya] = jp.find("東京都渋谷区")
assert.match(shibuya.name, /Shibuya/)
assert.equal(shibuya.evidence?.exact, true)
assert.equal(shibuya.evidence?.edits, 0)
assert.equal(jp.find("Shibya")[0].evidence?.edits, 1)
assert.equal(jp.find("150-0001 大阪市")[0].evidence?.farCode, true)
assert.equal(jp.find("150-0001")[0].evidence?.postcode, "1500001")
assert.equal(jp.find("Qzxq 150-0001")[0].evidence?.codeOnly, true)
assert.equal(jp.find("150-8999")[0].evidence?.guessedCode, true)
assert.deepEqual(jp.find("150-8999", 5, true), [])
names(jp, /^Tokyo/, "Tok", "東京", "Tōk")
names(jp, /^Shibuya/, "渋谷", "shib")
codes(jp, "150", 1)
assert.equal(jp.suggest("150-0001")[0].postcode, "1500001")
assert.deepEqual(jp.suggest("150-8999"), [])
assert.deepEqual(jp.suggest("150", 5, { kinds: ["town"] }), [])
assert.equal(jp.suggest("東京", 1, { kinds: ["town"] })[0].kind, "town")
assert.equal(jp.suggest("Tok", 1, { near: { lat: 34.07, lng: 134.55 } })[0].name, "Tokushima")
assert.deepEqual(jp.find("東京都渋谷区")[0], shibuya)
benchmark(jp, "東京 渋谷 京都 大阪 横浜 札幌 神戸 名古屋 福岡 新宿 tokyo shibuya osaka kyoto sapporo yokohama kobe nagoya nagasaki hiroshima fukuoka sendai kawasaki saitama hokkaido hakata okinawa chiba kanazawa yokosuka", "01 06 10 100 15 150 1500 16 20 30 45 53 60 70 80 90")

const cn = open("CN")
assert.equal(cn.find("Beijng")[0].evidence?.edits, 1)
assert.deepEqual(cn.find("Beijng", 5, true), [])
assert.equal(cn.find("Beijing", 5, true)[0].name, "Beijing")
names(cn, /^Beijing/, "Beij", "北京")
names(cn, /^Shanghai/, "上海")
assert.ok(cn.suggest("shan").some((h) => h.name === "Shanghai"))
benchmark(cn, "北京 上海 广州 深圳 南京 西安 重庆 大连 成都 天津 beijing shanghai guangzhou shenzhen chengdu tianjin dalian nanjing shan wuhan xian chongqing hangzhou suzhou foshan harbin ningbo zhengzhou qingdao xiamen", "10 100 1000 20 200 21 31 32 33 44 51 518 61 71 81 91")
names(open("KR"), /^Seoul/, "Seo", "서울")

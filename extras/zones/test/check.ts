// node extras/zones/test/check.ts
//
// Checks the tuning half's GeoNames zones by a route that uses none of GeoNames' columns but the coordinates:
// reverse/table/10mb gives the country and region from Overture's areas, and then either
//   the tz project's zone.tab, where it lists one zone for the country, or
//   the table below, written from memory, for regions that lie in one zone whole.
import { readFileSync } from "node:fs"
import { clock, loadRows, range, rules } from "./rows.ts"

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
const REGIONS: Record<string, Record<string, string>> = {
  US: {
    "America/New_York": "Connecticut, Delaware, District of Columbia, Georgia, Maine, Maryland, Massachusetts, New Hampshire, New Jersey, New York, North Carolina, Ohio, Pennsylvania, Rhode Island, South Carolina, Vermont, Virginia, West Virginia",
    "America/Chicago": "Alabama, Arkansas, Illinois, Iowa, Louisiana, Minnesota, Mississippi, Missouri, Oklahoma, Wisconsin",
    "America/Denver": "Colorado, Montana, New Mexico, Utah, Wyoming",
    "America/Los_Angeles": "California, Washington",
    "Pacific/Honolulu": "Hawaii",
  },
  CA: { "America/Edmonton": "Alberta", "America/Winnipeg": "Manitoba", "America/Moncton": "New Brunswick", "America/Halifax": "Prince Edward Island" },
  AU: { "Australia/Adelaide": "South Australia", "Australia/Melbourne": "Victoria", "Australia/Hobart": "Tasmania", "Australia/Darwin": "Northern Territory" },
  BR: {
    "America/Sao_Paulo": "São Paulo, Minas Gerais, Rio de Janeiro, Espírito Santo, Paraná, Santa Catarina, Rio Grande do Sul, Goiás, Distrito Federal",
    "America/Bahia": "Bahia",
    "America/Fortaleza": "Ceará, Maranhão, Piauí, Rio Grande do Norte, Paraíba",
    "America/Maceio": "Alagoas, Sergipe",
    "America/Cuiaba": "Mato Grosso",
    "America/Campo_Grande": "Mato Grosso do Sul",
    "America/Porto_Velho": "Rondônia",
    "America/Boa_Vista": "Roraima",
    "America/Rio_Branco": "Acre",
    "America/Araguaina": "Tocantins",
    "America/Belem": "Amapá",
  },
  MX: {
    "America/Cancun": "Quintana Roo",
    "America/Hermosillo": "Sonora",
    "America/Merida": "Campeche, Yucatán",
    "America/Mazatlan": "Sinaloa, Baja California Sur",
    "America/Tijuana": "Baja California",
    "America/Mexico_City": "Aguascalientes, Chiapas, Colima, Guanajuato, Guerrero, Hidalgo, Jalisco, México, Estado de México, Michoacán, Michoacán de Ocampo, Morelos, Oaxaca, Puebla, Querétaro, San Luis Potosí, Tabasco, Tlaxcala, Veracruz, Veracruz de Ignacio de la Llave, Zacatecas, Ciudad de México",
  },
  ID: {
    "Asia/Jakarta": "Aceh, Banten, Jakarta, West Java, Central Java, East Java, Yogyakarta, Special Region of Yogyakarta, Lampung, Bengkulu, Jambi, Riau, Riau Islands, North Sumatra, South Sumatra, West Sumatra, Jawa Barat, Jawa Tengah, Jawa Timur, Sumatera Utara, Sumatera Barat, Sumatera Selatan",
    "Asia/Pontianak": "West Kalimantan, Central Kalimantan, Kalimantan Barat, Kalimantan Tengah",
    "Asia/Makassar": "Bali, West Nusa Tenggara, East Nusa Tenggara, South Kalimantan, East Kalimantan, North Kalimantan, South Sulawesi, Central Sulawesi, North Sulawesi, West Sulawesi, Southeast Sulawesi, Gorontalo, Nusa Tenggara Timur, Nusa Tenggara Barat, Sulawesi Selatan, Sulawesi Tengah",
    "Asia/Jayapura": "Maluku, North Maluku, Papua, West Papua, Central Papua, Highland Papua, South Papua, Southwest Papua",
  },
  RU: {
    "Europe/Kaliningrad": "Kaliningrad, Kaliningrad Oblast",
    "Europe/Moscow": "Moscow, Moscow Oblast, Saint Petersburg, Leningrad Oblast, Tver Oblast, Pskov Oblast, Novgorod Oblast, Smolensk Oblast, Bryansk Oblast, Kursk Oblast, Voronezh Oblast, Krasnodar Krai, Rostov Oblast, Vologda Oblast, Yaroslavl Oblast, Arkhangelsk Oblast, Ryazan Oblast, Tula Oblast, Kaluga Oblast, Tatarstan, Dagestan, Nizhny Novgorod Oblast, Tver, Pskov, Novgorod, Smolensk, Bryansk, Kursk, Voronezh, Vologda, Yaroslavl",
    "Europe/Kirov": "Kirov Oblast, Kirov",
    "Europe/Samara": "Samara Oblast, Samara, Udmurtia, Udmurt Republic",
    "Asia/Yekaterinburg": "Sverdlovsk Oblast, Chelyabinsk Oblast, Tyumen Oblast, Perm Krai, Bashkortostan, Orenburg Oblast, Kurgan Oblast, Sverdlovsk, Chelyabinsk",
    "Asia/Omsk": "Omsk Oblast, Omsk",
    "Asia/Novosibirsk": "Novosibirsk Oblast, Novosibirsk",
    "Asia/Barnaul": "Altai Krai, Altai Republic",
    "Asia/Tomsk": "Tomsk Oblast, Tomsk",
    "Asia/Novokuznetsk": "Kemerovo Oblast, Kemerovo",
    "Asia/Krasnoyarsk": "Krasnoyarsk Krai, Khakassia, Tuva",
    "Asia/Irkutsk": "Irkutsk Oblast, Irkutsk, Buryatia",
  },
  ES: { "Atlantic/Canary": "Canary Islands, Canarias", "Europe/Madrid": "Andalusia, Andalucía, Aragon, Aragón, Asturias, Balearic Islands, Basque Country, Cantabria, Castile and León, Castilla y León, Castile-La Mancha, Castilla-La Mancha, Catalonia, Cataluña, Extremadura, Galicia, La Rioja, Madrid, Community of Madrid, Murcia, Region of Murcia, Navarre, Navarra, Valencia, Valencian Community" },
  PT: { "Atlantic/Azores": "Azores", "Atlantic/Madeira": "Madeira", "Europe/Lisbon": "Lisbon, Lisboa, Porto, Braga, Aveiro, Coimbra, Leiria, Faro, Viseu, Guarda, Santarém, Setúbal, Évora, Beja, Bragança, Vila Real, Viana do Castelo, Castelo Branco, Portalegre" },
  CN: { "Asia/Urumqi": "Xinjiang", "Asia/Shanghai": "Anhui, Beijing, Chongqing, Fujian, Gansu, Guangdong, Guangxi, Guizhou, Hainan, Hebei, Heilongjiang, Henan, Hubei, Hunan, Inner Mongolia, Jiangsu, Jiangxi, Jilin, Liaoning, Ningxia, Qinghai, Shaanxi, Shandong, Shanghai, Shanxi, Sichuan, Tianjin, Yunnan, Zhejiang" },
  MY: { "Asia/Kuching": "Sabah, Sarawak", "Asia/Kuala_Lumpur": "Johor, Kedah, Kelantan, Melaka, Malacca, Negeri Sembilan, Pahang, Penang, Perak, Perlis, Selangor, Terengganu, Kuala Lumpur" },
  AR: { "America/Argentina/Buenos_Aires": "Buenos Aires", "America/Argentina/Mendoza": "Mendoza", "America/Argentina/San_Juan": "San Juan", "America/Argentina/La_Rioja": "La Rioja", "America/Argentina/Tucuman": "Tucumán", "America/Argentina/San_Luis": "San Luis", "America/Argentina/Ushuaia": "Tierra del Fuego" },
}
const byRegion = new Map(Object.entries(REGIONS).flatMap(([country, of]) => Object.entries(of).flatMap(([zone, names]) => names.split(", ").map((name) => [`${country} ${fold(name)}`, zone] as const))))

const listed = new Map<string, string[]>()
for (const line of readFileSync("/usr/share/zoneinfo/zone.tab", "utf8").split("\n")) {
  const [country, , zone] = line.split("\t")
  if (zone && !line.startsWith("#")) listed.set(country, [...(listed.get(country) ?? []), zone])
}

const { open } = await import(new URL("../../../reverse/table/10mb/dist/index.js", import.meta.url).href)
const places = await open()
const seen: Record<string, { rows: number; zone: number; clock: number }> = {}
const wrong = new Map<string, number>(), unread = new Map<string, number>(), examples = new Map<string, string>()
let rows = 0
for (const row of loadRows("tune")) {
  if (row.why) continue
  rows++
  const hit = places.reverse(row.lat, row.lng)
  if (!hit) { unread.set("no place", (unread.get("no place") ?? 0) + 1); continue }
  const only = listed.get(hit.country)
  const zone = only?.length === 1 ? only[0] : byRegion.get(`${hit.country} ${fold(hit.region)}`)
  if (!zone) { const key = `${hit.country} ${hit.region}`; unread.set(key, (unread.get(key) ?? 0) + 1); continue }
  const [sameZone, sameClock] = [rules, clock].map((read) => row.zones.some((z) => read(z) === read(zone)))
  for (const group of [only?.length === 1 ? "by zone.tab" : "by regions from memory", row.kind]) {
    const of = (seen[group] ??= { rows: 0, zone: 0, clock: 0 })
    of.rows++
    of.zone += +sameZone
    of.clock += +sameClock
  }
  if (sameZone) continue
  const key = `${row.kind}: GeoNames ${row.country} ${row.zones}, other route ${hit.country}${only?.length === 1 ? "" : ` ${hit.region}`} ${zone}`
  wrong.set(key, (wrong.get(key) ?? 0) + 1)
  if (!examples.has(key)) examples.set(key, `${row.name} ${row.lat},${row.lng}`)
}
console.log(`${rows} tuning rows from GeoNames`)
for (const [route, of] of Object.entries(seen))
  console.log(`${route}: ${of.rows} rows, same zone ${of.zone} (${range(of.zone, of.rows).map((x) => x.toFixed(1)).join(" to ")}%), same clock ${of.clock} (${range(of.clock, of.rows).map((x) => x.toFixed(1)).join(" to ")}%)`)
const most = (counts: Map<string, number>, n: number) => [...counts].sort((a, b) => b[1] - a[1]).slice(0, n)
console.log("\ndisagreements, commonest first")
for (const [key, n] of most(wrong, 60)) console.log(`${n} ${key}, as ${examples.get(key)}`)
console.log("\nnot checked, commonest first")
console.log(most(unread, 40).map(([key, n]) => `${key} ${n}`).join("; "))

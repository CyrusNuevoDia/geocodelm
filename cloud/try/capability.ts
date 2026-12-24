// What the packages answer for a spread of hard inputs. node cloud/try/capability.ts
const at = (p: string) => new URL(`../../${p}/dist/index.js`, import.meta.url).href
const searches = ["Springfield, Illinois", "Muenchen", "Wien Österreich", "北京", "الرياض", "Санкт-Петербург", "서울특별시", "東京都新宿区", "Los Angelos", "San Fransisco CA", "sao paolo brasil", "123 Main St, Peoria, IL 61602", "17 rue de la banque, 75002 paris", "via tuscolana, 1055 - 00173 roma", "10115 Berlin", "90210", "SW1A 1AA", "Eiffel Tower", "Bavaria", "Deutschland", "The Woodlands, TX", "NYC", "Bombay", "Constantinople", "Wenigumstadt", "Paris, Texas", "pop-up store in Kreuzberg Berlin", "flight from Oslo to Lima", "N/A", "asdfgh", "123456", "remote", "48.8566, 2.3522"]
for (const p of ["forward/table/5mb", "forward/encoder/5mb", "forward/both/10mb"]) {
  const g = await (await import(at(p))).open()
  console.log(`== ${p}`)
  for (const q of searches) { const r = g.forward(q); console.log(q.padEnd(36), r ? `${r.name}, ${r.region ?? ""}, ${r.country} (${r.lat.toFixed(2)}, ${r.lng.toFixed(2)}) ${r.confidence?.toFixed(2)}` : "-") }
}
for (const p of ["reverse/table/2mb"]) {
  const g = await (await import(at(p))).open()
  console.log(`== ${p}`)
  for (const [name, lat, lng] of [["Shibuya crossing", 35.6595, 139.7005], ["Times Square", 40.758, -73.9855], ["Vatican", 41.9022, 12.4539], ["Baarle-Hertog", 51.44, 4.93], ["Uluru", -25.3444, 131.0369], ["mid Pacific", 0, -150], ["Favela, Rio", -22.9886, -43.2482], ["Everest summit", 27.9881, 86.925]] as const) console.log(name.padEnd(20), JSON.stringify(g.reverse(lat, lng)))
}

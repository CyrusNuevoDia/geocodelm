// node extras/postcodes/score/quiet.ts <data file>   Which numbers that aren't postcodes get one anyway, and how sure it is of them?
//
// Written after the held half was scored, to see what kind of text goes wrong. Nothing was tuned on it.
import { readFileSync } from "node:fs"
import { brotliDecompressSync } from "node:zlib"
import { open } from "./beside.ts"

const postcodes = open(new Uint8Array(brotliDecompressSync(readFileSync(process.argv[2]))))
const texts = `Order 48213|Order no. 48213 Berlin|PO 10115|Purchase order 75018|Ticket 60601 closed|Case 90210|Your parcel 33101 is on its way|Tracking number 40213|Job 28014|Bestellung 10115|Bestellnummer 80331|Rechnung Nr. 20095|Auftrag 50667|Kundennummer 10115|Commande 75011|Facture 69001|N° de commande 33000|Dossier 13001|Pedido 28001|Factura 41001|Expediente 46001|Ordine 20121|Fattura 00185|Zamówienie 00950|Sipariş 34000|Заказ 101000|Model 10115|SKU 94103|Part 60614|Serial 30301|Asset 02139|Member 10001|Invoice 94016 from Paris|Reference FR 75002|Batch 1012 AB|Lot SW1|Room 1010|Zimmer 1010|Chambre 1000|Habitación 28001|Suite 10118|Unit 2000|Apt 1200 Boston|Gate 1050|Building 90210|Office 1100 Wien Tower|Floor 10115|Locker 3000|Desk 4000|House 5000|Hall 8001|Room 2000 Sydney Hotel|5000 steps|10000 people in Lyon|75000 fans|Boeing 7470|Nikon D7500|Audi 80331|Ryzen 5600|Volvo 1010|iPhone 14059|Release 10115|Win 11001|v 20121|Linux 60601|42195 metres|10000 m Berlin|20000 leagues|12000 BTU|75001 rows|Bus 1010|Tram 1200|Flight LH 1010|Train 9210 Paris|Channel 5000|Extension 4000|PIN 4821|Code 1234|Password 90210|Score 10115|Bib 10115|Runner 2650`.split("|")
const wrong = texts.flatMap((t) => { const [hit] = postcodes.find(t); return hit ? [{ t, hit }] : [] })
console.log(`${wrong.length} of ${texts.length} get a postcode: ${wrong.filter((w) => w.hit.confidence >= 0.5).length} at 0.5 or more, ${wrong.filter((w) => w.hit.confidence >= 0.9).length} at 0.9 or more`)
for (const { t, hit } of wrong) console.log(`  ${t.padEnd(36)} ${hit.name}, ${hit.country} ${hit.confidence.toFixed(2)}`)

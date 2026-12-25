// How postcodes are written, by country, and the words around them. All matching is on folded text (see fold in towns.ts).

const list = (s: string) => s.split(" ")
const table = <T>(rows: [string, T][]) => new Map(rows.flatMap(([keys, value]) => list(keys).map((k) => [k, value] as const)))
/** The same for lists of countries, joined where a word is in several rows. */
function countriesBy(rows: [string, string[]][]) {
  const all = new Map<string, string[]>()
  for (const [keys, countries] of rows) for (const k of list(keys)) all.set(k, [...(all.get(k) ?? []), ...countries])
  return all
}

const US = "US PR GU VI AS MP FM MH PW"
const SPANISH = "ES MX AR CO PE EC CL CR GT DO PA HN UY PY PR AD"
const FRENCH = "FR BE CH LU MC CA DZ MA RE GP MQ GF YT NC PF PM WF HT"
const GERMAN = "DE AT CH LI LU"
const ENGLISH = "US GB CA AU NZ IE ZA IN SG MY PH PK LK KE MT GG JE IM PR GU VI BM BD"

/** Digits in a full code. */
export const WIDTH = table<number>([
  ["AD FO IS", 3],
  ["AL AM AR AT AU AZ BD BE BG CC CH CX CY DK GL HM HT HU LI LU LV MD MK NF NL NO NU NZ PH SI SJ ZA AI", 4],
  ["AS AX CR CZ DE DO DZ EE ES FI FM FR GF GP GT GU HN HR ID IT KE KR LK LT MA MC MH MN MP MQ MX MY NC PA PE PF PK PL PM PR PW RE RS SE SK SM TH TR UA US UY VA VI WF YT", 5],
  ["BY CN CO EC HK IN MO MW PY RO RU SG VN", 6],
  ["CL JP PT", 7],
  ["BR", 8],
  ["AE", 10],
])
/** Codes written in groups: the groups, the marks allowed between them, and the countries that write them so. */
export const GROUPS: [groups: string, marks: string, countries: string[]][] = [
  ["3-4", "-", ["JP"]], ["4-3", "- ", ["PT"]], ["5-3", "-", ["BR"]], ["2-3-3", ".-", ["BR"]], ["2-3", "- ", ["PL"]], ["3-2", " ", ["SE", "CZ", "SK"]],
  ["3-3", " ", ["IN"]], ["5-5", " -", ["AE"]], ["5-4", "-", list(US)], ["3-4", " ", ["CL"]],
]
/** Codes with letters. The first group is what the file can place. */
export const LETTERED: { countries: string[]; full: RegExp; short?: RegExp }[] = [
  { countries: ["GB", "GG", "JE", "IM"], full: /(?<![A-Z0-9])([A-PR-UWYZ](?:\d{1,2}|[A-HK-Y]\d{1,2}|[A-HK-Y]\d[ABEHMNPRV-Y]|\d[A-HJKPSTUW])) ?\d[ABD-HJLNP-UW-Z]{2}(?![A-Z0-9])/gi, short: /^[A-PR-UWYZ][A-HK-Y]?\d[A-Z\d]?$/i },
  { countries: ["CA"], full: /(?<![A-Z0-9])([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])[ -]?\d[ABCEGHJ-NPRSTV-Z]\d(?![A-Z0-9])/gi, short: /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]$/i },
  { countries: ["IE"], full: /(?<![A-Z0-9])(D6W|[AC-FHKNPRTV-Y]\d\d)[ -]?[0-9AC-FHKNPRTV-Y]{4}(?![A-Z0-9])/gi, short: /^(?:D6W|[AC-FHKNPRTV-Y]\d\d)$/i },
  { countries: ["NL"], full: /(?<![A-Z0-9])([1-9]\d{3}) ?(?!S[ADS])[A-Z]{2}(?![A-Z0-9])/gi },
  // Argentina's letter is the province, and the last three, often left out, the side of the street. The file has the four digits.
  { countries: ["AR"], full: /(?<![A-Z0-9])[A-HJ-NP-Z](\d{4})(?:[A-Z]{3})?(?![A-Z0-9])/gi },
  { countries: ["MT"], full: /(?<![A-Z0-9])([A-Z]{3})[ -]?\d{4}(?![A-Z0-9])/gi, short: /^[A-Z]{3}$/i },
  { countries: ["BM"], full: /(?<![A-Z0-9])([A-Z]{2} ?(?:\d\d|[A-Z]{2}))(?![A-Z0-9])/gi },
  { countries: ["FK", "GS", "IO", "PN", "TC"], full: /(?<![A-Z0-9])((?:FI|SI)QQ|BBND|PCRN|TKCA) ?1ZZ(?![A-Z0-9])/gi },
  { countries: ["GI"], full: /(?<![A-Z0-9])(GX11) ?1AA(?![A-Z0-9])/gi },
  { countries: ["NR"], full: /(?<![A-Z0-9])(NRU ?68)(?![A-Z0-9])/gi },
]
/** Letters written straight before the digits, by themselves or with a hyphen. ISO codes work everywhere. */
export const PREFIX = new Map(Object.entries({ D: "DE", A: "AT", F: "FR", B: "BE", I: "IT", E: "ES", S: "SE", N: "NO", P: "PT", H: "HU", L: "LU", V: "VA", FL: "LI", FIN: "FI", SLO: "SI", RSM: "SM", NRU: "NR" }))
/** Countries whose prefix belongs to the code, so it's also written without a hyphen: AZ1000, MD 2001. */
export const JOINED = new Set(list("AD AI AZ HT LV MD LU"))
/** Countries whose list has one code a town or district and not every code, so that a code between two others is still somewhere there. */
export const PARTIAL = new Set(list("BR CN CL VN JP PT SG"))

/** Words that announce a postcode, after the countries that use them. */
const ANNOUNCE: [RegExp, string][] = [
  [/(?:plz|postleitzahl)$/, GERMAN], [/cap$/, "IT SM VA CH"], [/cep$/, "BR"], [/zip(?: ?code)?$/, US], [/(?:\bc ?p|codigo postal|cod postal)$/, `${SPANISH} FR PT`],
  [/code postal$/, FRENCH], [/pin(?: ?code)?$/, "IN"], [/(?:〒|郵便番号)$/, "JP"], [/우편번호$/, "KR"], [/(?:邮编|邮政编码|郵遞區號)$/, "CN"], [/индекс$/, "RU BY"], [/індекс$/, "UA"], [/psc$/, "CZ SK"],
  [/(?:kod pocztowy|kod poczt)$/, "PL"], [/posta kodu$/, "TR"], [/(?:postcode|post code)$/, "GB AU NZ NL BE"], [/poskod$/, "MY"], [/kode ?pos$/, "ID"], [/รหสไปรษณย$|รหัสไปรษณีย์$/, "TH"],
  [/postnummer$|postnr$/, "SE NO DK"], [/postinumero$/, "FI"], [/iranyitoszam$|irsz$/, "HU"], [/codul? postal$/, "RO MD"], [/пощенски код$/, "BG"], [/postal ?code$/, ""],
]
/** The countries a word before the code points to. An empty list is a word that any country could use. */
export function announced(before: string): string[] | undefined {
  const tail = before.trimEnd().slice(-24)
  const found = ANNOUNCE.find(([word]) => word.test(tail))
  return found && (found[1] ? list(found[1]) : [])
}

/** Words for streets and other parts of an address, after the countries whose addresses have them. */
const ADDRESS = countriesBy([
  ["rue r av ave avenue bd bvd boulevard blvd place chaussee chemin impasse quai cours rte route passage sentier faubourg fbg lotissement residence allee allees square esplanade rond hameau zac zi cedex bp mairie", list(FRENCH)],
  ["rua travessa alameda largo praca avenida av estrada rodovia bairro", ["PT", "BR"]],
  ["calle avenida av avda paseo carrer carretera camino plaza plaça col colonia urb barrio ronda", list(SPANISH)],
  ["via viale piazza piazzale piazzetta corso vicolo contrada salita sestiere lungomare borgo loc localita largo strada fondamenta", ["IT", "SM", "VA", "CH"]],
  ["street st road rd avenue ave boulevard blvd lane ln drive dr court ct highway hwy parkway pkwy pky terrace crescent suite ste apt unit place pl way", list(ENGLISH)],
  ["ul ulica al aleja aleje os osiedle plac", ["PL"]], ["ulice nam namesti namestie trida ul ulica", ["CZ", "SK"]], ["ulica trg cesta ul", ["HR", "RS", "SI", "MK"]], ["utca ut ter korut u", ["HU"]],
  ["strada str bulevardul calea bd aleea soseaua", ["RO", "MD"]], ["cad caddesi caddesı sok sokak sokagi mah mahallesi bulvari", ["TR"]], ["jalan jl jln", ["ID", "MY", "SG"]], ["lorong taman", ["MY", "SG"]],
  ["ул улица пр проспект пер переулок наб площадь", ["RU", "BY", "UA"]], ["вул вулиця просп провулок площа", ["UA"]], ["бул", ["BG"]], ["g gatve pr", ["LT"]], ["iela", ["LV"]], ["tn tanav mnt pst", ["EE"]], ["soi thanon", ["TH"]],
  ["nagar marg colony sector", ["IN", "PK"]], ["dong gu ro gil", ["KR"]], ["straat laan", ["NL", "BE", "ZA"]],
  ["strasse str platz allee weg gasse", list(GERMAN)],
])
const ENDING: [RegExp, string[]][] = [
  [/..(?:strasse|str|platz|gasse|allee|weg|ring|damm|ufer)$/, list(GERMAN)], [/..(?:straat|laan|plein|weg|gracht|kade|singel|dijk)$/, ["NL", "BE"]], [/..(?:gatan|vagen|torget|grand)$/, ["SE", "FI"]],
  [/..(?:gade|vej|alle|straede)$/, ["DK"]], [/..(?:gata|gate|veien|vei)$/, ["NO"]], [/..(?:katu|tie|kuja)$/, ["FI"]],
]
const FRENCH_LITTLE = new Set(list("le la les l d du de des grand grande petite petit"))
const [SPEAK_FRENCH, SPEAK_ENGLISH] = [new Set(list(FRENCH)), new Set(list(ENGLISH))]
/** The countries whose addresses have this word here. "Avenue Foch" is French and "Fifth Avenue" English, so a word in both languages goes by its place. */
export function addressWord(words: string[], i: number): string[] | undefined {
  const all = ADDRESS.get(words[i])
  if (!all) return ENDING.find(([ending]) => ending.test(words[i]))?.[1]
  const french = all.includes("FR"), english = all.includes("US")
  if (!french || !english) return all
  const before = words[i - 1] ?? "", after = words[i + 1] ?? ""
  const named = /\p{L}/u.test(before) && !FRENCH_LITTLE.has(before)
  return all.filter((c) => (named || !SPEAK_ENGLISH.has(c) || SPEAK_FRENCH.has(c)) && (!SPEAK_FRENCH.has(c) || SPEAK_ENGLISH.has(c) || !named || /\p{L}/u.test(after)))
}
export const isStreetEnding = (word: string) => ENDING.some(([ending]) => ending.test(word))
/** Where an address opens with the number of the house. */
export const HOUSE_FIRST = new Set(list("US GB CA AU NZ IE FR"))

/** Little words of a language, which say something about the country when a town isn't known. */
const LITTLE = countriesBy([
  ["le la les l d du des sur sous lez aux et saint sainte notre", list(FRENCH)], ["di del della dei degli nel la san santa", ["IT", "SM", "CH"]], ["am im an bei der den bad ob", list(GERMAN)],
  ["el la los las del de san santa", list(SPANISH)], ["do da dos das de sao", ["PT", "BR"]], ["aan den het ten", ["NL", "BE"]], ["upon under on saint new", ["GB", "US"]], ["nad pod", ["CZ", "SK", "PL"]],
])
export const littleWord = (word: string) => LITTLE.get(word)

/** Letters with marks that only some languages use. */
const MARKED: [RegExp, string[]][] = [
  [/[èêëîïûùœ]/i, list(FRENCH)], [/[éçàâô]/i, [...list(FRENCH), "PT", "BR", ...list(SPANISH)]], [/[ñáíóú¿]/i, [...list(SPANISH), "PT", "BR", "CZ", "SK", "HU", "IS"]], [/[ãõ]/i, ["PT", "BR"]],
  [/[äöüß]/i, [...list(GERMAN), "SE", "FI", "TR", "HU", "EE", "SK"]], [/[åæø]/i, ["SE", "DK", "NO", "FI", "AX", "GL", "FO"]], [/[ąęłńśźż]/i, ["PL", "LT"]], [/[ěřů]/i, ["CZ"]], [/[čšž]/i, ["CZ", "SK", "SI", "HR", "RS", "LT", "LV", "EE"]],
  [/[őű]/i, ["HU"]], [/[ğış]/, ["TR", "AZ"]], [/[ășțţ]/i, ["RO", "MD"]], [/[āēīūņķļģ]/i, ["LV"]], [/[ėųį]/i, ["LT"]], [/[òì]/i, ["IT"]],
]
export const markedLetters = (text: string) => MARKED.flatMap(([letters, countries]) => (letters.test(text) ? countries : []))
/** How the names of towns end, where that says something about the country. */
const TOWN_ENDING: [RegExp, string[]][] = [
  [/ville$/, ["FR", "US", "CA"]], [/(?:court|villers|villiers|gny|euil|ieres|oux|ncourt|eaux|ay|mont|mesnil|quent|quesnoy|chy|nchin|ois)$/, ["FR"]], [/(?:hausen|heim|dorf|bach|ingen|stadt|stedt|hagen|rode|walde|kirchen|feld)$/, list(GERMAN)],
  [/(?:ago|ano|ate|ello|etto|ino|one|ezza|aro)$/, ["IT"]], [/(?:owo|ow|ice|owice|sko|zyn)$/, ["PL"]], [/(?:ice|ov|any|ovice|nec)$/, ["CZ", "SK"]], [/(?:sta|by|torp|holm|koping|hamn)$/, ["SE"]], [/(?:ton|ham|ford|bury|field|wood|burg)$/, ["US", "GB"]],
  [/(?:kylä|la|ki|joki|järvi|maki)$/, ["FI"]], [/(?:eni|esti|escu)$/, ["RO"]], [/(?:hem|dijk|dam|veen|gem|broek)$/, ["NL", "BE"]],
]
export const townEnding = (word: string) => TOWN_ENDING.flatMap(([ending, countries]) => (word.length > 4 && ending.test(word) ? countries : []))

/** States written before the code in the USA and in Australia. */
export const STATES: [RegExp, string[]][] = [
  [/(?:^|[^\p{L}])(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])[.,]?$/u, ["US"]],
  [/(?:^|[^\p{L}])(?:NSW|VIC|QLD|SA|WA|TAS|ACT|NT)[.,]?$/u, ["AU"]],
]

const OTHER_WORDS =
  // English, then German, French, Spanish and Portuguese, Italian, Dutch, the Nordic languages, Slavic, Hungarian, Romanian, Turkish, Greek, Cyrillic
  "order invoice ticket error case sku ref reference part number no nr num nº coupon token id code room exit extension ext seat flat gate row floor phone tel fax text to call mobile port build version release model class series iso din en rfc norm type page chapter article account booking bus train flight route line bay desk locker suite lot serial item price cost total rent salary budget population elevation " +
  "bestellung bestellnummer auftrag rechnung rechnungsnummer aktenzeichen artikel raum zimmer saal telefon rufnummer nummer jahr jahre seite konto kundennummer zug linie flug modell preis miete gehalt kosten typ fehler durchwahl " +
  "commande facture chambre bureau salle vol telephone numero nombre annee page compte train ligne modele prix loyer salaire poste billet dossier est etage " +
  "folio pedido factura habitacion telefono sala protocolo oficina cuarto despacho numero modelo precio alquiler sueldo cuesta cuenta vuelo tren error fatura telefone telemovel quarto preco processo encomenda nota ano ordine fattura stanza camera treno volo cellulare prezzo affitto anno codice pratica " +
  "kamer lokaal bestelling factuur bestelnummer telefoon prijs huur rekening trein vlucht jaar rum arende ordernummer ordrenummer ordre faktura vaerelse rom telefonnummer pris hyra aret ar huone tilaus lasku puhelin vuosi vuonna hinta " +
  "pokoj sala zamowienie faktura numer telefon cena rok roku pokoje objednavka faktury cislo mistnost izba soba broj racun leta godine godini rendeles rendelesszam szamla szoba szobaszam telefonszam ar ev camera comanda factura pret anul oda siparis fatura fiyat yil no kat sipariş δωματιο παραγγελια τηλεφωνο τιμη ετος αριθμος " +
  "номер заказ счет комната кабинет телефон цена код год году модель версия проекта замовлення рахунок кімната ціна рік стая поръчка цена година " +
  "n nos bp cs tsa box postbox pob pobox postfach apartado casilla km rp rm usd eur chf cad gbp aud inr " +
  "over about around circa rund etwa ungefahr knapp fast ca environ plus pres mais mas casi unos cerca quase noin ruim ongeveer omkring omtrent cirka okolo kolem priblizne sekitar yaklasik aproape около близько приблизно em in since depuis seit until bis port"
/** Words before a number that make it something else: an order, a room, a phone, a price, a version, a year. */
export const OTHER_BEFORE = new RegExp(`^(?:${OTHER_WORDS.split(" ").join("|")})$|(?:번호|번호는|订单号|型号|电话|電話|内線|約|约|会議室|创业|創業|海拔|每月|№)$`, "u")
/** What follows an amount, a time or a measure. */
export const OTHER_AFTER = /^(?:euro|euros|eur|usd|cad|aud|chf|gbp|nok|sek|dkk|pln|czk|huf|dollars?|pounds?|pesos?|reais|rupees?|rupiah|ringgit|baht|yen|won|yuan|rand|dirhams?|kr|kronor|kroner|korun|kc|kč|zl|zł|zlotych|złotych|lei|leva|ft|forint|tl|lira|франков|рублей|рубля|руб|гривень|грн|лв|лева|ريال|درهم|دينار|ευρώ|ευρω|quid|km|m|metres?|meters?|metri|metros?|metrów|metrů|метра|метров|метрів|μέτρα|feet|foot|miles?|kg|g|gb|tb|mb|hz|kwh|w|v|rpm|calories|kcal|people|persons?|visitors|residents|inhabitants|employees|members|runners|fans|tickets|copies|hours|days|years|times|steps|words|points|zuschauer|besucher|einwohner|menschen|personen|teilnehmer|mitarbeiter|mitglieder|stück|stuck|seiten|punkte|exemplare|kilometer|meter|schritte|tage|jahre|stunden|personnes|habitants|spectateurs|visiteurs|manifestants|participants|personas|habitantes|asistentes|entradas|espectadores|pessoas|torcedores|participantes|persone|abitanti|spettatori|mensen|deelnemers|inwoners|bezoekers|personer|deltagere|deltagare|besökare|invånare|osallistujaa|ihmistä|osób|mieszkańców|widzów|lidí|obyvatel|diváků|ember|fő|oameni|locuitori|kişi|seyirci|человек|жителей|людей|глядачів|души|uhr|h|or|and|года?|році|yılında|yilinda|es|os|as|ban|ben)(?![\p{L}])/iu
/** In scripts without spaces, a letter that touches the digits is part of what's counted, unless it's an address word. */
export const COUNTED = /^\s?(?:บาท|คน|원|명|円|元)|^[人米元円圆年月日号號番名個个的已に까개명원년월일번は을를이가입]/u

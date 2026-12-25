// Long searches in which only one part names the place: street addresses, businesses, "weather in ...".
// Street and business words come from the lists below. Everything else comes from data/train.
import type { Place } from "../places.ts"

type Style = {
  countries: string[]
  /** S is a street, N a house number, P a postcode, C the city, K the country. */
  shapes: string[]
  streets: string[]
  names: string[]
  postcode: string[]
}
const words = (s: string) => s.trim().split(/\s*\|\s*/)

const PEOPLE = words(`voltaire|victor hugo|jean jaures|gambetta|pasteur|general de gaulle|charles de gaulle|leon blum|emile zola|jules ferry|marechal foch|president wilson|moliere|diderot|rousseau|garibaldi|giuseppe mazzini|mazzini|cavour|dante alighieri|leonardo da vinci|galileo galilei|giuseppe verdi|aldo moro|matteotti|gramsci|marconi|umberto i|vittorio emanuele ii|san giovanni bosco|goethe|schiller|bismarck|beethoven|mozart|friedrich ebert|konrad adenauer|gutenberg|martin luther|simon bolivar|cervantes|san martin|colon|miguel hidalgo|benito juarez|emiliano zapata|martin luther king|washington|lincoln|jefferson|franklin|kennedy|victoria|king george|queen elizabeth|gandhi|nehru|ataturk|cumhuriyet|kosciuszki|mickiewicza|pilsudskiego|sienkiewicza|lenina|gagarina|pushkina|tiradentes|getulio vargas|dom pedro ii|marie curie|picasso|einstein|newton|darwin|churchill|nelson|wellington|napoleon|jeanne d'arc|louis blanc|ledru rollin|camille desmoulins|paul bert|guy moquet|anatole france|alfred de musset|lamartine|george sand|berlioz|debussy|ravel|puccini|rossini|bellini|donizetti|vivaldi|michelangelo|raffaello|tiziano|petrarca|boccaccio|carducci|pascoli|leopardi|manzoni`)
const DATES = words(`xx settembre|iv novembre|xxv aprile|1 maggio|2 giugno|11 novembre|8 mai 1945|14 juillet|4 septembre|5 de mayo|25 de mayo|9 de julio|16 de septiembre|1 maja|3 maja|15 de novembro|7 de setembro|25 de abril`)
const FRENCH = words(`la gare|l'eglise|la republique|la liberte|la paix|la mairie|l'ecole|le chateau|la fontaine|les lilas|les roses|le moulin|la victoire|les ecoles|la poste|l'hopital|le port|la plage|les champs|le stade|la foret|les acacias|les tilleuls|le marche|la prairie|la chapelle`)
const ITALIAN = words(`roma|milano|torino|della repubblica|della liberta|delle rose|dei mille|del popolo|della stazione|dei pini|del mare|della pace|san marco|san francesco|santa maria|san pietro|sant'antonio|delle acacie|del lavoro|dell'industria|nazionale|provinciale|principale`)
const GERMAN = words(`haupt|bahnhof|schul|garten|dorf|kirch|berg|wald|ring|linden|birken|wiesen|muhlen|post|markt|rosen|tal|feld|see|burg|schloss|friedrich|wilhelm|goethe|schiller|industrie|ahorn|eichen|buchen|bach|sonnen|neue|alte`)
const SPANISH = words(`mayor|real|la constitucion|la independencia|la libertad|san juan|san jose|santa maria|el sol|la paz|los pinos|las flores|la iglesia|la estacion|insurgentes|reforma|revolucion|espana|portugal|principal|nueva|del carmen|el prado|la playa`)
const ENGLISH = words(`main|high|church|station|park|oak|maple|elm|cedar|pine|mill|school|lake|hill|river|spring|market|king|queen|north|south|west 4th|east 21st|5th|42nd|2nd|broad|bridge|green|sunset|highland|forest|college|union|walnut|chestnut|railroad|center|meadow|ridge|victoria|albert|george|grove|manor|orchard`)
const SLAVIC = words(`dworcowa|szkolna|polna|lesna|ogrodowa|koscielna|krotka|dluga|lipowa|sloneczna|nadrazni|skolni|hlavni|zahradni|namesti miru|stefanikova|masarykova|central'na|shkil'na|sadova|sovetskaya|tsentral'naya|molodezhnaya|zelena|petofi sandor|kossuth lajos|rakoczi|fo|unirii|libertatii|mihai eminescu|stefan cel mare`)

const STYLES: Style[] = [
  { countries: ["FR", "FR", "FR", "BE", "CH", "CA", "SN", "CI", "MA", "TN", "DZ"], names: FRENCH, postcode: ["#####"],
    streets: words("rue de @|rue @|rue du @|avenue @|avenue de @|av @|av. du @|boulevard @|bd @|blvd de @|place @|place de @|chemin de @|chemin des @|impasse @|allee des @|allee @|quai @|route de @|r. @|square @|passage @|cours @|rue des @|rue d'@"),
    shapes: ["N S C", "N S P C", "S C", "N, S, P C", "N bis S C", "S P C", "N S, C", "S C P", "C S", "C N S", "N S a C", "N S C K", "S, C, K", "N S PC", "S N C"] },
  { countries: ["IT"], names: ITALIAN, postcode: ["#####"],
    streets: words("via @|via @|via @|viale @|piazza @|corso @|largo @|vicolo @|piazzale @|strada @|lungomare @|contrada @|via g. @|via san @|salita @"),
    shapes: ["S N C", "S, N C", "S N P C", "S C", "S N - P C", "S N, C", "C S N", "S N P C K", "S C K", "P C S", "S P C", "S N/N C", "C, S N"] },
  { countries: ["DE", "DE", "DE", "AT", "CH"], names: GERMAN, postcode: ["#####", "#####", "####"],
    streets: words("@strasse|@straße|@str.|@str|@weg|@platz|@allee|@gasse|@ring|am @|an der @|@ damm|@-strasse|@ straße|in der @"),
    shapes: ["S N P C", "S N, P C", "S C", "S N C", "C S", "C, S N", "P C S N", "S N a, P C", "S N C K"] },
  { countries: ["ES", "MX", "AR", "CO", "PE", "CL", "VE", "EC", "GT", "CU", "BO", "DO", "HN", "PY", "SV", "NI", "CR", "PA", "UY"], names: SPANISH, postcode: ["#####", "####"],
    streets: words("calle @|calle de @|c/ @|c. @|avenida @|avda @|av. @|av @|plaza @|plaza de @|paseo de @|carrera ##|calle ## #|camino de @|carretera de @|ronda @|blvd. @"),
    shapes: ["S N C", "S, N, C", "S N, P C", "S C", "S N P C", "C S N", "S #N C", "S N C K", "S N, C, K"] },
  { countries: ["BR", "BR", "PT", "AO", "MZ"], names: SPANISH, postcode: ["#####-###", "####-###"],
    streets: words("rua @|rua @|r. @|avenida @|av. @|av @|travessa @|praca @|largo @|alameda @|estrada de @|rodovia @"),
    shapes: ["S N C", "S, N, C", "S N - C", "S C", "S, N - C - K", "S N P C", "C S"] },
  { countries: ["US", "US", "US", "GB", "GB", "CA", "AU", "NZ", "IE", "ZA", "IN", "NG", "KE", "PH"], names: ENGLISH, postcode: ["#####", "#####", "A## #AA", "####", "A#A #A#", "AA# #AA"],
    streets: words("@ street|@ st|@ st.|@ road|@ rd|@ avenue|@ ave|@ lane|@ ln|@ drive|@ dr|@ way|@ court|@ close|@ blvd|@ boulevard|@ place|@ highway|the @|@ square|@ terrace|@ crescent"),
    shapes: ["N S C", "N S, C", "S C", "N S, C, P", "N S C P", "N S, C, K", "S, C", "N S C K", "apt N, N S, C", "S N C", "N S, C, R", "N S C R", "N S, C, R P", "N S, C R P"] },
  { countries: ["PL", "CZ", "SK", "HU", "RO", "UA", "RU", "BG", "RS", "HR", "SI", "BY", "LT", "LV", "MD"], names: SLAVIC, postcode: ["##-###", "### ##", "####", "######"],
    streets: words("ul. @|ul. @|ulica @|ul @|al. @|@|plac @|@ ulice|ulitsa @|prospekt @|str. @|strada @|bulevardul @|@ utca|@ u.|@ ut|nam. @|vul. @"),
    shapes: ["S N C", "S N, C", "S N, P C", "S C", "C, S N", "C S N", "S N P C", "S N C K"] },
  { countries: ["NL", "NL", "BE", "SE", "DK", "NO", "FI"], names: words(`kerk|school|dorps|molen|station|markt|haven|julia|wilhelmina|beatrix|nieuw|ooster|wester|kungs|drottning|stor|jarnvags|skol|kyrko|vester|norre|aleksanterin|mannerheimin|koulu|asema|ranta`), postcode: ["#### AA", "####", "### ##", "#####"],
    streets: words("@straat|@straat|@laan|@weg|@plein|@gracht|@dijk|@gatan|@vagen|@gade|@vej|@gate|@veien|@katu|@tie"),
    shapes: ["S N C", "S N, C", "S N, P C", "S C", "S N P C", "C S N", "S N C K"] },
  { countries: ["TR", "TR", "AZ", "ID", "MY", "VN", "TH", "PH"], names: words(`ataturk|cumhuriyet|inonu|istiklal|gazi|fatih|mevlana|barbaros|sudirman|thamrin|merdeka|diponegoro|ahmad yani|gajah mada|nguyen hue|le loi|tran hung dao|hai ba trung|sukhumvit|rizal|mabini`), postcode: ["#####", "######"],
    streets: words("@ caddesi|@ cad.|@ sokak|@ sk.|@ mah.|@ bulvari|jalan @|jl. @|jl @|duong @|@ road|@ street|soi @"),
    shapes: ["S N C", "S no:N C", "S N, C", "S C", "S N P C", "C S N", "S, C, K"] },
]
const NEAR = words(`plan|plan de|carte|horaire|horaires|meteo|hotel|hotels|hotel a|restaurant|pharmacie|mairie de|gare de|gare|aeroport|mondial relay|carrefour|leclerc|cinema|piscine|location|appartement|maison a vendre|code postal|weather|weather in|weather forecast|hotels in|hotels near|flights to|cheap flights|things to do in|restaurants in|map of|map|airport|train station|population of|directions to|university of|jobs in|houses for sale in|pizza|cafe|museum|hospital|news|time in|zip code|wetter|wetter in|stadtplan|hauptbahnhof|flughafen|ferienwohnung|hotel in|apotheke|zahnarzt|stadt|gemeinde|landkreis|mapa|mapa de|hoteles en|tiempo en|clima|vuelos a|ayuntamiento de|aeropuerto|farmacia|previsao do tempo|hotel em|prefeitura de|meteo a|comune di|stazione di|stazione|ristorante|agriturismo|farmacia a|mappa|cap|pogoda|urzad miasta|dworzec|noclegi|pocasi|weer|gemeente|treinstation|vader|hava durumu|otel|cuaca|city of|town of|village of|downtown|near|greater|old town|centre|center|in|a|to|from|live in|visit|trip to`)
const AFTER = words(`plan|carte|meteo|hotel|hotels|pharmacie|restaurant|centre ville|gare|aeroport|code postal|weather|map|airport|station|train station|hotels|flights|restaurants|city|city centre|downtown|area|university|hospital|jobs|news|time|zip code|population|tourism|wetter|hauptbahnhof|hbf|stadtplan|flughafen|zentrum|innenstadt|mapa|centro|clima|aeropuerto|tiempo|stazione|mappa|pogoda|weer|centrum|1er|2e|3eme|11e|14eme|ier arrondissement|cedex|cedex 09|nord|sud|north|south|old town|weather tomorrow|new hotel`)
const BUSINESS = words(`mondial relay|icf|pharmacie centrale|hotel ibis|hotel de france|boulangerie|garage renault|mcdonalds|starbucks|lidl|aldi|carrefour market|la poste|credit agricole|bar sport|farmacia comunale|pizzeria da mario|sparkasse|edeka|rewe|autohaus|zara|ikea|decathlon|esso|shell|walmart|target|home depot|holiday inn|hilton|best western|cafe central|st mary's church|town hall|primary school|dr. med.|studio legale|horaire|plan|maps|itineraire|direction`)

const COUNTRY_LANGUAGES = ["en", "en", "en", "fr", "de", "es", "it", "pt", "nl", "pl", "ru", "tr", "sv", "cs", "ja", "zh", "ar"].map((l) => new Intl.DisplayNames(l, { type: "region" }))

/** Errands in other scripts; @ is the place. */
const FOREIGN: [RegExp, string[], string[]][] = [
  [/\p{Script=Cyrillic}/u, words(`погода @|погода в @|карта @|@ карта|гостиницы @|отель @|г. @|город @|@ аэропорт|ул. ленина 5, @|улица мира 12 @|@, ул. пушкина, 7|вул. шевченка 12, @|м. @|@ вокзал|аптека @|работа @|район @`), ["ru", "ru", "uk", "bg"]],
  [/\p{Script=Han}/u, words(`@天气|@市|@酒店|@地图|@机场|@大学|@火车站|@ 天气|@の天気|@駅|@ ホテル|@県|@區`), ["zh", "zh", "ja"]],
  [/\p{Script=Katakana}|\p{Script=Hiragana}/u, words(`@ 天気|@の天気|@ ホテル|@駅|@ 地図|@空港|@市`), ["ja"]],
  [/\p{Script=Hangul}/u, words(`@ 날씨|@ 호텔|@시|@ 지도|@ 공항|@역|@ 맛집`), ["ko"]],
  [/\p{Script=Arabic}/u, words(`طقس @|فندق @|خريطة @|مدينة @|مطار @|@ شارع الملك|آب و هوای @|هتل @|شهر @|نقشه @`), ["ar", "ar", "fa"]],
  [/\p{Script=Greek}/u, words(`καιρός @|ξενοδοχείο @|χάρτης @|δήμος @|@ αεροδρόμιο`), ["el"]],
  [/\p{Script=Hebrew}/u, words(`מזג אוויר @|מלון @|מפה @|העיר @`), ["he"]],
  [/\p{Script=Devanagari}/u, words(`@ मौसम|@ होटल|@ शहर|@ जिला|@ रेलवे स्टेशन`), ["hi"]],
  [/\p{Script=Thai}/u, words(`โรงแรม @|อากาศ @|แผนที่ @|สนามบิน @`), ["th"]],
]
const namesIn = new Map<string, Intl.DisplayNames>()
const countryIn = (language: string, country: string) => (namesIn.get(language) ?? namesIn.set(language, new Intl.DisplayNames(language, { type: "region" })).get(language)!).of(country)!

/** "Мюнхен, Германия": another name and its country, in a language that writes that way. */
export function hintedAlias(alias: string, country: string, next: () => number) {
  const languages = FOREIGN.find(([script]) => script.test(alias))?.[2] ?? ["en", "en", "fr", "de", "es", "it", "pt", "nl", "pl", "sv", "tr", "cs"]
  return `${alias}, ${countryIn(languages[Math.floor(next() * languages.length)], country)}`
}

/**
 * `owner` finds the most populous place with a name, in one country or the whole world. `others` lists the training names a
 * place has besides its own: people write "Roma" on a letter, not "Rome".
 */
export function longSearches(places: Place[], others: Map<number, string[]>, invented: string[], owner: (text: string, country?: string) => number | undefined, count: number, next: () => number) {
  const pick = <T>(items: T[]): T => items[Math.floor(next() * items.length)]
  const chance = (p: number) => next() < p
  const byCountry = Map.groupBy(places.keys(), (i) => places[i].country)
  const drawers = new Map([...byCountry].map(([country, members]) => [country, drawer(members)]))
  const anywhere = drawer([...places.keys()])

  function drawer(members: number[]) {
    let sum = 0
    const cumulative = members.map((i) => (sum += (places[i].population + 100) ** 0.6))
    return () => {
      const target = next() * sum
      let low = 0
      for (let high = members.length - 1; low < high; ) {
        const middle = (low + high) >> 1
        if (cumulative[middle] < target) low = middle + 1
        else high = middle
      }
      return members[low]
    }
  }
  const fill = (pattern: string) => pattern.replace(/[#A]/g, (c) => (c === "#" ? String(Math.floor(next() * 10)) : String.fromCharCode(65 + Math.floor(next() * 26))))
  const number = () => String(1 + Math.floor((chance(0.8) ? 120 : 9000) * next() ** 1.5))
  const nameOf = (place: number, latin: boolean) => {
    const aliases = chance(0.4) ? (others.get(place) ?? []).filter((a) => !latin || /^[\p{Script=Latin}\p{M}\P{L}]+$/u.test(a)) : []
    return aliases.length ? pick(aliases) : chance(0.5) ? places[place].name : places[place].ascii
  }
  const cased = (text: string) => (chance(0.7) ? text.toLowerCase() : text)

  function street(style: Style, country: string) {
    const r = next()
    const name = r < 0.3 ? pick(style.names) : r < 0.55 ? pick(PEOPLE) : r < 0.6 ? pick(DATES) : r < 0.75 ? pick(invented) : r < 0.92 ? places[drawers.get(country)!()].name : places[anywhere()].name
    return pick(style.streets).replace("@", name).replace(/#+/g, fill)
  }

  function address(): { text: string; place: number } | undefined {
    const style = pick(STYLES)
    const country = pick(style.countries)
    const drawn = drawers.get(country)?.()
    if (drawn === undefined) return
    const place = places[drawn]
    const name = nameOf(drawn, true)
    const region = place.country === "US" ? place.region : place.regionName
    const shape = pick(style.shapes)
    // The street's language names the country, so the city only has to be the largest of its name there.
    if (owner(name, country) !== drawn && !shape.includes("R")) return
    let text = shape
      .replace(/PC|[NSPCKR](?![a-z:])/g, (slot) => {
        if (slot === "N") return `\u0001${number()}\u0001`
        if (slot === "S") return `\u0001${street(style, country)}\u0001`
        if (slot === "P") return `\u0001${fill(pick(style.postcode))}\u0001`
        if (slot === "K") return `\u0001${pick(COUNTRY_LANGUAGES).of(country)}\u0001`
        if (slot === "R") return `\u0001${region}\u0001`
        return `${slot === "PC" ? fill(pick(style.postcode)) : ""}\u0001${name}\u0001`
      })
      .replaceAll("\u0001", "")
    if (chance(0.12)) text = `${chance(0.5) ? pick(BUSINESS) : pick(invented)}${chance(0.2) ? "." : ""} ${text}`
    if (chance(0.03)) text = `${text} ${pick(BUSINESS)}`
    return { text, place: drawn }
  }

  function errand(): { text: string; place: number } | undefined {
    const drawn = anywhere()
    const place = places[drawn]
    const name = nameOf(drawn, false)
    if (owner(name) !== drawn) return
    const foreign = FOREIGN.find(([script]) => script.test(name))
    if (foreign) return { text: pick(foreign[1]).replace("@", name), place: drawn }
    const r = next()
    let text = r < 0.55 ? `${pick(NEAR)} ${name}` : r < 0.85 ? `${name} ${pick(AFTER)}` : `${pick(BUSINESS)} ${name}`
    if (chance(0.15)) text += `${pick([" ", ", "])}${pick(COUNTRY_LANGUAGES).of(place.country)}`
    return { text, place: drawn }
  }

  const rows: { text: string; place: number }[] = []
  while (rows.length < count) {
    const row = chance(0.68) ? address() : errand()
    if (row && [...row.text].length <= 64) rows.push({ ...row, text: cased(row.text) })
  }
  return rows
}

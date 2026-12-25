import { Forms, type Slips } from "./forms.ts"
import type { Kernel } from "./kernel.ts"
import { abbreviate, fold, romanise, spell, type ReadHan } from "./text.ts"

const set = (words: string) => new Set(words.split(" "))

/** Words around a place name that say nothing about which place it is. */
export const FILLER = set(
  "city of in at near by to from the and area downtown central center centre town village township district suburb municipality metro metropolitan greater inner region county province state country " +
    "map maps plan plans mappa cartina carta karte stadtplan stadt gemeinde kreis landkreis bei nahe ville commune centro citta comune ciudad pueblo provincia cidade municipio gmina miasto " +
    "weather hotel hotels airport station zip zipcode postcode postal code cedex cap horaire horaires restaurant location near me where is",
)
/** Little words inside names and street names. */
export const LINK = set("de du des d la le les l del della dello delle dei degli di da do dos das el los las al van von der den dem am an im zu zur zum y e a au aux en et sur sous saint sainte san santa st ste")
/** Words that start a street name, when it's written "rue de Lille", after the countries where that's how streets are called. */
const STREETS_BY_COUNTRY = {
  "": "avenue av ave blvd boulevard place pl allee square residence villa route esplanade promenade borgo plac al os",
  "FR BE CH LU MC CA GP MQ RE GF YT NC PF MA TN DZ SN CI": "rue bd bld allees chemin impasse quai cours rte passage sentier faubourg fbg lotissement hameau rond voie zac zi",
  "IT CH SM VA": "via viale piazza piazzale piazzetta corso vicolo contrada salita sestiere lungomare",
  "IT CH SM PT BR": "largo",
  "IT CH SM RO MD": "strada",
  "ES AD MX GT SV HN NI CR PA CU DO PR CO VE EC PE BO CL AR UY PY PH GQ": "calle plaza paseo carrer carretera camino",
  "ES AD MX GT SV HN NI CR PA CU DO PR CO VE EC PE BO CL AR UY PY PT BR AO MZ": "avenida",
  "PT BR AO MZ CV ST GW TL": "rua praca travessa estrada",
  "PL HR RS BA SI SK ME MK": "ulica ul aleja osiedle",
  "ID MY SG BN": "jalan jl",
}
export const STREET = new Map(Object.entries(STREETS_BY_COUNTRY).flatMap(([countries, words]) => words.split(" ").map((word) => [word, countries ? set(countries) : undefined] as const)))
/** Words that end a street name, when it's written "West 4th Avenue" or "Hauptstrasse". */
export const STREET_END = set("street st road rd avenue ave av boulevard blvd lane ln drive dr court ct way highway hwy parkway pkwy square sq terrace place pl crescent close strasse str weg platz allee gasse ring damm ufer straat laan plein gatan vagen ulitsa prospekt")
export const isStreetEnd = (word: string) => STREET_END.has(word) || /..(?:strasse|str|weg|platz|gasse|allee|straat|gatan)$/.test(word)

const SPOKEN = "en fr de es it pt nl pl ru uk tr ar fa zh zh-Hant ja ko hi sv da fi cs hu ro el he id vi th".split(" ")
const ISO3 =
  "AFG ALA:AX ALB DZA AS:ASM AND:AD AGO:AO AIA:AI ATA:AQ ATG:AG ARG ARM:AM ABW:AW AUS AUT:AT AZE BHS:BS BHR BGD:BD BRB:BB BLR:BY BEL BLZ:BZ BEN:BJ BMU BTN:BT BOL BIH:BA BWA:BW BRA BRN:BN BGR BFA BDI:BI KHM CMR:CM CAN CPV:CV CYM:KY CAF:CF TCD:TD CHL:CL CHN:CN COL COM:KM COG COD:CD CRI CIV HRV CUB:CU CUW:CW CYP:CY CZE DNK:DK DJI DMA:DM DOM:DO ECU EGY:EG SLV:SV GNQ:GQ ERI EST:EE SWZ:SZ ETH FJI FIN FRA GUF:GF PYF:PF GAB GMB:GM GEO DEU GHA GIB GRC GRL:GL GRD:GD GLP:GP GUM:GU GTM GGY GIN:GN GNB:GW GUY:GY HTI:HT HND:HN HKG:HK HUN:HU ISL:IS IND IDN:ID IRN:IR IRQ:IQ IRL:IE IMN:IM ISR:IL ITA JAM:JM JPN:JP JEY:JE JOR KAZ:KZ KEN KIR:KI PRK:KP KOR:KR KWT:KW KGZ LAO LVA:LV LBN LSO:LS LBR:LR LBY:LY LIE:LI LTU LUX MAC:MO MDG:MG MWI:MW MYS:MY MDV:MV MLI:ML MLT:MT MTQ:MQ MRT:MR MUS:MU MEX:MX MDA MCO:MC MNG:MN MNE:ME MAR:MA MOZ:MZ MMR:MM NAM:NA NPL:NP NLD:NL NCL:NC NZL:NZ NIC:NI NER NGA:NG NOR:NO OMN:OM PAK:PK PSE:PS PAN:PA PNG:PG PRY:PY PER PHL:PH POL:PL PRT:PT PRI:PR QAT REU:RE ROU:RO RUS:RU RWA:RW SAU:SA SEN:SN SRB:RS SYC:SC SLE:SL SGP SVK:SK SVN:SI SOM:SO ZAF:ZA ESP:ES LKA:LK SDN:SD SSD:SS SUR:SR SWE:SE CHE:CH SYR:SY TWN:TW TJK:TJ TZA:TZ THA:TH TLS:TL TGO:TG TON:TO TTO:TT TUN:TN TUR:TR TKM:TM UGA:UG UKR:UA ARE:AE GBR:GB USA:US URY:UY UZB:UZ VUT:VU VEN:VE VNM:VN YEM:YE ZMB ZWE:ZW"
/** Names people use that no standard lists. */
const NICKNAMES =
  "US:america,united states of america,estados unidos,etats unis,u s,u s a,the united states;GB:uk,u k,great britain,britain,england,scotland,wales,northern ireland,grossbritannien;AE:uae,u a e,emirates;NL:holland,the netherlands;KR:korea,south korea,republic of korea,s korea;KP:north korea,n korea,dprk;" +
  "CZ:czech republic,czechia;DE:ger,brd;ES:sp;TR:turkey,turkiye;ZA:rsa,south africa;CN:prc,mainland china;RU:russian federation;CD:drc,dr congo,congo kinshasa,democratic republic of the congo;CG:congo,republic of the congo;CI:ivory coast,cote divoire;MM:burma,myanmar;SZ:swaziland;MK:macedonia;" +
  "CV:cape verde;TL:east timor;VA:vatican,vatican city;PS:palestine;BA:bosnia,bosnia and herzegovina;IE:eire,republic of ireland;CH:schweiz,suisse,svizzera;IN:bharat;LK:sri lanka,ceylon;TW:republic of china;NZ:aotearoa;PH:the philippines,phils;SA:ksa;VN:viet nam;LA:lao;IR:persia;SY:syrian arab republic;MD:republic of moldova"
/** States and provinces that go by letters GeoNames doesn't use, and regions by the names their residents use. */
const LOCAL_REGIONS =
  "CA:alberta=ab,british columbia=bc,manitoba=mb,new brunswick=nb,newfoundland and labrador=nl/newfoundland/labrador,nova scotia=ns,ontario=on/ont,prince edward island=pe/pei,quebec=qc/que/pq,saskatchewan=sk/sask;" +
  "AU:new south wales=nsw,victoria=vic,queensland=qld,south australia=sa,western australia=wa,tasmania=tas,northern territory=nt,australian capital territory=act;" +
  "US:california=calif/cali,massachusetts=mass,florida=fla,pennsylvania=penn/penna,connecticut=conn,washington=wash,minnesota=minn,wisconsin=wis,michigan=mich,tennessee=tenn,arizona=ariz,illinois=ill,indiana=ind,oregon=ore,colorado=colo,texas=tex,alabama=ala,virginia=va,georgia=ga;" +
  "BR:sao paulo=sp,rio de janeiro=rj,minas gerais=mg,bahia=ba,parana=pr,rio grande do sul=rs,santa catarina=sc,pernambuco=pe,ceara=ce,goias=go,federal district=df/distrito federal;" +
  "MX:mexico city=cdmx/df,jalisco=jal,nuevo leon=nl;DE:bavaria=bayern/by,baden wurttemberg=bw/baden wuerttemberg,hesse=hessen,saxony=sachsen,lower saxony=niedersachsen,saxony anhalt=sachsen anhalt,thuringia=thuringen/thueringen,north rhine westphalia=nordrhein westfalen/nrw,rheinland pfalz=rhineland palatinate;" +
  "AT:lower austria=niederosterreich/niederoesterreich,upper austria=oberosterreich/oberoesterreich,styria=steiermark,tyrol=tirol,carinthia=karnten/kaernten,vienna=wien;" +
  "IT:lombardy=lombardia,tuscany=toscana,piedmont=piemonte,sicily=sicilia,sardinia=sardegna,apulia=puglia,the marches=marche,aosta valley=valle d aosta,trentino alto adige=sudtirol/south tyrol;" +
  "FR:brittany=bretagne,normandy=normandie,corsica=corse,new aquitaine=nouvelle aquitaine,ile de france=idf,provence alpes cote d azur=paca/provence,bourgogne franche comte=bourgogne/burgundy,grand est=alsace/lorraine/champagne,auvergne rhone alpes=auvergne/rhone alpes,occitanie=languedoc;" +
  "ES:catalonia=cataluna/catalunya,andalusia=andalucia,basque country=pais vasco/euskadi,castille and leon=castilla y leon/castile and leon,castille la mancha=castilla la mancha,valencia=comunidad valenciana,balearic islands=islas baleares/baleares/mallorca,canary islands=canarias/islas canarias,navarre=navarra;" +
  "CH:geneva=geneve/genf,zurich=zuerich;BE:flanders=vlaanderen,wallonia=wallonie;NL:north holland=noord holland,south holland=zuid holland,north brabant=noord brabant"

const GENERIC =
  / (?:province|department|state|region|voivodeship|oblast|county|district|governorate|prefecture|republic|municipality|parish|canton|city|territory|division|raion|rayon|departamento|kray|krai|sheng|emirate|atoll|island|islands)$|^(?:state of|province of|departamento de|departamento del|region of|region de|canton of|canton de|republic of|federal state of|muhafazat|wilaya de|al|department of) /

/** What a hint like "TX", "Bayern" or "Vietnam" can mean: region numbers, and countries as numbers after the last region. */
export type Hints = Map<string, Set<number>>

export function openHints(regions: { country: string; code: string; name: string }[], countries: string[], readHan: ReadHan) {
  const hints: Hints = new Map()
  const add = (text: string, meaning: number) => {
    if (!text) return
    const same = hints.get(text)
    if (same) same.add(meaning)
    else hints.set(text, new Set([meaning]))
  }
  const countryAt = new Map(countries.map((c, i) => [c, regions.length + i]))
  const addCountry = (text: string, country: string | undefined) => {
    const meaning = countryAt.get(country!)
    if (meaning !== undefined) add(text, meaning)
  }
  const byName = new Map<string, number>()
  regions.forEach(({ country, code, name }, r) => {
    const key = fold(name)
    byName.set(`${country} ${key}`, r)
    if (/^[A-Z]+$/.test(code)) add(code.toLowerCase(), r)
    for (const text of [key, key.replace(GENERIC, ""), abbreviate(key), fold(name, true)]) add(text, r)
  })
  for (const group of LOCAL_REGIONS.split(";"))
    for (const pair of group.slice(3).split(",")) {
      const [name, others] = pair.split("=")
      const r = byName.get(`${group.slice(0, 2)} ${name}`)
      if (r !== undefined) for (const other of others.split("/")) add(other, r)
    }
  for (const country of countries) addCountry(country.toLowerCase(), country)
  for (const pair of ISO3.split(" ")) {
    const [a, b] = pair.split(":")
    if (b) addCountry((a.length === 3 ? a : b).toLowerCase(), a.length === 3 ? b : a)
    else addCountry(a.toLowerCase(), a.slice(0, 2))
  }
  for (const group of NICKNAMES.split(";")) for (const name of group.slice(3).split(",")) addCountry(name, group.slice(0, 2))
  for (const language of SPOKEN) {
    const names = new Intl.DisplayNames(language, { type: "region" })
    for (const country of countries) {
      const name = names.of(country) ?? ""
      if (name !== country) for (const text of new Set([romanise(name, readHan), fold(name, true)])) if (/^[a-z ]{3,}$/.test(text)) addCountry(text, country)
    }
  }
  return hints
}

/** Finds text that isn't in the hints but is a slip or two from something that is. */
export function indexHints(hints: Hints, kernel: Kernel) {
  const keys = [...hints.keys()].filter((key) => key.length >= 5)
  const codes = new Uint8Array(keys.length * 64)
  const starts = new Uint32Array(keys.length + 1)
  keys.forEach((key, i) => (starts[i + 1] = starts[i] + spell(key, codes.subarray(starts[i], starts[i] + 64))))
  const names = { codes, starts, places: Uint32Array.from(keys.keys()), tolls: new Uint8Array(keys.length), count: keys.length }
  const forms = new Forms(kernel, names, new Uint8Array(), new Uint8Array(keys.length), 0)
  return (text: string, slips: Slips) => forms.search(text, slips, 3, 12).map(([position, nats]) => ({ means: hints.get(keys[forms.owner(position)])!, nats }))
}

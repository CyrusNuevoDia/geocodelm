import type { Rewrite } from "../../engine/rules.ts"

/**
 * What people in Latin America, the Caribbean, Spain and Portugal write around and instead of a place's name. For folded text: no accents, lower case,
 * full stops gone, and a comma for every comma, slash and bracket. The forms are those of the postal services and mapping agencies, and everyday usage.
 */

/** "long: short short" on every line. A form that means something else in an address isn't here ("pte" is poniente, "pe" is Pernambuco). */
const short = (text: string): Rewrite[] => text.trim().split("\n").map((line) => {
  const [long, forms] = line.trim().split(": ")
  return [`\\b(?:${forms.replaceAll(" ", "|").replaceAll("_", " ")})\\b`, long]
})

/** For names and searches alike: the lists hold "Cnel. Bogado" and "Sta. Rosa" too. */
export const SHORT_ES = short(`
  santa: sta snta
  santo: sto snto
  ciudad: cd cdad
  puerto: pto
  general: gral gnral gnal
  coronel: cnel crnel crnl
  capitan: cptn cap
  teniente: tte tnte
  sargento: sgto
  comandante: cmdte cmte comdte cmdt
  mariscal: mcal
  almirante: alte
  brigadier: brig
  presidente: pdte pte_(?=[a-z]{4}) presid
  gobernador: gob gdor
  ingeniero: ing
  doctor: dr
  doctora: dra
  licenciado: lic
  profesor: prof profr
  monsenor: mons
  presbitero: pbro
  nuestra senora: ntra_sra ntra_senora nra_sra nra_senora nstra_sra
  senora: sra
  senor: sr
  francisco: fco fcco
  maria: ma
  guadalupe: gpe gdlpe
  gonzalez: glez gzlez gzz
  rodriguez: rguez rdguez rdz
  hernandez: hdez hdz
  martinez: mtz mtnez
  fernandez: fdez fdz
  gutierrez: gtz gtez
  santo domingo: santo_dgo sto_dgo sto_domgo
  hacienda: hda hcda
  rancheria: ria rcheria
  rancho: rcho
  estacion: estac
  fraccionamiento: fracc frac fraccto
  urbanizacion: urb urbaniz
  arquitecto: arq
  punta: pta
  villa: vlla
  monte: mte
  san francisco: san_fco s_fco sn_fco
  san: sn`)

export const SHORT_PT = short(`
  santa: sta
  santo: sto
  coronel: cel
  capitao: cap
  general: gal gen
  marechal: mal
  tenente: ten
  almirante: alm
  brigadeiro: brig
  governador: gov
  presidente: pres
  senador: sen
  engenheiro: eng
  doutor: dr
  doutora: dra
  professor: prof
  professora: profa
  monsenhor: mons
  conselheiro: cons
  visconde: visc
  nossa senhora: n_sra n_s n_senhora nsa_sra nsa_senhora ns nossa_sra nsra n_snra
  senhora: sra snra
  senhor: sr snr
  jardim: jd jrd jdim
  parque: pq pque prq
  vila: vl
  conjunto: conj cj
  residencial: resid
  balneario: baln
  fazenda: faz
  cachoeira: cach
  ribeirao: rib
  cidade: cid
  quinta: qta
  monte: mte
  porto: pto`)

/** For searches alone: marks of an address that would be read as names, and what only a hurried writer shortens. */
export const SEARCH_ES: Rewrite[] = [
  ["\\bs,n\\b|\\bs n(?=,|$)", ","],
  ["(^|,)c,(?=[a-z])", "$1calle "],
  ["\\bc,(?=\\d)", "calle "],
  ["\\bs (?=[a-z]{3})", "san "],
]
export const SEARCH_PT: Rewrite[] = [["\\bs,n\\b|\\bs n(?=,|$)", ","], ["\\bs (?=[a-z]{3})", "sao "], ["\\br (?=[a-z]{2}|\\d)", "rua "]]
export const SEARCH_EN: Rewrite[] = [["\\bst\\b(?= [a-z])", "saint"], ["\\bmt\\b", "mount"], ["\\bft\\b", "fort"], ["\\bpt\\b(?= [a-z])", "point"], ["\\bp o box\\b|\\bpo box\\b", ","]]
export const SEARCH_FR: Rewrite[] = [["\\bst\\b(?= [a-z])", "saint"], ["\\bste\\b(?= [a-z])", "sainte"], ["\\bb p \\d+|\\bbp \\d+", ","]]

const STREET = "calle|cll|cl|av|ave|avda|avenida|blvd|boulevard|bulevar|jr|jiron|psje|pje|pasaje|rua|travessa|tv|praceta|azinhaga|calcada|callejon|diseminados?"
/** Street words that towns are named with too: Calzada de Calatrava, Rio Largo, Plaza Huincul. */
const EITHER = "calz|calzada|carrera|cra|kra|paseo|pso|camino|cno|cerrada|privada|prolongacion|prol|diag|diagonal|transversal|ronda|glorieta|travesia|rambla|plaza|pza|urbanizacion|alameda|praca|pc|pca|largo|lgo|lg|estrada|estr|passagem|beco|ladeira|caminho|viela|servidao|via|r"
/** Streets go before the search for places begins, because they're named after towns, saints and dates. A number of five digits is a postcode, and a town may stand before it. */
export const HOUSES: Rewrite[] = [
  [`^(?:${STREET}|${EITHER}|ruta|rodovia|rod|carretera|ctra)\\b(?: [^,]*)?[ ,]\\d{1,4}[a-z]?,(?=[a-z]|\\d{5}\\b)`, ""], // a whole address line, so that the town after it starts the search
  [`\\b(?:${STREET}|${EITHER}) (?:del? )?\\d{1,2} de [a-z]+`, ","],
  [`\\b(?:${STREET}) [^,\\d]+(?=,?\\d{1,4}\\b(?! \\d{3}\\b))`, ","],
  [`(?<=^|,|\\d )(?:${EITHER}) [^,\\d]+(?=,?\\d{1,3}\\b(?! \\d{3}\\b))`, ","],
]
/** "Sarandí 131, Rocha": what stands before a house number is a street, even without a word for it. How long a number can be depends on the postcodes. */
const house = (digits: string): Rewrite[] => [[`^(?:\\d{1,2} de )?[^,\\d]+ (?:${digits})[a-z]?(?:,| (?!(?:de|del|km)\\b))(?=[a-z]{3})`, ""], [`^(?:\\d{1,2} de )?[^,\\d]+ (?:${digits}),(?=\\d)`, ""]]
/** Where postcodes have five digits or villages have numbers, only with a comma after it: "Reforma 222, Ciudad de México". */
const NUMBERED = "zona|sector|seccion|poblado|colonia|col|ejido|barrio|fraccionamiento|campo|km|kilometro|distrito|vereda|parcela|poligono|nucleo|etapa|cp|c p"
const LISTED: Rewrite[] = [[`^(?!(?:${NUMBERED})\\b)(?:\\d{1,2} de )?[^,\\d]+ \\d{1,4}[a-z]?,(?=[a-z]|\\d{5}\\b)`, ""]]
/** "Ciudad de" is a kind of place, which would leave the country's name. */
export const CAPITALS: Rewrite[] = [["^ciudad de (mexico|guatemala|panama)(?=[ ,]|$)", "$1 city"]]
export const BARE_STREETS: Record<string, Rewrite[]> = { MX: LISTED, ES: LISTED, PE: LISTED, BO: LISTED, UY: house("\\d{1,4}"), CL: house("\\d{1,5}"), AR: house("\\d{1,3}|\\d{4}(?=,)") }

const words = (text: string) => text.trim().split(/\s*,\s*/)

/** What sort of place or area it is, in front of a name or behind it. */
export const GENERIC_ES = words(
  "municipio, municipio de, mpio, mpio de, mun, mun de, municipalidad de, alcaldia, alcaldia de, delegacion, ayuntamiento de, distrito, distrito de, dist, dist de, departamento, departamento de, departamento del, depto, depto de, dpto, dpto de, " +
  "provincia, provincia de, provincia del, prov, prov de, prov del, pcia, pcia de, pcia del, region, region de, region del, region de la, estado, estado de, edo, edo de, partido, partido de, pdo, canton, canton de, parroquia, parroquia de, " +
  "colonia, col, ejido, barrio, bo, localidad, localidad de, loc, comuna, comuna de, corregimiento, corregimiento de, cgto, vereda, vda, caserio, caserio de, centro poblado, centro poblado de, c p, ccpp, cc pp, anexo, sector, " +
  "comunidad, comunidad de, aldea, aldea de, pueblo, pueblo de, ciudad, ciudad de, urbanizacion, fraccionamiento, rancheria, rancho, asentamiento humano, aa hh, a h, pueblo joven, reparto, residencial, conjunto, paraje, concello de, concejo de, comarca, comarca de",
)
export const GENERIC_PT = words(
  "municipio, municipio de, municipio do, municipio da, mun de, prefeitura municipal, prefeitura municipal de, prefeitura municipal do, prefeitura municipal da, prefeitura de, prefeitura do, prefeitura da, pref mun de, camara municipal de, camara municipal do, camara municipal da, " +
  "junta de freguesia de, junta de freguesia do, junta de freguesia da, distrito, distrito de, distrito do, distrito da, estado, estado de, estado do, estado da, freguesia, freguesia de, concelho, concelho de, concelho do, concelho da, conc de, " +
  "bairro, b, povoado, povoado de, comunidade, localidade, lugar, lugar de, aldeia, aldeia de, cidade, cidade de, cidade do, cidade da, vila, vila de, setor, loteamento, conjunto, nucleo, regiao, regiao de, provincia de",
)
export const GENERIC_EN = words("parish, parish of, city, city of, town, village, district, island, isle, island of, settlement, county")
export const GENERIC_FR = words("commune, commune de, ville, ville de, departement, departement de, section, section communale, arrondissement, quartier, bourg, bourg de, ile, ile de")

export const STREETS = {
  es: words("calle, cll, cl, calz, calzada, av, ave, avda, avenida, blvd, boulevard, bulevar, jr, jiron, psje, pje, pasaje, cra, kra, crr, carrera, carr, carretera, autopista, diag, diagonal, diseminado, diseminados, transv, transversal, cda, cerrada, privada, priv, prolongacion, prol, paseo, pso, camino, cno, ruta, callejon, andador, circuito, eje, periferico, libramiento, malecon, ronda, glorieta, travesia, rambla, plaza, pza, plza, alameda, costanera, esq, esquina, entre"),
  pt: words("rua, av, avda, avenida, travessa, tv, alameda, praca, pc, pca, largo, lgo, lg, passagem, viela, servidao, estrada, estr, rodovia, rod, beco, ladeira, quadra, praceta, calcada, escadinhas, azinhaga, caminho, rotunda"),
  fr: words("rue, avenue, av, bd, boulevard, chemin, ch, route, rte, impasse, allee, residence, lotissement"),
  en: { before: [] as string[], after: words("street, st, road, rd, avenue, ave, drive, dr, highway, hwy, lane, ln, boulevard, blvd, close, crescent, terrace, gap") },
  nl: { before: [] as string[], after: words("straat, weg, laan, kaya") },
}

export const NOISE = words(
  "no, num, numero, nro, nr, sn, int, interior, ext, exterior, piso, pso, apto, apt, apartamento, apartado, apdo, aptdo, oficina, ofic, local, lote, lt, mz, mza, manzana, mzna, casa, torre, bloque, blq, edificio, edif, edf, km, codigo postal, cep, po box, casilla, casillero, " +
  "tel, telefono, telefone, cel, nit, cuit, rfc, bloco, bl, sala, andar, loja, fundos, aeropuerto, aeropuerto internacional, aeropuerto de, aeroporto, aeroporto de, aeroporto internacional, airport, international airport, international, intl, aerodromo, airfield, air base, base aerea, field, airstrip",
)

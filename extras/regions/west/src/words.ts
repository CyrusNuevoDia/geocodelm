import { plain } from "./letters.ts"

/**
 * Words that say what sort of area a name is, without accents, and the countries that use them. They're only read as such in front of a
 * name or behind it, and "*" is for words that say nothing about the country.
 */
const AREA_WORDS: Record<string, string> = {
  "*": "region|provincia|province|prov|departamento|department|departement|depto|dep|dept|dpto|estado|state|distrito|district|county|metropolitan city|provincia autonoma|autonomous province",
  MX: "edo|mpio|municipio|mun", AR: "pcia|partido", CO: "municipio", CL: "comuna", CR: "canton", EC: "canton|parroquia", VE: "edo|municipio", CU: "municipio",
  IT: "citta metropolitana|libero consorzio comunale", IE: "co", PL: "pow|powiat|gm|gmina|woj|wojewodztwo", CZ: "okr|okres|kraj", SK: "okr|okres|kraj", AT: "bez|bezirk|politischer bezirk", DE: "lkr|kreis|landkreis|regierungsbezirk",
  HU: "megye|jaras|varmegye", RO: "jud|judet|judetul", LV: "nov|novads|pag|pagasts", EE: "maakond|vald", LT: "raj|apskr|sav|rajonas|r sav|rajono savivaldybe|apskritis", SE: "lan|kommun", NO: "fylke|kommune", DK: "kommune", FI: "kunta|maakunta",
  HR: "zupanija|opcina", BA: "kanton|opcina", RS: "okrug|opstina", NL: "gem|gemeente|provincie", BE: "provincie|arr", AL: "bashkia|rrethi|qarku|qark", PT: "concelho", CH: "kanton|cantone|kt",
  BY: "oblast|obl|raion|r n", RU: "oblast|obl|raion|r n|krai|kraj|respublika|resp", UA: "oblast|obl|raion|r n|otg|gromada|respublika", BG: "oblast|obl|obstina|obst", MK: "opstina", GR: "nomos|dimos|perifereia|perifereiaki enotita",
}

const lists = new Map<string, string[]>()
for (const [countries, words] of Object.entries(AREA_WORDS)) for (const word of words.split("|")) lists.set(plain(word), [...(lists.get(plain(word)) ?? []), countries])
const LINKS = "(?:(?:de|del|della|di|do|da|dos|das|des|du|d|la|le|el|los|las|of|the|i|e|y) )*"
const kinds = [...lists.keys()].map((w) => w.replaceAll(" ", " ")).sort((a, b) => b.length - a.length).join("|")
const BEFORE = new RegExp(`^((?:(?:${kinds}|archipielago|ciudad|pol|r n) )+)${LINKS}(?=.)`)
const AFTER = new RegExp(`(?<=.)((?: (?:${kinds}|r n))+)$`)

/** A name of an area without the words for its sort, and which countries write those words. */
export function area(text: string): { core: string; countries: string[]; marked: boolean } {
  let core = plain(text)
  const countries = new Set<string>()
  let marked = false
  const note = (words: string) => { marked = true; for (const [w, cs] of lists) if (` ${words.trim()} `.includes(` ${w} `)) for (const c of cs) if (c !== "*") countries.add(c) }
  core = core.replace(BEFORE, (_, words) => (note(words), ""))
  core = core.replace(AFTER, (_, words) => (note(words), ""))
  return { core, countries: [...countries], marked }
}

const PLACE = new RegExp(`^(?:(?:col|colonia|fracc|fraccionamiento|ejido|comuna|corregimiento|vereda|caserio|c p|cp|centro poblado|urb|urbanizacion|parroquia|barrio|bo|loc|localidad|localitatea|sat|com|s|c|d|g|gr|pgt|smt|selo|derevnia|frazione|fraz|ortsteil|ot|village|town|city|municipio|municipality|commune|ciudad|cidade|zona) )${LINKS.replace("(?:(?:de|", "(?:(?:de|")}(?=.{2})`)
/** A name of a place without the words in front that say what sort it is. */
export const place = (text: string) => plain(text).replace(PLACE, "")

/** Streets, post boxes and the like, which name no place. */
const STREET = /^cl |^(?:c|calle|cl|av|avda|ave|avenida|avenue|boulevard|blvd|bd|rua|r|rue|via|viale|corso|piazza|plaza|praca|jr|jiron|psje|pasaje|carrera|cra|kra|ul|ulica|ulitsa|vul|vulitsa|bul|str|strada|ulice|chemin|route|impasse|quai|place|largo|travessa|estrada|rodovia|po box|p o box|apdo|apartado|casilla|cp|c p|cep|d|nr|no|num|numero|km|lote|mz|manzana)\b.*\d|\b(?:street|road|avenue|drive|lane|st|rd|ave|dr|crescent|cres|way|court|ct|close|highway|hwy|utca|ut|utja|tee|tn|mnt|iela|gatve|g|tie|katu|vagen|gatan|gata|gate|veien|vegen|vej|gade|strasse|weg|gasse|straat|laan|plein)\b(?: \d+\w?| no \d+)?$|(?:strasse|gasse|weg|platz|gata|gatan|vagen|gate|veien|vegen|vej|gade|straat|laan|plein|tie|katu)(?: \d+\s?\w?)?$|^(?:rua|avenida|avda|av|calle|rue|ul|vul|bul|jr) /
export const isStreet = (text: string) => STREET.test(plain(text))

/** Letters in front of a postcode, as on cars, for the countries here that differ from their ISO code or use it. */
export const PLATES: Record<string, string> = { A: "AT", B: "BE", D: "DE", E: "ES", F: "FR", FIN: "FI", FI: "FI", FL: "LI", GR: "GR", H: "HU", I: "IT", L: "LU", LT: "LT", LV: "LV", N: "NO", NL: "NL", P: "PT", PL: "PL", RO: "RO", S: "SE", SE: "SE", SK: "SK", SI: "SI", CZ: "CZ", CH: "CH", DK: "DK", HR: "HR", BG: "BG", EE: "EE", AT: "AT", BE: "BE", DE: "DE", ES: "ES", FR: "FR", HU: "HU", IT: "IT", LU: "LU", NO: "NO", PT: "PT", RS: "RS", UA: "UA", RU: "RU", BR: "BR", MX: "MX", AR: "AR" }

/** How countries are written that no list of names has: short forms, and names in their own language that Intl doesn't know. */
export const COUNTRIES: Record<string, string> = {
  "rep dom": "DO", rd: "DO", "r d": "DO", "republica dominicana": "DO", svg: "VC", "st vincent": "VC", "saint vincent": "VC", ayiti: "HT", "u k": "GB", uk: "GB", "great britain": "GB", "gran bretana": "GB", "grande bretagne": "GB", grossbritannien: "GB",
  england: "GB:England", scotland: "GB:Scotland", wales: "GB:Wales", cymru: "GB:Wales", "northern ireland": "GB:Northern Ireland", "n ireland": "GB:Northern Ireland", eire: "IE", holland: "NL", holanda: "NL", hollande: "NL", brd: "DE", bih: "BA", makedonija: "MK", macedonia: "MK", foroyar: "FO", "faroe islands": "FO",
  cesko: "CZ", "ceska republika": "CZ", srbija: "RS", kosova: "XK", kosovo: "XK", "trinidad": "TT", "antigua": "AG", "st lucia": "LC", "st kitts": "KN", "guyane": "GF", "guyane francaise": "GF", "ireland": "IE", "slovenska republika": "SK",
}

type Codes = Record<string, string>
const codes = (text: string): Codes => Object.fromEntries(text.split(", ").map((pair) => pair.split("=")))
/** Codes and short forms of regions, whole sets only. Upper case, as they're written, without full stops. The name is the region's own. */
export const SHORT: Record<string, Codes> = {
  CA: codes("AB=Alberta, BC=British Columbia, MB=Manitoba, NB=New Brunswick, NL=Newfoundland and Labrador, NF=Newfoundland and Labrador, NS=Nova Scotia, NT=Northwest Territories, NU=Nunavut, ON=Ontario, PE=Prince Edward Island, QC=Quebec, PQ=Quebec, SK=Saskatchewan, YT=Yukon, ALTA=Alberta, MAN=Manitoba, SASK=Saskatchewan, ONT=Ontario, QUE=Quebec, NFLD=Newfoundland and Labrador, PEI=Prince Edward Island, NWT=Northwest Territories, CB=British Columbia, TNL=Newfoundland and Labrador, NE=Nova Scotia, IPE=Prince Edward Island, IPÉ=Prince Edward Island, TNO=Northwest Territories, NÉ=Nova Scotia, QUÉ=Quebec"),
  BR: codes("AC=Acre, AL=Alagoas, AP=Amapá, AM=Amazonas, BA=Bahia, CE=Ceará, DF=Distrito Federal, ES=Espírito Santo, GO=Goiás, MA=Maranhão, MT=Mato Grosso, MS=Mato Grosso do Sul, MG=Minas Gerais, PA=Pará, PB=Paraíba, PR=Paraná, PE=Pernambuco, PI=Piauí, RJ=Rio de Janeiro, RN=Rio Grande do Norte, RS=Rio Grande do Sul, RO=Rondônia, RR=Roraima, SC=Santa Catarina, SP=São Paulo, SE=Sergipe, TO=Tocantins"),
  MX: codes("AGS=Aguascalientes, BC=Baja California, BCS=Baja California Sur, CAMP=Campeche, CHIS=Chiapas, CHIH=Chihuahua, CDMX=Mexico City, DF=Mexico City, COAH=Coahuila, COL=Colima, DGO=Durango, GTO=Guanajuato, GRO=Guerrero, HGO=Hidalgo, JAL=Jalisco, MEX=México, MÉX=México, EDOMEX=México, EDOMÉX=México, MICH=Michoacán, MOR=Morelos, NAY=Nayarit, NL=Nuevo León, OAX=Oaxaca, PUE=Puebla, QRO=Querétaro, QROO=Quintana Roo, SLP=San Luis Potosí, SIN=Sinaloa, SON=Sonora, TAB=Tabasco, TAMPS=Tamaulipas, TLAX=Tlaxcala, VER=Veracruz, YUC=Yucatán, ZAC=Zacatecas"),
  AR: codes("CABA=Buenos Aires F.D., BSAS=Buenos Aires, BA=Buenos Aires, CBA=Córdoba, MZA=Mendoza, ER=Entre Ríos, SGO=Santiago del Estero, SDE=Santiago del Estero, TDF=Tierra del Fuego, TUC=Tucumán, CTES=Corrientes, SFE=Santa Fe, RN=Río Negro, NQN=Neuquén"),
  CO: codes("DC=Bogota D.C., BOGOTÁDC=Bogota D.C., BOGOTADC=Bogota D.C., ANT=Antioquia, CUND=Cundinamarca, VALLE=Valle del Cauca"),
  IT: codes("AG=Agrigento, AL=Alessandria, AN=Ancona, AO=Aosta, AP=Ascoli Piceno, AQ=L'Aquila, AR=Arezzo, AT=Asti, AV=Avellino, BA=Bari, BG=Bergamo, BI=Biella, BL=Belluno, BN=Benevento, BO=Bologna, BR=Brindisi, BS=Brescia, BT=Barletta-Andria-Trani, BZ=Bolzano, CA=Cagliari, CB=Campobasso, CE=Caserta, CH=Chieti, CL=Caltanissetta, CN=Cuneo, CO=Como, CR=Cremona, CS=Cosenza, CT=Catania, CZ=Catanzaro, EN=Enna, FC=Forlì-Cesena, FE=Ferrara, FG=Foggia, FI=Firenze, FM=Fermo, FR=Frosinone, GE=Genova, GO=Gorizia, GR=Grosseto, IM=Imperia, IS=Isernia, KR=Crotone, LC=Lecco, LE=Lecce, LI=Livorno, LO=Lodi, LT=Latina, LU=Lucca, MB=Monza e Brianza, MC=Macerata, ME=Messina, MI=Milano, MN=Mantova, MO=Modena, MS=Massa-Carrara, MT=Matera, NA=Napoli, NO=Novara, NU=Nuoro, OR=Oristano, PA=Palermo, PC=Piacenza, PD=Padova, PE=Pescara, PG=Perugia, PI=Pisa, PN=Pordenone, PO=Prato, PR=Parma, PT=Pistoia, PU=Pesaro e Urbino, PV=Pavia, PZ=Potenza, RA=Ravenna, RC=Reggio Calabria, RE=Reggio Emilia, RG=Ragusa, RI=Rieti, RM=Roma, RN=Rimini, RO=Rovigo, SA=Salerno, SI=Siena, SO=Sondrio, SP=La Spezia, SR=Siracusa, SS=Sassari, SU=Sud Sardegna, SV=Savona, TA=Taranto, TE=Teramo, TN=Trento, TO=Torino, TP=Trapani, TR=Terni, TS=Trieste, TV=Treviso, UD=Udine, VA=Varese, VB=Verbano-Cusio-Ossola, VC=Vercelli, VE=Venezia, VI=Vicenza, VR=Verona, VT=Viterbo, VV=Vibo Valentia"),
  CH: codes("AG=Aargau, AI=Appenzell Innerrhoden, AR=Appenzell Ausserrhoden, BE=Bern, BL=Basel-Landschaft, BS=Basel-Stadt, FR=Fribourg, GE=Genève, GL=Glarus, GR=Graubünden, JU=Jura, LU=Luzern, NE=Neuchâtel, NW=Nidwalden, OW=Obwalden, SG=St. Gallen, SH=Schaffhausen, SO=Solothurn, SZ=Schwyz, TG=Thurgau, TI=Ticino, UR=Uri, VD=Vaud, VS=Valais, ZG=Zug, ZH=Zürich"),
  AT: codes("NÖ=Niederösterreich, OÖ=Oberösterreich, STMK=Steiermark, KTN=Kärnten, SBG=Salzburg, VBG=Vorarlberg, BGLD=Burgenland"),
  GB: codes("BEDS=Bedfordshire, BERKS=Berkshire, BUCKS=Buckinghamshire, CAMBS=Cambridgeshire, DERBYS=Derbyshire, GLOS=Gloucestershire, HANTS=Hampshire, HERTS=Hertfordshire, LANCS=Lancashire, LEICS=Leicestershire, LINCS=Lincolnshire, MIDDX=Middlesex, NORTHANTS=Northamptonshire, NORTHUMB=Northumberland, NOTTS=Nottinghamshire, OXON=Oxfordshire, SALOP=Shropshire, SHROPS=Shropshire, STAFFS=Staffordshire, WARKS=Warwickshire, WILTS=Wiltshire, WORCS=Worcestershire, YORKS=Yorkshire, NYORKS=North Yorkshire, SYORKS=South Yorkshire, WYORKS=West Yorkshire, EYORKS=East Riding of Yorkshire, ESUSSEX=East Sussex, WSUSSEX=West Sussex"),
  FR: codes("01=Ain, 02=Aisne, 03=Allier, 04=Alpes-de-Haute-Provence, 05=Hautes-Alpes, 06=Alpes-Maritimes, 07=Ardèche, 08=Ardennes, 09=Ariège, 10=Aube, 11=Aude, 12=Aveyron, 13=Bouches-du-Rhône, 14=Calvados, 15=Cantal, 16=Charente, 17=Charente-Maritime, 18=Cher, 19=Corrèze, 2A=Corse-du-Sud, 2B=Haute-Corse, 21=Côte-d'Or, 22=Côtes-d'Armor, 23=Creuse, 24=Dordogne, 25=Doubs, 26=Drôme, 27=Eure, 28=Eure-et-Loir, 29=Finistère, 30=Gard, 31=Haute-Garonne, 32=Gers, 33=Gironde, 34=Hérault, 35=Ille-et-Vilaine, 36=Indre, 37=Indre-et-Loire, 38=Isère, 39=Jura, 40=Landes, 41=Loir-et-Cher, 42=Loire, 43=Haute-Loire, 44=Loire-Atlantique, 45=Loiret, 46=Lot, 47=Lot-et-Garonne, 48=Lozère, 49=Maine-et-Loire, 50=Manche, 51=Marne, 52=Haute-Marne, 53=Mayenne, 54=Meurthe-et-Moselle, 55=Meuse, 56=Morbihan, 57=Moselle, 58=Nièvre, 59=Nord, 60=Oise, 61=Orne, 62=Pas-de-Calais, 63=Puy-de-Dôme, 64=Pyrénées-Atlantiques, 65=Hautes-Pyrénées, 66=Pyrénées-Orientales, 67=Bas-Rhin, 68=Haut-Rhin, 69=Rhône, 70=Haute-Saône, 71=Saône-et-Loire, 72=Sarthe, 73=Savoie, 74=Haute-Savoie, 75=Paris, 76=Seine-Maritime, 77=Seine-et-Marne, 78=Yvelines, 79=Deux-Sèvres, 80=Somme, 81=Tarn, 82=Tarn-et-Garonne, 83=Var, 84=Vaucluse, 85=Vendée, 86=Vienne, 87=Haute-Vienne, 88=Vosges, 89=Yonne, 90=Territoire de Belfort, 91=Essonne, 92=Hauts-de-Seine, 93=Seine-Saint-Denis, 94=Val-de-Marne, 95=Val-d'Oise, 971=GP, 972=MQ, 973=GF, 974=RE, 976=YT"),
}
/** Two-letter codes that are also states of the USA. "Birmingham, AL" isn't in Alagoas unless something else says so. */
export const AMERICAN = new Set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(" "))
/** Other names of regions that the lists of names don't have. */
export const ALSO: Record<string, string> = {
  "AR:capital federal": "Buenos Aires F.D.", "AR:ciudad autonoma de buenos aires": "Buenos Aires F.D.", "AR:ciudad de buenos aires": "Buenos Aires F.D.", "MX:ciudad de mexico": "Mexico City", "MX:distrito federal": "Mexico City", "MX:estado de mexico": "México",
}

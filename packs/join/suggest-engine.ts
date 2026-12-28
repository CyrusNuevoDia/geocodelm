// SUG2 has one record per entity. Alternate spellings and word starts refer to
// those records, so a translated landmark never gets a second set of coordinates.
export const suggestKinds = ["town", "area", "country", "sight"] as const

export function foldSuggest(text: string): string {
  const lower = text.toLowerCase()
  if (/^[a-z0-9]+(?: [a-z0-9]+)*$/.test(lower)) return lower
  // Vowel marks in e.g. Hindi and Thai carry meaning. Only strip accents,
  // Arabic vowel points and Hebrew niqqud, then recompose Hangul syllables.
  return lower.normalize("NFKD").replace(/[\u0300-\u036f\u0591-\u05bd\u05bf-\u05c7\u064b-\u065f\u0670]/g, "")
    .normalize("NFC").replace(/ß/g, "ss").replace(/ł/g, "l").replace(/ø/g, "o").replace(/đ/g, "d")
    .replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/ı/g, "i").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()
}

export type ParsedSuggestQuery = {
  placePrefix: string
  contextPrefix: string
  hasTrailingSpace: boolean
  isNumeric: boolean
  rawFolded: string
}
type Point = { lat: number; lng: number }
export type SuggestCandidate = Point & {
  name: string
  country: string
  region: string | null
  kind: (typeof suggestKinds)[number] | "postcode"
  postcode?: string
  size: number
  score: number
  locate?: () => string | null
}
export type SuggestIndexOptions = {
  limit?: number
  countries?: ReadonlySet<string>
  bbox?: readonly [number, number, number, number]
  kinds?: ReadonlySet<string>
  near?: Point
}

export function parseSuggestQuery(raw: string): ParsedSuggestQuery {
  const comma = raw.search(/[,，、]/)
  const rawFolded = foldSuggest(raw)
  const placePrefix = comma < 0 ? rawFolded : foldSuggest(raw.slice(0, comma))
  const contextPrefix = comma < 0 ? "" : foldSuggest(raw.slice(comma + 1))
  return { placePrefix, contextPrefix, rawFolded, hasTrailingSpace: /\s$/u.test(raw), isNumeric: /^\d[\d ]*$/.test(placePrefix) }
}

type KeyList = { length: number; key(i: number): string; id(i: number): number }
export type SuggestIndex = {
  bytes: number
  name(id: number): string
  homes: string[]
  home: Uint16Array
  lat: Float64Array
  lng: Float64Array
  ranks: Uint8Array
  lists: KeyList[]
}

const signed = (v: number) => v & 1 ? -(v + 1) / 2 : v / 2

export function openSuggestIndex(bytes: ArrayBuffer): SuggestIndex {
  const view = new DataView(bytes)
  if (bytes.byteLength < 12 || view.getUint32(0) !== 0x53554732) throw Error("Expected SUG2 suggest.bin (rebuild the autocomplete index)")
  const count = view.getUint32(4, true), aliases = view.getUint32(8, true)
  const start = 12 + count * 8 + aliases * 2
  if (!count || count > 65536 || start >= bytes.byteLength) throw Error("Invalid SUG2 header")
  const data = new Uint8Array(bytes, 12)
  const ranks = data.subarray(6 * count, 7 * count)
  const text = new TextDecoder().decode(new Uint8Array(bytes, start))
  const first = text.indexOf("\0"), second = text.indexOf("\0", first + 1)
  if (first < 0 || second < 0) throw Error("Invalid SUG2 names")
  const homes = text.slice(0, first).split("\n")
  // Index line boundaries without allocating 65,000 separate strings at open.
  function strings(from: number, end: number, length: number) {
    const offsets = new Uint32Array(length + 1)
    for (let i = 0; i < length; i++) {
      offsets[i] = from
      if (i + 1 === length) break
      const newline = text.indexOf("\n", from)
      if (newline < 0 || newline >= end) throw Error("Truncated SUG2 names")
      from = newline + 1
    }
    const extra = text.indexOf("\n", from)
    if (extra >= 0 && extra < end) throw Error("Extra SUG2 names")
    offsets[length] = end + 1
    return (i: number) => text.slice(offsets[i], offsets[i + 1] - 1)
  }
  const name = strings(first + 1, second, count)
  const key = strings(second + 1, text.length, aliases)
  const home = new Uint16Array(count), lat = new Float64Array(count), lng = new Float64Array(count)
  const origins = new Uint32Array(homes.length)
  for (let i = 0; i < count; i++) {
    const h = home[i] = data[i] | (data[count + i] << 8)
    if (h >= homes.length) throw Error("Invalid SUG2 region")
    const high = data[7 * count + i]
    let y = data[2 * count + i] | (data[3 * count + i] << 8) | ((high & 15) << 16)
    let x = data[4 * count + i] | (data[5 * count + i] << 8) | ((high >> 4) << 16)
    const scale = ranks[i] >> 6 === 3 ? 500 : 100
    const origin = origins[h] - 1
    if (origin < 0) origins[h] = i + 1
    else {
      y = signed(y) + Math.round((lat[origin] + 90) * scale)
      x = signed(x) + Math.round((lng[origin] + 180) * scale)
    }
    lat[i] = (y - 90 * scale) / scale
    lng[i] = (x - 180 * scale) / scale
  }
  const ids = new Uint16Array(aliases)
  for (let i = 0; i < aliases; i++) {
    ids[i] = view.getUint16(12 + 8 * count + 2 * i, true)
    if (ids[i] >= count) throw Error("Invalid SUG2 alias")
  }
  // The builder already sorted by folded spelling. Normalize only keys visited
  // by binary search, keeping cold open independent of Unicode folding cost.
  const folded = new Array<string>(count)
  const lists = [
    { length: count, key: (i: number) => folded[i] ??= foldSuggest(name(i)), id: (i: number) => i },
    { length: aliases, key, id: (i: number) => ids[i] },
  ]
  const retained = bytes.byteLength + 2 * text.length + 112 * count + 44 * (homes.length + aliases)
  return { name, homes, ranks, home, lat, lng, lists, bytes: retained }
}

const regions: Record<string, string> = {
  US: "al alabama,ak alaska,az arizona,ar arkansas,ca california,co colorado,ct connecticut,de delaware,dc district of columbia,fl florida,ga georgia,hi hawaii,id idaho,il illinois,in indiana,ia iowa,ks kansas,ky kentucky,la louisiana,me maine,md maryland,ma massachusetts,mi michigan,mn minnesota,ms mississippi,mo missouri,mt montana,ne nebraska,nv nevada,nh new hampshire,nj new jersey,nm new mexico,ny new york,nc north carolina,nd north dakota,oh ohio,ok oklahoma,or oregon,pa pennsylvania,ri rhode island,sc south carolina,sd south dakota,tn tennessee,tx texas,ut utah,vt vermont,va virginia,wa washington,wv west virginia,wi wisconsin,wy wyoming",
  CA: "ab alberta,bc british columbia,mb manitoba,nb new brunswick,nl newfoundland and labrador,ns nova scotia,nt northwest territories,nu nunavut,on ontario,pe prince edward island,pei prince edward island,qc quebec,sk saskatchewan,yt yukon",
  AU: "nsw new south wales,vic victoria,qld queensland,sa south australia,wa western australia,tas tasmania,nt northern territory,act australian capital territory",
  DE: "bw baden wurttemberg,by bavaria,by bayern,be berlin,be state of berlin,bb brandenburg,hb bremen,hh hamburg,he hesse,he hessen,mv mecklenburg vorpommern,ni lower saxony,ni niedersachsen,nw north rhine westphalia,nw nordrhein westfalen,nrw north rhine westphalia,rp rheinland pfalz,rp rhineland palatinate,sl saarland,sn saxony,sn sachsen,st saxony anhalt,st sachsen anhalt,sh schleswig holstein,th thuringia,th thuringen",
  BR: "ac acre,al alagoas,ap amapa,am amazonas,ba bahia,ce ceara,df federal district,df distrito federal,es espirito santo,go goias,ma maranhao,mt mato grosso,ms mato grosso do sul,mg minas gerais,pa para,pb paraiba,pr parana,pe pernambuco,pi piaui,rj rio de janeiro,rn rio grande do norte,rs rio grande do sul,ro rondonia,rr roraima,sc santa catarina,sp sao paulo,se sergipe,to tocantins",
  GB: "eng england,sct scotland,sco scotland,wls wales,wal wales,nir northern ireland,ni northern ireland",
  MX: "agu aguascalientes,bcn baja california,bcs baja california sur,cam campeche,chp chiapas,chh chihuahua,cmx mexico city,cdmx mexico city,coa coahuila,col colima,dur durango,gua guanajuato,gro guerrero,hid hidalgo,jal jalisco,mex mexico,mic michoacan,mor morelos,nay nayarit,nle nuevo leon,oax oaxaca,pue puebla,que queretaro,roo quintana roo,slp san luis potosi,sin sinaloa,son sonora,tab tabasco,tam tamaulipas,tla tlaxcala,ver veracruz,yuc yucatan,zac zacatecas",
}
const abbreviations = new Set<string>()
for (const [country, list] of Object.entries(regions)) for (const entry of list.split(",")) abbreviations.add(country + entry)
const countryAliases: Record<string, string> = { uk: "GB", britain: "GB", usa: "US", uae: "AE", gbr: "GB" }
const countryNames = new Map<string, string>()
let display: Intl.DisplayNames | undefined

function contextBonus(hit: SuggestCandidate, context: string): number {
  const code = hit.country
  if (code.toLowerCase() === context || countryAliases[context] === code) return 2
  const region = foldSuggest(hit.region ?? hit.locate?.() ?? "")
  if (region && (region === context || abbreviations.has(code + context + " " + region))) return 2
  if (region.startsWith(context)) return 1
  let country = countryNames.get(code)
  if (country === undefined) {
    display ??= new Intl.DisplayNames(["en"], { type: "region" })
    country = foldSuggest(display.of(code) ?? "")
    countryNames.set(code, country)
  }
  return country === context ? 2 : country.startsWith(context) ? 1 : 0
}

/** A second pass after merging pack hits mustn't double the global boost. */
export function applyContextFilter<T extends SuggestCandidate>(candidates: readonly T[], contextPrefix: string): T[] {
  const context = foldSuggest(contextPrefix)
  if (!context) return [...candidates].sort((a, b) => b.score - a.score)
  // Once an exact region or country is available, "CA" no longer needs
  // expansions like Caraga. Retain all partial matches while typing "C".
  const exact: T[] = [], partial: T[] = []
  for (const hit of candidates) {
    const bonus = contextBonus(hit, context)
    if (bonus === 2) exact.push(hit)
    else if (bonus) partial.push(hit)
  }
  return (exact.length ? exact : partial).sort((a, b) => b.score - a.score)
}

function distance(a: Point, b: Point) {
  const r = Math.PI / 180
  const d = Math.sin((a.lat - b.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((a.lng - b.lng) * r / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, d)))
}

/** Input is ranked. A town and its enclosing area often share a label. */
export function dedupeSuggestions<T extends SuggestCandidate>(candidates: readonly T[], limit = 5): T[] {
  const kept: T[] = []
  const groups = new Map<string, T[]>()
  for (const hit of candidates) {
    if (kept.length >= limit) break
    const kind = hit.kind === "area" ? "town" : hit.kind
    const name = kind === "country" ? "" : foldSuggest(hit.postcode ?? hit.name).replaceAll(" ", "")
    const key = hit.country + kind + name
    const group = groups.get(key)
    if (group && (kind === "country" || kind === "postcode" || group.some((other) => distance(other, hit) <= (kind === "town" ? 15 : 2)))) continue
    if (group) group.push(hit)
    else groups.set(key, [hit])
    kept.push(hit)
  }
  return kept
}

function lowerBound(list: KeyList, prefix: string) {
  let lo = 0, hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (list.key(mid) < prefix) lo = mid + 1
    else hi = mid
  }
  return lo
}

// A single mismatch leaves just four possible alignments. Return the length
// consumed in the candidate so a correction that completes a word ranks first.
function editedLength(prefix: string, key: string) {
  let i = 2
  while (i < prefix.length && key[i] === prefix[i]) i++
  if (i === prefix.length) return 0
  if (key[i] === prefix[i + 1] && key[i + 1] === prefix[i] && key.startsWith(prefix.slice(i + 2), i + 2)) return prefix.length
  const rest = prefix.slice(i + 1)
  if (i < key.length && key.startsWith(rest, i + 1)) return prefix.length
  if (key.startsWith(prefix.slice(i), i + 1)) return prefix.length + 1
  return key.startsWith(rest, i) ? prefix.length - 1 : 0
}

const sounds = ["ph f", "c k", "s z", "ie ei", "ae a", "ue u", "oe o"].flatMap((pair) => {
  const [a, b] = pair.split(" ")
  return [[a, b], [b, a]]
})

function corrections(prefix: string) {
  const variants = new Set<string>()
  // Edits touching either of the first two letters cross bucket boundaries.
  for (let i = 0; i < 2; i++) {
    const left = prefix.slice(0, i), right = prefix.slice(i + 1)
    variants.add(left + right)
    variants.add(left + right[0] + prefix[i] + right.slice(1))
    for (const c of "abcdefghijklmnopqrstuvwxyz") {
      variants.add(left + c + right)
      variants.add(left + c + prefix.slice(i))
    }
  }
  for (const [a, b] of sounds) {
    for (let i = prefix.indexOf(a); i >= 0; i = prefix.indexOf(a, i + 1)) variants.add(prefix.slice(0, i) + b + prefix.slice(i + a.length))
  }
  variants.delete(prefix)
  return variants
}

export function querySuggestIndex(index: SuggestIndex, query: ParsedSuggestQuery, options: SuggestIndexOptions = {}): SuggestCandidate[] {
  const { placePrefix: prefix, contextPrefix, hasTrailingSpace } = query
  const { limit = 5, countries, bbox, kinds, near } = options
  if (!prefix || limit <= 0 || !Number.isFinite(limit)) return []
  const { name, home, homes, lat, lng, ranks, lists } = index
  const hits = new Map<number, SuggestCandidate>()
  // For a single letter, thousands of hits can share a prefix. Once enough
  // distinct winners exist, discard lower scores before allocating records.
  let floor = -Infinity, exactScore: number | undefined
  function consider(id: number, key: string, consumed: number, typo: boolean) {
    const rank = ranks[id], kind = suggestKinds[rank >>> 6]
    if (kinds && !kinds.has(kind)) return
    const y = lat[id], x = lng[id]
    if (bbox) {
      const [w, s, e, n] = bbox
      if (y < s || y > n || (w <= e ? x < w || x > e : x < w && x > e)) return
    }
    const size = (rank & 63) / 4
    const popularity = kind === "country" ? Math.min(size, 7) - 0.6 : kind === "area" ? size - 1.3 : size
    const whole = consumed === key.length, word = key[consumed] === " "
    const short = consumed <= 4 && !near
    const match = whole ? (short ? 2.3 : 4) : 1 + 2 * consumed / key.length
    let score = popularity + match + (word ? (hasTrailingSpace ? 3 : 0.45) : 0)
    if (whole && short && key !== foldSuggest(name(id))) {
      if (kind === "country" && key === homes[home[id]].slice(0, 2).toLowerCase()) score -= 1
      else if (kind === "country" && key.length === 3) score += 0.6
      else if (kind === "sight" && key.length === 3 && !/airport/i.test(name(id))) score -= 0.5
      else if (kind === "sight" || /^[a-z]{2,3}$/.test(key)) score += 1.2
    }
    // A university alias is useful for discovery, but the town itself wins
    // when the user types its name (Cambridge, Oxford, London).
    if (kind === "sight" && whole && /^University of /i.test(name(id)) && !key.startsWith("university ")) score -= 1.5
    if (whole && kind === "town" && (contextPrefix || consumed === 4)) score += 0.75
    if (near) score += 4 / (1 + distance(near, { lat: y, lng: x }) / 30)
    if (typo) {
      // A dropped double letter still completes a word, e.g. Eifel → Eiffel
      // Tower. Otherwise a genuine full name (Laos) beats a correction (Lagos).
      const doubled = word && consumed === prefix.length + 1 && key.slice(0, consumed).replace(/(.)\1/, "$1") === prefix
      if (doubled && !near) score = popularity + 3.1
      else score = Math.min(score - 1.1, exactScore === undefined ? Infinity : exactScore - 0.01)
    }
    if (score < floor || (hits.get(id)?.score ?? -Infinity) >= score) return
    const location = homes[home[id]], country = location.slice(0, 2)
    if (countries && !countries.has(country)) return
    const hit = { name: name(id), country, region: location.slice(2) || null, kind, lat: y, lng: x, size, score }
    if (contextPrefix && !contextBonus(hit, contextPrefix)) return
    if (!typo && whole) exactScore = Math.max(exactScore ?? -Infinity, score)
    hits.set(id, hit)
    if (!contextPrefix && hits.size === Math.max(64, limit * 4)) {
      const top = dedupeSuggestions([...hits.values()].sort((a, b) => b.score - a.score), limit)
      if (top.length === limit) floor = top[limit - 1].score
    }
  }
  function scan(list: KeyList, key: string, typo: boolean) {
    for (let i = lowerBound(list, key); i < list.length; i++) {
      const value = list.key(i)
      if (!value.startsWith(key)) break
      consider(list.id(i), value, key.length, typo)
    }
  }
  for (const list of lists) scan(list, prefix, false)
  if (hits.size < Math.max(5, limit) && prefix.length >= 4 && prefix.length <= 64 && /^[a-z ]+$/.test(prefix)) {
    const variants = corrections(prefix)
    const bucket = prefix.slice(0, 2)
    for (const list of lists) {
      for (const key of variants) scan(list, key, true)
      for (let i = lowerBound(list, bucket); i < list.length; i++) {
        const key = list.key(i)
        if (!key.startsWith(bucket)) break
        const length = editedLength(prefix, key)
        if (length) consider(list.id(i), key, length, true)
      }
    }
  }
  return dedupeSuggestions(applyContextFilter([...hits.values()], contextPrefix), limit)
}

// IANA tzdb 2026f zone.tab plus links (public domain). Keep territory-specific
// names even when the host ICU canonicalizes them to a neighbouring country.
const zones = new Map<string, string>()
for (const [area, entries] of Object.entries({
  Africa: "CIAbidjan GHAccra ETAddis_Ababa DZAlgiers ERAsmara KEAsmera MLBamako CFBangui GMBanjul GWBissau MWBlantyre CGBrazzaville BIBujumbura EGCairo MACasablanca ESCeuta GNConakry SNDakar TZDar_es_Salaam DJDjibouti CMDouala EHEl_Aaiun SLFreetown BWGaborone ZWHarare ZAJohannesburg SSJuba UGKampala SDKhartoum RWKigali CDKinshasa NGLagos GALibreville TGLome AOLuanda CDLubumbashi ZMLusaka GQMalabo MZMaputo LSMaseru SZMbabane SOMogadishu LRMonrovia KENairobi TDNdjamena NENiamey MRNouakchott BFOuagadougou BJPorto-Novo STSao_Tome CITimbuktu LYTripoli TNTunis NAWindhoek",
  America: "USAdak USAnchorage AIAnguilla AGAntigua BRAraguaina ARArgentina/Buenos_Aires ARArgentina/Catamarca ARArgentina/ComodRivadavia ARArgentina/Cordoba ARArgentina/Jujuy ARArgentina/La_Rioja ARArgentina/Mendoza ARArgentina/Rio_Gallegos ARArgentina/Salta ARArgentina/San_Juan ARArgentina/San_Luis ARArgentina/Tucuman ARArgentina/Ushuaia AWAruba PYAsuncion CAAtikokan USAtka BRBahia MXBahia_Banderas BBBarbados BRBelem BZBelize CABlanc-Sablon BRBoa_Vista COBogota USBoise ARBuenos_Aires CACambridge_Bay BRCampo_Grande MXCancun VECaracas ARCatamarca GFCayenne KYCayman USChicago MXChihuahua MXCiudad_Juarez PACoral_Harbour ARCordoba CRCosta_Rica CLCoyhaique CACreston BRCuiaba CWCuracao GLDanmarkshavn CADawson CADawson_Creek USDenver USDetroit DMDominica CAEdmonton BREirunepe SVEl_Salvador MXEnsenada CAFort_Nelson USFort_Wayne BRFortaleza CAGlace_Bay GLGodthab CAGoose_Bay TCGrand_Turk GDGrenada GPGuadeloupe GTGuatemala ECGuayaquil GYGuyana CAHalifax CUHavana MXHermosillo USIndiana/Indianapolis USIndiana/Knox USIndiana/Marengo USIndiana/Petersburg USIndiana/Tell_City USIndiana/Vevay USIndiana/Vincennes USIndiana/Winamac USIndianapolis CAInuvik CAIqaluit JMJamaica ARJujuy USJuneau USKentucky/Louisville USKentucky/Monticello USKnox_IN BQKralendijk BOLa_Paz PELima USLos_Angeles USLouisville SXLower_Princes BRMaceio NIManagua BRManaus MFMarigot MQMartinique MXMatamoros MXMazatlan ARMendoza USMenominee MXMerida USMetlakatla MXMexico_City PMMiquelon CAMoncton MXMonterrey UYMontevideo CAMontreal MSMontserrat BSNassau USNew_York CANipigon USNome BRNoronha USNorth_Dakota/Beulah USNorth_Dakota/Center USNorth_Dakota/New_Salem GLNuuk MXOjinaga PAPanama CAPangnirtung SRParamaribo USPhoenix HTPort-au-Prince TTPort_of_Spain BRPorto_Acre BRPorto_Velho PRPuerto_Rico CLPunta_Arenas CARainy_River CARankin_Inlet BRRecife CARegina CAResolute BRRio_Branco ARRosario MXSanta_Isabel BRSantarem CLSantiago DOSanto_Domingo BRSao_Paulo GLScoresbysund USShiprock USSitka BLSt_Barthelemy CASt_Johns KNSt_Kitts LCSt_Lucia VISt_Thomas VCSt_Vincent CASwift_Current HNTegucigalpa GLThule CAThunder_Bay MXTijuana CAToronto VGTortola CAVancouver PRVirgin CAWhitehorse CAWinnipeg USYakutat CAYellowknife",
  Antarctica: "AQCasey AQDavis AQDumontDUrville AUMacquarie AQMawson AQMcMurdo AQPalmer AQRothera NZSouth_Pole AQSyowa AQTroll AQVostok",
  Arctic: "SJLongyearbyen",
  Asia: "YEAden KZAlmaty JOAmman RUAnadyr KZAqtau KZAqtobe TMAshgabat TMAshkhabad KZAtyrau IQBaghdad BHBahrain AZBaku THBangkok RUBarnaul LBBeirut KGBishkek BNBrunei INCalcutta RUChita MNChoibalsan CNChongqing CNChungking LKColombo BDDacca SYDamascus BDDhaka TLDili AEDubai TJDushanbe CYFamagusta PSGaza CNHarbin PSHebron VNHo_Chi_Minh HKHong_Kong MNHovd RUIrkutsk TRIstanbul IDJakarta IDJayapura ILJerusalem AFKabul RUKamchatka PKKarachi CNKashgar NPKathmandu NPKatmandu RUKhandyga INKolkata RUKrasnoyarsk MYKuala_Lumpur MYKuching KWKuwait MOMacao MOMacau RUMagadan IDMakassar PHManila OMMuscat CYNicosia RUNovokuznetsk RUNovosibirsk RUOmsk KZOral KHPhnom_Penh IDPontianak KPPyongyang QAQatar KZQostanay KZQyzylorda MMRangoon SARiyadh VNSaigon RUSakhalin UZSamarkand KRSeoul CNShanghai SGSingapore RUSrednekolymsk TWTaipei UZTashkent GETbilisi IRTehran ILTel_Aviv BTThimbu BTThimphu JPTokyo RUTomsk IDUjung_Pandang MNUlaanbaatar MNUlan_Bator CNUrumqi RUUst-Nera LAVientiane RUVladivostok RUYakutsk MMYangon RUYekaterinburg AMYerevan",
  Atlantic: "PTAzores BMBermuda ESCanary CVCape_Verde FOFaeroe FOFaroe DEJan_Mayen PTMadeira ISReykjavik GSSouth_Georgia SHSt_Helena FKStanley",
  Australia: "AUACT AUAdelaide AUBrisbane AUBroken_Hill AUCanberra AUCurrie AUDarwin AUEucla AUHobart AULHI AULindeman AULord_Howe AUMelbourne AUNSW AUNorth AUPerth AUQueensland AUSouth AUSydney AUTasmania AUVictoria AUWest AUYancowinna",
  Brazil: "BRAcre BRDeNoronha BREast BRWest",
  Canada: "CAAtlantic CACentral CAEastern CAMountain CANewfoundland CAPacific CASaskatchewan CAYukon",
  Chile: "CLContinental CLEasterIsland",
  Europe: "NLAmsterdam ADAndorra RUAstrakhan GRAthens GBBelfast RSBelgrade DEBerlin SKBratislava BEBrussels ROBucharest HUBudapest DEBusingen MDChisinau DKCopenhagen IEDublin GIGibraltar GGGuernsey FIHelsinki IMIsle_of_Man TRIstanbul JEJersey RUKaliningrad UAKiev RUKirov UAKyiv PTLisbon SILjubljana GBLondon LULuxembourg ESMadrid MTMalta AXMariehamn BYMinsk MCMonaco RUMoscow CYNicosia NOOslo FRParis MEPodgorica CZPrague LVRiga ITRome RUSamara SMSan_Marino BASarajevo RUSaratov UASimferopol MKSkopje BGSofia SEStockholm EETallinn ALTirane MDTiraspol RUUlyanovsk UAUzhgorod LIVaduz VAVatican ATVienna LTVilnius RUVolgograd PLWarsaw HRZagreb UAZaporozhye CHZurich",
  Indian: "MGAntananarivo IOChagos CXChristmas CCCocos KMComoro TFKerguelen SCMahe MVMaldives MUMauritius YTMayotte REReunion",
  Mexico: "MXBajaNorte MXBajaSur MXGeneral",
  Pacific: "WSApia NZAuckland PGBougainville NZChatham FMChuuk CLEaster VUEfate KIEnderbury TKFakaofo FJFiji TVFunafuti ECGalapagos PFGambier SBGuadalcanal GUGuam USHonolulu USJohnston KIKanton KIKiritimati FMKosrae MHKwajalein MHMajuro PFMarquesas UMMidway NRNauru NUNiue NFNorfolk NCNoumea ASPago_Pago PWPalau PNPitcairn FMPohnpei SBPonape PGPort_Moresby CKRarotonga MPSaipan ASSamoa PFTahiti KITarawa TOTongatapu PGTruk UMWake WFWallis PGYap",
  US: "USAlaska USAleutian USArizona USCentral USEast-Indiana USEastern USHawaii USIndiana-Starke USMichigan USMountain USPacific ASSamoa",
})) for (const entry of entries.split(" ")) zones.set(area + "/" + entry.slice(2), entry.slice(0, 2))

export function guessCountryFromEnvironment(hints?: { timeZone?: string; locale?: string }): string | null {
  const zone = hints?.timeZone ?? (hints ? undefined : Intl.DateTimeFormat().resolvedOptions().timeZone)
  const country = zone && zones.get(zone)
  if (country) return country
  const locale = hints?.locale ?? (hints ? undefined : globalThis.navigator?.language)
  if (!locale) return null
  try {
    const region = new Intl.Locale(locale).region
    return region && /^[A-Z]{2}$/.test(region) ? region : null
  } catch {
    return null
  }
}

import { matchesRegion } from "../../../models/autocomplete/index.ts"
import { query } from "../../core/src/query.ts"
import { plain } from "../../core/src/spelling.ts"
import type { Options, QueryInput } from "../../core/src/types.d.ts"
import { marked, noCities } from "./marks.ts"

// GeoNames countryInfo.txt, alpha-2 followed by alpha-3, excluding the two retired packs.
export const countryCodes = new Map<string, string>()
for (const pair of `ADAND AEARE AFAFG AGATG AIAIA ALALB AMARM AOAGO AQATA ARARG ASASM ATAUT AUAUS AWABW AXALA AZAZE BABIH BBBRB
BDBGD BEBEL BFBFA BGBGR BHBHR BIBDI BJBEN BLBLM BMBMU BNBRN BOBOL BQBES BRBRA BSBHS BTBTN BVBVT BWBWA BYBLR
BZBLZ CACAN CCCCK CDCOD CFCAF CGCOG CHCHE CICIV CKCOK CLCHL CMCMR CNCHN COCOL CRCRI CUCUB CVCPV CWCUW CXCXR
CYCYP CZCZE DEDEU DJDJI DKDNK DMDMA DODOM DZDZA ECECU EEEST EGEGY EHESH ERERI ESESP ETETH FIFIN FJFJI FKFLK
FMFSM FOFRO FRFRA GAGAB GBGBR GDGRD GEGEO GFGUF GGGGY GHGHA GIGIB GLGRL GMGMB GNGIN GPGLP GQGNQ GRGRC GSSGS
GTGTM GUGUM GWGNB GYGUY HKHKG HMHMD HNHND HRHRV HTHTI HUHUN IDIDN IEIRL ILISR IMIMN ININD IOIOT IQIRQ IRIRN
ISISL ITITA JEJEY JMJAM JOJOR JPJPN KEKEN KGKGZ KHKHM KIKIR KMCOM KNKNA KPPRK KRKOR XKXKX KWKWT KYCYM KZKAZ
LALAO LBLBN LCLCA LILIE LKLKA LRLBR LSLSO LTLTU LULUX LVLVA LYLBY MAMAR MCMCO MDMDA MEMNE MFMAF MGMDG MHMHL
MKMKD MLMLI MMMMR MNMNG MOMAC MPMNP MQMTQ MRMRT MSMSR MTMLT MUMUS MVMDV MWMWI MXMEX MYMYS MZMOZ NANAM NCNCL
NENER NFNFK NGNGA NINIC NLNLD NONOR NPNPL NRNRU NUNIU NZNZL OMOMN PAPAN PEPER PFPYF PGPNG PHPHL PKPAK PLPOL
PMSPM PNPCN PRPRI PSPSE PTPRT PWPLW PYPRY QAQAT REREU ROROU RSSRB RURUS RWRWA SASAU SBSLB SCSYC SDSDN SSSSD
SESWE SGSGP SHSHN SISVN SJSJM SKSVK SLSLE SMSMR SNSEN SOSOM SRSUR STSTP SVSLV SXSXM SYSYR SZSWZ TCTCA TDTCD
TFATF TGTGO THTHA TJTJK TKTKL TLTLS TMTKM TNTUN TOTON TRTUR TTTTO TVTUV TWTWN TZTZA UAUKR UGUGA UMUMI USUSA
UYURY UZUZB VAVAT VCVCT VEVEN VGVGB VIVIR VNVNM VUVUT WFWLF WSWSM YEYEM YTMYT ZAZAF ZMZMB ZWZWE`.split(/\s+/)) {
  countryCodes.set(pair.slice(0, 2), pair.slice(0, 2))
  countryCodes.set(pair.slice(2), pair.slice(0, 2))
}
const countryAliases = new Map([
  ["uk", "GB"], ["great britain", "GB"], ["united states of america", "US"], ["america", "US"],
  ["republic of korea", "KR"], ["south korea", "KR"], ["holland", "NL"], ["turkey", "TR"],
  ["turkiye", "TR"], ["uae", "AE"], ["czech republic", "CZ"], ["vietnam", "VN"],
  // GeoNames spellings and endonyms outside the router's language set.
  ["antigua and barbuda", "AG"], ["bonaire saint eustatius and saba", "BQ"], ["cocos islands", "CC"],
  ["democratic republic of the congo", "CD"], ["republic of the congo", "CG"], ["ivory coast", "CI"],
  ["south georgia and the south sandwich islands", "GS"], ["hong kong", "HK"], ["heard island and mcdonald islands", "HM"],
  ["saint kitts and nevis", "KN"], ["macao", "MO"], ["macau", "MO"], ["the netherlands", "NL"],
  ["saint pierre and miquelon", "PM"], ["palestinian territory", "PS"], ["svalbard and jan mayen", "SJ"],
  ["sao tome and principe", "ST"], ["turks and caicos islands", "TC"], ["trinidad and tobago", "TT"],
  ["united states minor outlying islands", "UM"], ["vatican", "VA"], ["saint vincent and the grenadines", "VC"],
  ["st vincent the grenadines", "VC"], ["wallis and futuna", "WF"], ["føroyar", "FO"], ["kalaallit nunaat", "GL"], ["letzebuerg", "LU"],
  ["u rwanda", "RW"], ["soomaaliya", "SO"], ["тоҷикистон", "TJ"], ["iningizimu afrika", "ZA"],
  [plain("འབྲུག"), "BT"], [plain("조선민주주의인민공화국"), "KP"],
])
export function structuredCountry(land: string) {
  const value = land.trim()
  const short = value.replaceAll(".", "")
  const code = countryCodes.get(short.toUpperCase()) ?? countryAliases.get(plain(short))
  if (code) return code
  // Reuse the router's lazy Intl.DisplayNames tables for English and native names.
  const { isCountry, named } = marked(value, noCities)
  return isCountry ? named[0]?.country : undefined
}

export const ambiguousTowns = new Set(["earth", "remote", "none", "other", "hybrid"])
const placeholders = new Set([
  "fully remote", "work from home", "wfh", "worldwide", "global", "international",
  "anywhere", "everywhere", "n/a", "na", "null", "nil", "unknown", "unspecified",
  "tbd", "tba", "virtual", "online", "distributed", "-", "--", "?", "unassigned", "not provided",
  "emea", "apac", "latam", "dach",
])
// Apply these to whole fields only. A company or department before a delivery
// address is useful context, and two-letter suffixes can also be state codes.
export const business = /[\s,](?:ll[cp]|inc(?:orporated)?|ltd|limited|gmbh|sarl|srl|sas|bv|nv|ag|sa|ab|oy|aps|asa?|sp z oo|corp(?:oration)?|plc|kk|sdn bhd|holdings|partners|capital|ventures|advisors)$/i
const saasLabel = /\bsaas\b|[\s,](?:saas|software)\s+(?:company|solutions|platform|agency|studios?|group|services)$|,\s*(?:saas|software)\b/i
export const geographicSuffix = /,\s*(?:ag|as)$/i
export function nonAddress(text: string) {
  if (/^(?:https?:\/\/|www\.|\S+@\S+\.\S+$|\{\{.*\}\}$)/i.test(text)) return true
  if (/^(?:inv(?:oice)?|order|ticket|sku|acct|po|receipt)[ #:-]+\d[\w-]*$/i.test(text)) return true
  if (/^(?:remote|hybrid|distributed|work from home|wfh)(?:\s*[-–—(]| only$)|^(?:sales|support|marketing) team\b/i.test(text)) return true
  if (/^(?:junior|senior|lead|principal|staff) [a-z ]+ (?:analyst|architect|engineer|executive|manager|designer)$/i.test(text)) return true
  // Administrative labels also occur at the end of complete addresses.
  if (/\d{3}|\b(?:municipal corporation|(?:distrito|regi[oó]n|provincia) capital)$/i.test(text)) return false
  if (saasLabel.test(text) && !/\b\d+\s+\p{L}/u.test(text) && !/^saas\b/i.test(text.trim())) return true
  if (!business.test(text.replaceAll(".", ""))) return false
  // AB, SA and NV are also common address suffixes. Check them against
  // the actual region after lookup, unless punctuation spells out initials.
  return !/[ ,](?:ab|sa|nv)$/i.test(text) && !geographicSuffix.test(text)
}
export function isPlaceholder(value: string, corroborated = false) {
  const key = value.toLowerCase()
  return placeholders.has(key) || (!corroborated && ambiguousTowns.has(key))
}
const compact = (text: string) => query(text).trim().replace(/\s+/g, " ")
export const zipPlus4 = /(?<![^\s,])(\d{5})-\d{4}(?=\s*(?:$|,?\s*(?:U\.?S\.?(?:A\.?)?|United States(?: of America)?)$))/i

// Some labels are also towns (Nola, Italy) or airports. Only expand a whole city field in context.
const metros = new Map<string, [city: string, state: string]>([
  ["nyc", ["New York", "NY"]], ["sf", ["San Francisco", "CA"]], ["la", ["Los Angeles", "CA"]],
  ["dc", ["Washington", "DC"]], ["washington dc", ["Washington", "DC"]],
  ["philly", ["Philadelphia", "PA"]], ["vegas", ["Las Vegas", "NV"]], ["nola", ["New Orleans", "LA"]],
  ["atl", ["Atlanta", "GA"]], ["htx", ["Houston", "TX"]], ["atx", ["Austin", "TX"]],
])
export function metro(city: string, region: string, country?: string) {
  const key = city.toLowerCase().replaceAll(".", "")
  if (key === "cdmx" && (!country || country === "MX")) return { city: "Mexico City", country: "MX" }
  if (key === "ldn" && country === "GB") return { city: "London", country }
  const entry = metros.get(key)
  if (!entry || (country && country !== "US")) return
  const [name, state] = entry
  if (region && !matchesRegion("US", state, region)) return
  if (!country && !region && !["nyc", "dc", "washington dc"].includes(key)) return
  return { city: name, country: "US" }
}

export function normalizeInput(input: QueryInput, options: Options): QueryInput | null {
  if (typeof input === "string") return compact(input)
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Expected an address object")
  const field = (value = "") => compact(value)
  const land = field(input.country), region = field(input.region)
  let country = land ? structuredCountry(land) : options.country
  if (land && (!country || (options.country && options.country !== country))) return null
  let postcode = field(input.postcode)
  if ((!country || country === "US") && /^\d{5}-\d{4}$/.test(postcode)) {
    country = "US"
    postcode = postcode.slice(0, 5)
  }
  const street = field(input.street)
  const cities = [field(input.city), field(input.locality)].filter(Boolean)
  if (cities.some(city => isPlaceholder(city, !!(region || postcode || country)) || nonAddress(city))) return null
  if (!cities.length && !postcode && !region && !street && !land) return null
  const [city, locality] = cities.map(name => metro(name, region, country)?.city ?? name)
  return { street, city, locality, region, postcode, country }
}

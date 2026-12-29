import { ordinary, genericPhrase } from "./words.js"
// A postcode or a two-letter ISO code in a sentence isn't enough to make
// that sentence a location. Keep the rejection tests separate from ranking.
export const nonPlace =
  /^(?:a|an|the|and|or|of|in|it|to|for|from|at|me|my|we|you|us|is|as|be|on|off|no|yes|hi|ok|am|are|do|can|go|if|so|all|not|out|by|who|where|what|when|how|why|that|this|here|there|home|work|none|null|test|unknown|undefined|remote|office|online|world|worldwide|earth|mars|anywhere|somewhere|everywhere|nowhere|other|private|personal|default|city|town|country|state|location|address|street|road|place|region|airport|station|downtown|central|north|east|south|west|near me|new|old|main|park|neighborhood|hotel|restaurant|market|shop|store|bank|university|church|school|hospital|library|museum|coffee|bar|cafe|pub|building|house|company|business|football|music|food|water|river|ocean|sea|lake|mountain|beach|hill|garden|sun|king|queen|apple|orange|green|red|blue|white|black|brown|happy|love|hello|hello world|day|today|now|time|data|name|search|map|travel|google|facebook|amazon|microsoft|netflix|youtube|abc|xyz|n\/a)$/i
const prose =
  /\b(?:inc|ltd|llc|gmbh|corp|corporation|limited|team|group|studio|software|saas|project|official|support|service|services|company|technologies|delivery|today|tomorrow|online|worldwide|here|there|anywhere|nowhere|near me|please|welcome|available|found|unknown|undefined|address|location|test|hello|thank|thanks|where|what|when|how|want|looking|live|best|very|just|call|meet|email|phone|click|visit|website|open now)\b/i
const legalStrip =
  /\b(?:incorporated|inc|ltd|limited|corp(?:oration)?|gmbh|ll[cp]|plc|sarl|srl|s\.a|b\.v|sp\.? z o\.?o|holdings|partners|advis[eo]rs|technologies|logistics|consulting|ventures|capital management)\.?$/i
const business =
  /\b(?:incorporated|inc|ltd|limited|corp(?:oration)?|gmbh|ll[cp]|plc|sarl|srl|s\.?a|b\.?v|ag|ab|as|sp\.? z o\.?o|holdings|partners|advis[eo]rs|technologies|logistics|consulting|ventures|capital management)\.?$/i
const commercial =
  /\b(?:saas|company|solutions|enterprises|holdings|systems|partners|consulting|logistics|software|agency|ventures|capital|technologies|tech|digital|media|studios?|group|services|industries|foundation|association|productions?)\b/i
const identifier =
  /^(?:inv(?:oice)?|order|ticket|sku|acct|account|po|ref|id|vat|case|item|serial|tracking|customer|product|receipt|booking|reservation|sha\d*|bestellung|注文番号)[\s#.:/_-]+(?!box\b)(?=\w*\d)[\w#./ -]+$/i
const workMode =
  /^(?:remote|hybrid|distributed|wfh|work from home|sales team|virtual|flexible)(?:$|\s*[-–—(/]|\s+(?:in|only|team)\b)/i
const quantity = /^\d+(?:\.\d+)?\s*(?:[kmgt]i?b|kg|lbs?|m²|cm|km|hz|mhz|ghz)$/i

export function locationText(text) {
  let s = text.trim()
  // Drop a business recipient only if a house number or separate street
  // and locality fields follow it.
  const comma = s.indexOf(",")
  if (comma > 0 && legalStrip.test(s.slice(0, comma)) && /[\d,]/.test(s.slice(comma + 1)))
    s = s.slice(comma + 1).trim()
  if (s.startsWith("<")) s = s.replace(/^<([a-z]+)>([^<>]+)<\/\1>$/i, "$2")
  if (s.includes("&")) s = s.replace(/&([aeiouAEIOU])(?:uml|acute|grave|circ|tilde);/g, "$1")
  if (s.includes("Ã")) s = s.replace(/Ã([\x80-\xbf])/g, (_, c) => String.fromCharCode(c.charCodeAt(0) + 64))

  // Extract a proper name after a locative preposition in running prose.
  // A lowercase lead-in avoids splitting names like San Casciano in Val di Pesa.
  if (!/[@:/\d]/.test(s) && !business.test(s) && !workMode.test(s)) {
    const place =
      /(?:^|\s)\p{Ll}{2,}\s+(?:in|to|en|em|di|ở|в)\s+(\p{Lu}[\p{L}\p{M}’-]+(?: +\p{Lu}[\p{L}\p{M}’-]+)*)/u.exec(s)
    if (place) return place[1]
  }
  return s.replace(/^(?:ex-|我住在|我来自|我來自|אני גר ב)/, "")
}

export function confidence(s, f, evidence, top, second) {
  const full = f[3],
    edit = f[21],
    rank = f[18],
    poi = f[63],
    postal = f[59]
  const letters = f[0] * 8
  const qualified = f[34] && (f[32] || f[47] || f[72])
  const aligned = f[68] >= 2 || f[69] >= 2
  const code = f[40] && (f[39] || (poi && f[67]))
  const international = f[27] || /(?=[^\x00-\x7f])\p{L}/u.test(s)
  const named = /^\p{Lu}[\p{Ll}\p{M}]+(?:[- ’']\p{Lu}?[\p{Ll}\p{M}]+)*$/u.test(s)
  const landmark =
    /\b(?:bridge|palace|temple|castle|tower|square|garden|gardens|arch|gate|mount|cathedral|monument|statue|mosque|basilica|fort|falls|memorial|national park|stadium|beach|museum|airport|university|station|park)\b/i.test(
      s,
    )
  const phrase =
    /\b(?:house|home|work|my|our|your|street|avenue|road|place|central|main|market|cafe|bar|store|mall|office|hotel|hospital|restaurant|school|church|bank|pub|food|coffee|pizza|shop|center|centre|club|farm|business|library|building|enterprises|solutions|holdings|systems|industry|international|partners|design|media|digital|global|logistics|management|consulting|private|headquarters|factory|warehouse|supermarket|resort|garage|kitchen|boutique|construction|apartment|suite|floor|unit)\b/i.test(
      s,
    )
  // Give administrative context priority over incidental matches in prose.
  // A postal token alone needs its original national format or an exact ZIP.
  if (/^(.)\1{3,}$|([a-z])\2{3}|@|https?:|www\.|\.(?:com|org|net)\b/i.test(s)) return 0.01
  if (identifier.test(s) || workMode.test(s) || quantity.test(s)) return 0.01
  // AG, AB, SA, BV and AS can also be region or country codes. Only accept
  // these as qualifiers when the matched locality or postcode corroborates them.
  if (
    business.test(s) &&
    !(/(?:,|\s)[a-z]{2}\.?$/i.test(s) && !edit && (aligned || (qualified && f[17] && (f[78] || f[15] || f[68] >= 1 || postal))))
  )
    return 0.02
  if (!edit && f[47] && f[6] && f[7] && f[17] && f[32]) return 0.95
  const standalone = full && !edit && !f[8]
  if (standalone && !f[26] && !poi && ((rank && named && f[84]) || (f[2] && (rank >= 2 || f[84]))))
    return 0.88
  // The sight normalizer drops articles in many languages. In mixed
  // scripts this can leave only a personal name matching a small town.
  if (standalone && f[65] && f[64] < 1 && !f[84] && f[27] && /[a-z]/i.test(s))
    return 0.06
  // An exact major city can precede delivery instructions or a unit number,
  // but reject commercial or SaaS labels unless corroborated as an address.
  if (!standalone && !edit && rank >= 2 && f[4] && !f[26] && f[7] && !f[16] && !postal && !commercial.test(s)) return 0.72
  if (!edit && f[27] && f[47] && f[4] && f[7] && letters >= 3) return 0.72
  if (!edit && f[8] && (f[87] || (rank && f[42] && f[43]) || (f[69] && f[70] === 2))) return 0.91
  if (f[86] && (full || f[42] || (f[5] && f[43]) || aligned)) return 0.73
  // A region or a comma-delimited country code can itself be an
  // ordinary word (East Java, Petaling Jaya, MY).
  if (full && !edit && !f[8] && f[13] && (f[38] || f[66]) && f[2]) return 0.94
  if (aligned && !edit && rank && f[15] && f[32]) return 0.95
  if (/^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|n[./ ]?a|[a-z]+\d{1,3}|(\w+)\s+\1)$/i.test(s) && !f[83]) return 0.03
  const airport = (f[67] || f[39]) && (f[40] || f[64] > 1 || /airport/i.test(s))
  const region = f[37] || f[38] || f[66]
  const major = rank >= 2 || (poi && f[64] >= 1.5)
  const strong = rank || region || airport || (poi && f[64] >= 1)
  if (
    /\b(?:news|post|times|daily|maps|athletics|sports|league|players|game|media|banking|dollars?|stock|stocks|price|app|book|movies?|songs?|lyrics|football|basketball|soccer|flight|travel|food|pizza|cuisine|shopping|restaurants?|hotels?|united fc|fc|ltd|inc|llc|corp|group|systems|solutions|partners|consulting|insurance|finance|investments|industries|foundation|association|digital|agency|studio|studios|technologies|tech|production|productions|enterprises|online|incorporated|saas|company|software)\b/i.test(
      s,
    ) &&
    !(standalone && poi && f[2] && f[64] >= 1.5) &&
    !aligned
  )
    return 0.025
  if (/^(?:[A-Za-z]\s+){2,}[A-Za-z]$|^(?:no |not |i |my |our |the (?:sun|moon|beach|world)$)/i.test(s))
    return 0.03
  if (/^(?:go to|in the|us vs|back to|made in|send to)\b/i.test(s)) return 0.04
  if (
    prose.test(s) ||
    (/\b(?:i|we|you|they|not|is|are|was|my|our|your|his|her|their|walking|weather|flights|tickets|nearby)\b/i.test(
      s,
    ) &&
      !standalone &&
      !f[8])
  )
    return 0.04
  const special = full && poi && f[2] && f[64] >= 1.5 && !f[65] && !f[66] && !f[12]
  // A bare two-letter state abbreviation can equally be an ISO
  // country code or initials. Require a locality to resolve it.
  if (standalone && f[40] && f[13] && f[66] && f[31] && !f[84]) return 0.06
  if (standalone && f[40] && f[67] && f[84] && !ordinary(s)) return 0.94
  if (standalone && special && named && !genericPhrase(s)) return 0.87
  if (ordinary(s) || nonPlace.test(s)) {
    if (standalone && named && rank && f[19] && !f[26] && nonPlace.test(s) && !ordinary(s)) return 0.8
    if (standalone && f[37] && f[40] && (letters > 2 || s === "US")) return 0.89
    return 0.025
  }
  if (
    /^(?:[a-z]{1,3}[#._/-]\d+|\d{1,3}(?:[. -]\d{1,3}){2,}|\d{7,}|[a-z]{1,3}\s+[a-z]{1,3})$/i.test(s) &&
    !(f[83] || f[61] || rank || f[84] || (full && major))
  )
    return 0.04
  if (genericPhrase(s) && !(special || (standalone && (f[37] || rank >= 2)))) return 0.03
  if (f[8] && !f[83]) {
    if (/^[a-z]{1,4}[-_#/]?\d+$/i.test(s) && !f[61]) return 0.025
    if (
      /^\d{1,6}[a-z]?\s+[^,\d]+\s(?:st|rd|ln|ave|blvd|dr|street|avenue|road|lane|drive|way|court|place|boulevard|highway)\.?$/i.test(
        s,
      ) &&
      !(full && poi && f[64] >= 1 && !genericPhrase(s.replace(/^\d+[a-z]?\s+/i, "")))
    )
      return 0.04
  }
  if (postal) {
    if (f[85] && !aligned) return 0.05
    // Example addresses often use consecutive digits. Do not turn a
    // sequence or a repeated pair into a specific ZIP without context.
    const digits = s.replace(/[ -]/g, "")
    if (/^\d{4,}$/.test(digits) && ("01234567890".includes(digits) ||
        "9876543210".includes(digits) || /^(\d\d)\1+\d?$/.test(digits))) return 0.05
    if (f[83] || aligned || f[72] || f[61]) return 0.96
    if (!f[1]) return !f[60] && letters === 5 && f[81] ? 0.64 : 0.05
    return f[75] && letters >= 4 && (f[15] || f[79]) ? 0.8 : 0.08
  }
  if (f[8] && (aligned || evidence & 8 || f[82])) return 0.97
  if (qualified && !f[47] && !rank && !poi && !edit && f[20] && !aligned && ordinary(s.split(/\s+/)[0]))
    return 0.06
  if (
    qualified &&
    (letters >= 4 || international || strong || code) &&
    (!edit || f[32]) &&
    (f[47] || f[32] || f[14] > 1 || f[15] > 1)
  )
    return 0.92
  if (full && poi && f[2] && (special || landmark || f[64] > 1.25 || (f[12] && f[64] >= 1))) return 0.89
  if (!edit && !f[12] && letters >= 4) {
    if (f[8] && f[43] && f[5] && (f[11] || f[42])) return 0.9
    if (full && f[8] && /(?:^|\s)\d{4,6}(?:\s|$)/.test(s)) return 0.89
    if (
      f[32] &&
      /^(?:near |in |downtown |city of |town of |central )| (?:city|district|area|province|region|county|state|prefecture)$/i.test(
        s,
      )
    )
      return 0.86
  }
  if (rank && !edit && f[4] && / (?:international |regional )?airport$/i.test(s)) return 0.78
  if (full && !edit && f[8] && rank && /\b\d{4,6}\b/.test(s)) return 0.84
  if (!edit && f[15] && f[17] && f[78] && rank) return 0.88
  if (poi && f[2] && !edit && ((aligned && f[71] > 1) || (landmark && f[32]))) return 0.9
  if (phrase && !aligned && !rank && !airport) return 0.05
  if (standalone) {
    if (international || (region && letters > 2) || (airport && major && letters === 3)) return 0.97
    if (letters <= 3) {
      if (/^([A-Z])\1+$/.test(s) && !f[37]) return 0.04
      if (/^[a-z]+$/.test(s) && f[26] && !f[84] && !region && !f[45]) return 0.06
      if ((rank && named && !f[26]) || rank >= 2 || (f[84] && (named || (f[40] && major)))) return 0.91
      return f[40] &&
        ((f[37] && letters > 2) ||
          (airport && major) ||
          /^(US|UK|GB|EU|AU|CA|DE|FR|IT|JP|CN|IN|NZ|BR|ZA)$/.test(s))
        ? 0.79
        : 0.04
    }
    if (f[2] && !f[12] && letters >= 6 && (f[65] || f[66] || (poi && strong) || f[26])) return 0.75
    if (rank || (f[84] && !f[12]) || (poi && major && named)) return 0.91
    // Short lowercase words collide with unranked towns. Keep a
    // corroborated match, a proper name, or an explicit regional hint.
    if (evidence & 2 && !f[12] && (named || f[40] || f[13] || f[2] || letters >= 7)) return 0.86
    if (letters >= 5 && named && (strong || f[65])) return 0.64
    if (f[26] && named && !f[20] && letters >= 6) return 0.65
    return 0.09
  }
  if (full && edit && !f[8]) {
    // Without context, a substitution in a short word or two edits
    // in a common word can manufacture a plausible city almost anywhere.
    if (f[74] && !named && !international) return 0.06
    if (letters <= 5 && (f[49] || f[50]) && !named && !international) return 0.07
    if (rank >= 2 && letters >= 4) return 0.82
    if (letters >= 6 && !f[74] && (f[22] || f[23] || f[25] || f[24]) && (rank || named || top > second + 1))
      return 0.68
    if (letters >= 8 && !f[49] && top > second + 1 && (named || rank)) return 0.55
    return 0.07
  }
  if (f[82] || (airport && landmark)) return 0.94
  if (aligned && (f[47] || f[32] || rank || international)) return 0.88
  if (!edit && (f[47] || (international && f[32]) || f[11]) && (rank || letters >= 5) && !f[12] && !f[30]) return 0.76
  // Matching just "park" or "station" says nothing about an
  // unrecognized name in front of it.
  if (!edit && strong && landmark && letters >= 4 && (rank || major) && (f[2] || f[4])) return 0.74
  return 0.08
}

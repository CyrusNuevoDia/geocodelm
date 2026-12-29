function fold(text) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .replace(/ł/g, "l")
    .replace(/[đð]/g, "d")
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ß/g, "ss")
    .replace(/þ/g, "th")
    .replace(/[^\p{L}]/gu, "")
}
function hash(s, seed = 0) {
  let h = 0x811c9dc5 ^ seed
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return mix(h)
}
function mix(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return (x ^ (x >>> 16)) >>> 0
}
// A key selects one short band in a binary linear system. Solving once at
// build time stores the value and membership check without storing the key.
function probe(key, seed, n, out) {
  const x = hash(key, seed),
    y = hash(key, seed + 123456789)
  out[0] = Math.floor((x / 4294967296) * (n - 127))
  out[1] = y | 1
  out[2] = mix(x + y)
  out[3] = mix(x - y)
  out[4] = mix(y + 12345)
  out[5] = mix(y - x + 333)
}
function lookup(table, key) {
  const { n, at, slots, seed, mask, bits, scratch: q } = table
  probe(key, seed, n, q)
  let v = 0
  for (let j = 1; j <= 4; j++) {
    let b = q[j],
      pos = q[0] + 32 * j - 1
    if (slots) {
      while (b) {
        v ^= slots[pos - Math.clz32(b & -b)]
        b &= b - 1
      }
    } else
      while (b) {
        v ^= at(pos - Math.clz32(b & -b))
        b &= b - 1
      }
  }
  return ((v ^ q[5]) & mask) === 0 ? v >>> bits : -1
}

// A bit per observed continuation, including a boundary symbol. This
// excludes impossible spellings before the more expensive dictionary probe.
const contexts = 27 ** 3

// Follow only 4-grams attested in the canonical place list. After using
// the second edit, the unchanged suffix must be legal all the way to
// the word boundary. This also handles two omitted letters.
function repair(s, spell, visit) {
  if (!/^[a-z]{5,32}$/.test(s)) return
  const n = s.length
  // Once both edits are spent, only the next three transitions depend on
  // the corrected prefix. Later failures cannot be repaired by this path.
  let lastBad = -1,
    prefix = 0
  for (let i = 0; i <= n; i++) {
    const c = i === n ? 0 : s.charCodeAt(i) - 96
    if (!(spell[prefix] & (1 << c))) lastBad = i
    prefix = (prefix * 27 + c) % contexts
  }
  let remaining = 40000
  function search(i, prefix, word, left) {
    if (--remaining < 0) return
    if (!left) {
      if (i + 3 <= lastBad) return
      for (let p = i; p < n && p < i + 3; p++) {
        const c = s.charCodeAt(p) - 96
        if (!(spell[prefix] & (1 << c))) return
        prefix = (prefix * 27 + c) % contexts
      }
      if (i + 3 < n || spell[prefix] & 1) {
        const form = word + s.slice(i)
        if (form !== s) visit(form, 7)
      }
      return
    }
    const mask = spell[prefix]
    const x = s.charCodeAt(i) - 96
    if (i < n && mask & (1 << x)) search(i + 1, (prefix * 27 + x) % contexts, word + s[i], left)
    if (s[i] === s[i + 1] && i < n) search(i + 1, prefix, word, left - 1)
    if (i + 1 < n && s[i] !== s[i + 1]) {
      const y = s.charCodeAt(i + 1) - 96
      const mid = (prefix * 27 + y) % contexts
      if (mask & (1 << y) && spell[mid] & (1 << x))
        search(i + 2, (mid * 27 + x) % contexts, word + s[i + 1] + s[i], left - 1)
    }
    for (let bits = mask & ~1; bits; bits &= bits - 1) {
      const c = 31 - Math.clz32(bits & -bits)
      const ch = String.fromCharCode(c + 96)
      const next = (prefix * 27 + c) % contexts
      if (ch !== s[i - 1]) search(i, next, word + ch, left - 1)
      if (i < n && Math.abs(keyboard.indexOf(ch) - keyboard.indexOf(s[i])) === 1)
        search(i + 1, next, word + ch, left - 1)
    }
  }
  search(0, 0, "", 2)
}

// Check a proposed one-edit spelling before probing the ribbon. All
// spellings produced by edits() are ASCII letters, so no folding is needed.
function possible(s, spell) {
  let prefix = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i) - 96
    if (!(spell[prefix] & (1 << c))) return false
    prefix = (prefix * 27 + c) % contexts
  }
  return (spell[prefix] & 1) !== 0
}

const keyboard = "qwertyuiop asdfghjkl zxcvbnm"
function edits(s, spell, visit) {
  const n = s.length
  if (n < 3 || n > 34 || /[^a-z]/.test(s)) return
  let prefix = 0
  for (let i = 0; i <= n; i++) {
    const mask = spell[prefix]
    const l = s.slice(0, i),
      r = s.slice(i)
    if (i < n) {
      if (s[i - 1] !== s[i]) visit(l + r.slice(1), s[i + 1] === s[i] ? 2 : 1)
      if (i + 1 < n && s[i] !== s[i + 1]) visit(l + s[i + 1] + s[i] + r.slice(2), 3)
    }
    // Only emit letters that can follow this prefix in a canonical
    // name. After the first impossible transition, later edits are futile.
    for (let bits = mask & ~1; bits; bits &= bits - 1) {
      const j = 96 + 31 - Math.clz32(bits & -bits)
      const c = String.fromCharCode(j)
      if (c !== s[i - 1]) visit(l + c + r, 4)
      if (i < n && c !== s[i]) {
        const neighbor = Math.abs(keyboard.indexOf(c) - keyboard.indexOf(s[i])) === 1
        visit(l + c + r.slice(1), neighbor ? 5 : 6)
      }
    }
    const next = s.charCodeAt(i) - 96
    if (!(mask & (1 << next))) break
    prefix = (prefix * 27 + next) % contexts
  }
}
// Postal abbreviations disappear in datasets that store numeric admin IDs.
// Scope them to their country, since e.g. WA and PA have multiple meanings.
const adminCodes = {
  BR: "acre ac alagoas al amapa ap amazonas am bahia ba ceara ce federaldistrict df espiritosanto es goias go maranhao ma matogrosso mt matogrossodosul ms minasgerais mg para pa paraiba pb parana pr pernambuco pe piaui pi riodejaneiro rj riograndedonorte rn riograndedosul rs rondonia ro roraima rr santacatarina sc saopaulo sp sergipe se tocantins to",
  IN: "andhrapradesh ap assam as bihar br chhattisgarh cg delhi dl goa ga gujarat gj haryana hr himachalpradesh hp jammuandkashmir jk jharkhand jh karnataka ka kerala kl madhyapradesh mp maharashtra mh manipur mn meghalaya ml mizoram mz nagaland nl odisha od punjab pb rajasthan rj sikkim sk tamilnadu tn telangana ts tripura tr uttarpradesh up uttarakhand uk westbengal wb",
  MX: "mexicocity cdmx bajacalifornia bc chihuahua chih guanajuato gto jalisco jal mexico mex nuevoleon nl puebla pue queretaro qro sinaloa sin sonora son tabasco tab veracruz ver yucatan yuc zacatecas zac",
}
for (const cc in adminCodes) {
  const pairs = adminCodes[cc].split(" ")
  const codes = new Map()
  for (let i = 0; i < pairs.length; i += 2) codes.set(pairs[i], pairs[i + 1])
  adminCodes[cc] = codes
}

// Local administrative names absent from the English region labels.
const localRegions = {
  DE: {
    bavaria: "bayern",
    northrhinewestphalia: "nordrheinwestfalen",
    hesse: "hessen",
    saxony: "sachsen",
    lowersaxony: "niedersachsen",
    saxonyanhalt: "sachsenanhalt",
    thuringia: "thuringen",
  },
  CL: { loslagosregion: "lagos", santiagometropolitan: "santiago" },
  IT: { piedmont: "piemonte", tuscany: "toscana", lombardy: "lombardia", sicily: "sicilia" },
}
// A weak country prior for addresses containing no distinctive road type.
// Compare letter pairs with the global background. Saturate long streets
// so that a foreign street name cannot override a town and postal code.
function addressLanguage(text, profiles) {
  const input = fold(text)
  if (!/^[a-z]{5,}$/.test(input)) return () => 0
  const cache = new Map()
  return (cc) => {
    if (cache.has(cc)) return cache.get(cc)
    const profile = profiles[cc]
    if (!profile) return 0
    let value = 0
    for (let i = 1; i < input.length; i++) {
      value += profile.charCodeAt((input.charCodeAt(i - 1) - 97) * 26 + input.charCodeAt(i) - 97) - 80
    }
    const score = Math.max(-2, Math.min(2, value / (4 * Math.sqrt(input.length))))
    cache.set(cc, score)
    return score
  }
}
// Shared street words are weak country evidence. A distinctive postal
// format is stronger, especially where a street name is in another language.
const conventions = [
  [
    "US",
    /\b(?:street|st|avenue|ave|road|rd|lane|ln|blvd|drive|dr|highway|hwy|court|ct|parkway|pkwy|way|trail|terrace|suite|apt|north|south|west|east|county road|township|circle|cir|boulevard|place|pl|loop|turnpike|expressway)\b/i,
  ],
  [
    "AU NZ",
    /\b(?:street|st|avenue|ave|road|rd|lane|drive|dr|highway|hwy|court|crescent|cres|parade|terrace|close|grove|place|esplanade|circuit|pde|way)\b.*\b\d{4}\b/i,
  ],
  [
    "FR",
    /\b(?:rue|chemin|all[eé]e|impasse|route|boulevard|avenue|quai|lotissement|r[eé]sidence|place|cedex|lieu[ -]dit|hameau|faubourg|sentier|passage|cours|bis|mont[eé]e|rond-point|promenade|chemin rural|voie|villa)\b.*\b\d{5}\b|\b(?:rue|chemin|all[eé]e|impasse|route de|boulevard de|avenue de|quai|lotissement|r[eé]sidence|place de|cedex|lieu[ -]dit)\b/i,
  ],
  ["BE CH LU", /\b(?:rue|chemin|chauss[eé]e|avenue|boulevard|place|route)\b.*\b\d{4}\b/i],
  [
    "DE AT CH",
    /(?:stra(?:ss|ß)e|gasse|weg|platz|str\.|ring\b|allee\b|markt\b|damm\b|steig\b|graben\b|hof\b|bach\b|g[äa]ssli\b|berg\b|\bam\b|\bauf der\b|\ban der\b|\bim\b|\bzum\b|\bzur\b)/i,
  ],
  [
    "IT",
    /\b(?:via|viale|piazza|piazzale|corso|vicolo|strada|largo|frazione|contrada|borgo|piazzetta|lungomare|salita|vico|provinciale|statale)\b|località/i,
  ],
  [
    "ES MX",
    /\b(?:calle|avenida|camino|carretera|plaza|paseo|urbanizaci[oó]n|traves[ií]a|calzada|cerrada|privada|colonia)\b/i,
  ],
  [
    "ES",
    /\b(?:carrer|avinguda|passeig|plaça|rambla|calleja|pol[ií]gono|rua de|kalea|carretera de|cam[ií]|barrio)\b/i,
  ],
  [
    "BR PT",
    /\b(?:rua|travessa|pra[cç]a|estrada|rodovia|alameda|bairro|largo|loteamento|beco|vila|residencial)\b/i,
  ],
  ["BR", /\b(?:cep|quadra|jardim|fazenda|rodovia|conjunto|apartamento|lote)\b/i],
  [
    "NL BE",
    /(?:straat|plein|laan|dijk|gracht|singel|kade|steeg|plantsoen|steenweg|wegel|akker|markt|dreef|hof|park|pad|dorp|plaats|poort|baan|veld|dam)\b/i,
  ],
  [
    "DK NO",
    /(?:vej|gade|gate|gata|veien|vegen|alleen|v[æa]nget|bakken|plassen|svingen|stien|stranda|veger|grenda)\b/i,
  ],
  ["SE", /(?:vägen|gatan|gränd|stigen|backen|leden|torget|ängen|allén|väg|gata|vägar)\b/i],
  ["FI", /(?:tie|katu|polku|kuja|raitti|rinne|kaari|maantie|puisto|aukio)\b/i],
  ["PL", /\b(?:ulica|ul|aleja|aleje|osiedle|plac|rondo|skwer)\b|[łńśźż]/i],
  ["CZ SK", /[řěůčšžďť]|\b(?:náměstí|námestie|nábřeží|třída|ulice|hlavní|hlavná|silnice|pražská)\b/i],
  ["HU", /\b(?:utca|tér|körút|köz|fasor|sor|krt|parkja|rakpart)\b|út(?:ja)?\b/i],
  ["RO", /\b(?:strada|bulevardul|calea|intrarea|aleea|sectorul|satul|comuna|[sș]oseaua|pia[tț]a)\b|[ășț]/i],
  ["TR", /\b(?:mahallesi|sokak|caddesi|mah|cad|sk|bulvar[iı]|sok|blok)\b|sokağı/i],
  ["EE", /\b(?:tänav|tee|puiestee|maantee|mnt|küla)\b/i],
  ["LT", /\b(?:gatvė|prospektas|alėja|aikštė)\b|[ėų]/i],
  ["LV", /\b(?:iela|gatve|ceļš)\b/i],
  ["JP", /[ぁ-ヿ丁目番地都県〒]/],
  ["KR", /[가-힣]/],
  ["CN", /[街道路区省市镇号]/],
  ["RU UA", /[а-яё]/i],
  ["UA", /[їєґі]|вулиця|провулок/i],
  ["GR", /[α-ω]/i],
  [
    "IN",
    /[\u0900-\u0dff]|\b(?:nagar|marg|chowk|taluk|tehsil|pincode|mandal|gali|colony|taluka|bazaar|pin code|phase|sector|block|cross|layout)\b/i,
  ],
  ["TH", /[ก-๛]/],
  ["ID", /\b(?:jalan|jl|kecamatan|kabupaten|kota|desa|kelurahan|gang|dusun|kec|kab|raya|blok|rt|rw)\b/i],
  ["MY", /\b(?:jalan|lorong|persiaran|taman|kampung|bandar|lebuhraya)\b/i],
  [
    "SG",
    /\b(?:avenue|road|street|drive|lane|crescent|terrace|walk|place|close|view|jalan|lorong)\b.*\b\d{6}\b/i,
  ],
  ["VN", /đường|phường|quận|thành phố|huyện/i],
  ["PH", /\b(?:barangay|brgy|purok|sitio)\b/i],
  ["ZA", /\b(?:straat|weg|laan|street|road)\b.*\b\d{4}\b/i],
  ["CO", /\b(?:carrera|diagonal|transversal|calle|cra|cl)\b.*\b\d{6}\b/i],
  ["CL", /\b(?:avenida|calle|pasaje|camino)\b.*\b\d{7}\b/i],
  ["AE", /\b(?:makani|dubai|uae)\b|مكاني|دبي/i],
]
const postalFormats = [
  ["GB", /\b[a-z]{1,2}\d[a-z\d]? ?\d[a-z]{2}\b/i],
  ["CA", /\b[a-z]\d[a-z] ?\d[a-z]\d\b/i],
  ["NL", /\b\d{4}(?:[a-zA-Z]{2}| [A-Z]{2}(?= \p{L}{3}))\b/u],
  ["AU", /\b(?:NSW|VIC|QLD|SA|WA|TAS|NT|ACT)\s+\d{4}\b/i],
  ["US", /\b\d{5}-\d{4}\b/],
  ["BR", /\b\d{2}\.?\d{3}-\d{3}\b/],
  ["PT", /\b\d{4}-\d{3}\b/],
  ["JP", /\b\d{3}-\d{4}\b/],
  ["PL", /\b\d{2}-\d{3}\b/],
]
function addressCountries(text) {
  for (const [cc, re] of postalFormats) if (re.test(text)) return new Set([cc])
  // Street names in local scripts don't need every Latin suffix check.
  if (!/[a-z]/i.test(text)) {
    if (/[가-힣]/.test(text)) return new Set(["KR"])
    if (/[ぁ-ヿ丁目番地都県〒]/.test(text)) return new Set(["JP"])
    if (/[一-龥]/.test(text)) return new Set(["CN", "TW", "HK", "MO"])
    if (/[ก-๛]/.test(text)) return new Set(["TH"])
    if (/[а-яё]/i.test(text)) {
      if (/[їєґі]|вулиця|провулок/i.test(text)) return new Set(["UA"])
      if (/[ъ]|булевард|площад/i.test(text) && /\b\d{4}\b/.test(text)) return new Set(["BG"])
      return new Set(["RU", "UA", "BY", "KZ"])
    }
  }
  const list = new Set()
  for (const [codes, re] of conventions) if (re.test(text)) for (const cc of codes.split(" ")) list.add(cc)
  if (!list.size && /\b\d{3} \d{2}\b/.test(text)) return new Set(["SE", "CZ", "SK"])
  return list
}
// Synthetic non-geographic vocabulary. A personal name or common noun
// can match a town perfectly, so require context for these collisions.
const commonWords = new Set(
  `
  john jane joe alex alexander alice amy andrew anna anthony ben bill bob brian carol charles chris christopher
  dan daniel david dave elizabeth emily emma eric frank george grace harry henry jack james jennifer jessica
  jim joseph josh julia kate kevin laura linda lisa lucy mark maria martin mary matt matthew michael mike
  nick oliver paul peter richard robert rose ryan sam sarah steve steven susan thomas tom william
  smith jones jackson miller johnson williams davis wilson anderson moore taylor thompson harris clark
  january february march april may june july august september october november december
  monday tuesday wednesday thursday friday saturday sunday yesterday morning evening night week weekend
  spring summer autumn fall winter sunny rain storm snow hot cold weather wind rainbow cloud sky
  pink yellow grey gray purple gold silver light dark tree wood grass sand rock stone fire air star moon
  bird dog cat fish horse bear lion tiger fox wolf duck chicken mouse eagle rabbit sheep cow bird deer
  venus jupiter saturn mercury pluto galaxy universe space planet peace hope joy faith luck dream life death
  bread milk wine beer tea cheese cake chicken juice salt sugar honey chocolate rice fruit tomato lemon banana
  android tesla ford toyota nike disney walmart starbucks mcdonalds meta uber twitter instagram linkedin
  windows linux python java rust ruby docker chatgpt openai code science math education school sports art
  news video movie game car train bike bus boat flight train plane airport money united national international
  aaa abc def xyz lol omg brb idk asap fyi tba tbd tbc btw wtf qwe asd cnn nyt bbc nasa atm usb
  usd eur cad aud gbp apps api sql html http pdf gps ceo nba nfl vip cpu gpu computer website tech
  utc gmt edt pdt cdt mdt cet bst pst cst mst mail email post letter balloon strawberry sauce
  driver manager engineer developer designer customer client visitor user admin acme grocery hardware
  pasta dinner breakfast lunch soup cheese meat goods great better good worst terrible bad perfect
  cathedral castle square bridge fountain tower highway freeway boulevard mountains parks oceans
  sample random example demo hidden unavailable anonymous unspecified internet internet noise null nan idk
  random testing text lorem ipsum blank nothing empty invalid street road island country village county district
  english french german spanish italian mexican japanese chinese indian korean greek russian dutch american
  saint santa san las los villa port mount metropolitan college avenue lane terrace boulevard shopping mall
  temple town hall sunset sunrise union freedom liberty capital heaven chase target alfred simon serena mason
  cinema theater theatre family plain high low short more less fast slow daily walk running swimming golf
  wedding trip travel school lessons story paper office desk chair table cash power lead front mine corn rice
  inside outside nearby everywhere anywhere nowhere east west north south right left up down stop start
`
    .trim()
    .split(/\s+/),
)
function ordinary(s) {
  const words = s.toLowerCase().replace(/^the /, "").split(/\s+/)
  return words.length <= 3 && words.every((w) => commonWords.has(w))
}

// A chain of qualifiers and feature types can itself be a registered
// sight, even when the query lacks any identifying name.
const types = new Set(
  `
  a an the and or de del la of in on at to for my our your his their local near me here this that no
  big small old new town central first second third main high low upper lower middle down downtown
  federal university state city town village county district national international regional public private
  north south east west northern southern western eastern grand royal green blue red white black
  face cross star rock point front side top end home world earth office work airport airport terminal bus train metro railway police station mall center
  centre hall place shop store hotel house hospital school church bank market street road avenue drive lane
  library art medical civic community building international green red blue white black united general
  hill lake garden river royal golden silver saint north south valley capital colonial metro east west
  residence station garden square tower palace castle plaza beach temple church museum mosque theater
  memorial monument hospital university college cathedral school club stadium hotel resort apartments
  restaurant cafe bar club library park square museum garden theatre beach stadium bridge farm building
  test example unknown random sample data anywhere somewhere name address somewhere anywhere nowhere
`
    .trim()
    .split(/\s+/),
)
function genericPhrase(s) {
  const tokens = s.toLowerCase().split(/[\s,.-]+/)
  return tokens.length > 1 && tokens.every((w) => types.has(w))
}
// A postcode or a two-letter ISO code in a sentence isn't enough to make
// that sentence a location. Keep the rejection tests separate from ranking.
const nonPlace =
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

function locationText(text) {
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

function confidence(s, f, evidence, top, second) {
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

const makePrint=(()=>{const LETTERS = {
  ß: "ss",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  æ: "ae",
  œ: "oe",
  ı: "i",
  þ: "th",
  ħ: "h",
  ŧ: "t",
  ŋ: "n",
  ə: "a",
  ʻ: "",
  ʼ: "",
  "’": "",
  ى: "ي",
  ی: "ي",
  ک: "ك",
  ة: "ه",
}
const SPECIAL = new RegExp(`[${Object.keys(LETTERS).join("")}]`, "g")
// Accents of Latin, Greek and Cyrillic, kana voicing, and Arabic and Hebrew vowel points. Marks in Indian and South-East Asian scripts are vowels, so they stay.
const ACCENTS = /[\u0300-\u036f\u3099\u309a\u064b-\u065f\u0670\u0591-\u05c7]+/g
const PLAIN = /^[a-z0-9 ]*$/

/** Lower case without accents, words separated by one space. Commas, brackets and the like become ",". */
function fold(text) {
  const lower = text.toLowerCase()
  if (PLAIN.test(lower) && !lower.includes("  ")) return lower.trim()
  return lower
    .normalize("NFKD")
    .replace(ACCENTS, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(SPECIAL, (c) => LETTERS[c])
    .replace(/[,;/|()[\]{}\n\t、，；（）「」【】]+/g, ",")
    .replace(/[^\p{L}\p{M}\p{N},]+/gu, " ")
    .replace(/ ?,[ ,]*/g, ",")
    .replace(/^[ ,]+|[ ,]+$/g, "")
}

const RUNS_ON =
  /[\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/

// Turns a name of a sight into the key it is stored and looked up under, so that "Museo del Prado", "Prado Museum" and "the prado museum" are one.
// The builder and the reader both use this, so a change here means new packs.

/** Words that people leave out or write in another language. */
const DULL = new Set(
  "the of de la le les du des d l and et y e und der die das den dem del della delle dei degli di da do dos das el los las il lo i gli in at a an en im am zu zum zur von vom van het op al s på och og w na v u z ve ja dan".split(
    " ",
  ),
)

const ALL = { sort: true, words: true, endings: true, loose: true }

function keyMaker({ words, endings }, steps = ALL) {
  const meaning = Object.setPrototypeOf(words, null),
    ends = new Map(Object.entries(endings))
  const longest = Math.max(0, ...[...ends.keys()].map((e) => e.length))
  const seen = new Map()
  /** "nikolaikirche" is "nikolai" and "church". */
  function parts(word) {
    const known = steps.words ? meaning[word] : undefined
    if (known) return [known]
    if (steps.endings)
      for (let n = Math.min(longest, word.length - (RUNS_ON.test(word) ? 1 : 3)); n > 0; n--) {
        const end = ends.get(word.slice(-n))
        if (end) return [...parts(word.slice(0, -n)), end]
      }
    return [word]
  }
  /** Spellings that people mix up, and that hardly ever tell two sights apart. */
  const loose = (word) =>
    steps.loose && /^[a-z]{4,}$/.test(word)
      ? word
          .replace(/ph/g, "f")
          .replace(/ck|c(?![eiyh])|q/g, "k")
          .replace(/y/g, "i")
          .replace(/z/g, "s")
          .replace(/w/g, "v")
          .replace(/(?<=[^aeiou])h/g, "")
          .replace(/(.)\1+/g, "$1")
      : word
  function read(word) {
    const known = seen.get(word)
    if (known) return known
    if (seen.size >= 1024) seen.clear()
    const out = parts(word).map(loose)
    seen.set(word, out)
    return out
  }
  return (name) => {
    const all = fold(name.replace(/\([^)]*\)/g, " "))
      .split(/[ ,]+/)
      .filter(Boolean)
    const kept = steps.sort ? all.filter((w) => !DULL.has(w)) : all
    const out = (kept.length ? kept : all).flatMap(read)
    return steps.sort ? [...new Set(out)].sort().join(" ") : out.join("")
  }
}

function hash(key) {
  let [a, b] = [0x811c9dc5, 0x9e3779b9]
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x85ebca6b)
    b ^= b >>> 13
  }
  a = Math.imul(a ^ (a >>> 15), 0x2c1b3c6d)
  b = Math.imul(b ^ (b >>> 16), 0xc2b2ae35)
  return [(a ^ (a >>> 13)) >>> 0, (b ^ (b >>> 14)) >>> 0]
}

function makePrint(words) {
  const key = keyMaker(words)
  return (s) => hash(key(s))[1] & 0xfffffff
}

return makePrint})()
function openSights(bytes) {
  const decoder = new TextDecoder()
  let p = bytes.indexOf(10) + 1
  const [countries, count, n, len] = JSON.parse(decoder.decode(bytes.subarray(0, p - 1)))
  const print = makePrint(JSON.parse(decoder.decode(bytes.subarray(p, (p += len)))))
  const coords = new DataView(bytes.buffer, bytes.byteOffset + p, count * 7)
  function delta(i) {
    const z = coords.getUint8(i) | (coords.getUint8(2 * count + i) << 8)
    return (z >>> 1) ^ -(z & 1)
  }
  // Checkpoint the two signed delta streams every 32 sights.
  const ys = new Uint16Array(Math.ceil(count / 32)),
    xs = new Uint16Array(ys.length)
  for (let i = 0, a = 0, b = 0; i < count; i++) {
    a += delta(i)
    b += delta(count + i)
    if (!(i & 31)) {
      ys[i >> 5] = a
      xs[i >> 5] = b
    }
  }
  p += count * 7
  const offsets = new Uint32Array(16385)
  const buckets = p
  for (let i = 0, b = 0, h = 0; h < 1048576; b++) {
    if (bytes[p + (b >> 3)] & (1 << (b & 7))) i++
    else if (!(++h & 63)) offsets[h >> 6] = i
  }
  p += Math.ceil((n + 1048576) / 8)
  const low = new DataView(bytes.buffer, bytes.byteOffset + p, bytes.length - p)
  return (name) => {
    const k = print(name),
      h = k >>> 8
    // The bucket bitmap is unary. Sample one starting position per 64
    // buckets and scan only the tail of that block.
    let j = offsets[h >> 6],
      bit = j + (h & ~63)
    for (let skip = h & 63; skip; bit++) {
      if (bytes[buckets + (bit >> 3)] & (1 << (bit & 7))) j++
      else skip--
    }
    for (; bytes[buckets + (bit >> 3)] & (1 << (bit & 7)); bit++, j++) {
      const pos = j * 26,
        off = pos >> 3,
        shift = pos & 7,
        v = low.getUint32(off, true) >>> shift
      if ((v & 255) !== (k & 255)) continue
      const id = (v >>> 8) & 262143
      let y = ys[id >> 5],
        x = xs[id >> 5]
      for (let i = (id & ~31) + 1; i <= id; i++) {
        y += delta(i)
        x += delta(count + i)
      }
      return {
        lat: (y & 65535) / 125 - 90,
        lng: (x & 65535) / 125 - 180,
        country: countries[coords.getUint8(count * 4 + id)],
        views: coords.getUint8(count * 5 + id) / 8 + 0.4375,
        kind: coords.getUint8(count * 6 + id),
      }
    }
  }
}
// Keep numeric codes sorted by country and width. Most of the world's postcodes
// share their digits with other countries, so the caller resolves them in context.
function openPostal(bytes) {
  const end = bytes.indexOf(10)
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end)))
  const groups = Array.from({ length: 10 }, () => [])
  const alpha = []
  const usRegions = new Set(
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(
      " ",
    ),
  )
  // Every 32nd row stores a position in each of the three delta streams.
  // Searching a block costs a few byte reads and saves ~6 MB of resident data.
  let p = end + 1
  function nextKey() {
    let n = bytes[p++]
    if (n < 128) return n
    n &= 127
    for (let shift = 7; ; shift += 7) {
      const b = bytes[p++]
      n |= (b & 127) << shift
      if (b < 128) return n
    }
  }
  function coord() {
    let z = bytes[p++]
    if (z === 255) z = bytes[p++] | (bytes[p++] << 8)
    return (z >>> 1) ^ -(z & 1)
  }
  function checkpoints(count, read) {
    const n = Math.ceil(count / 32)
    const values = new Int32Array(n),
      offsets = new Uint32Array(n)
    for (let i = 0, v = 0; i < count; i++) {
      v += read()
      if (!(i & 31)) {
        values[i >> 5] = v
        offsets[i >> 5] = p
      }
    }
    return { values, offsets }
  }
  function position(table, i) {
    let v = table.values[i >> 5]
    p = table.offsets[i >> 5]
    for (let j = i & 31; j; j--) v += coord()
    return v
  }
  function result(t, i, code, guess, precise) {
    const lat = position(t.lat, i) / 100
    const lng = ((((position(t.lng, i) % 36000) + 54000) % 36000) - 18000) / 100
    return { country: t.country, lat, lng, code, guess, precise }
  }
  let makaniExceptions
  for (const [country, digits, count, k, , , exceptions] of header) {
    if (country === "AE") makaniExceptions = exceptions
    let keys
    if (digits) keys = checkpoints(count, nextKey)
    else
      keys = new TextDecoder()
        .decode(bytes.subarray(p, (p += k)))
        .trimEnd()
        .split("\n")
    const lat = checkpoints(count, coord),
      lng = checkpoints(count, coord)
    const table = { country, count, keys, lat, lng }
    if (digits) groups[digits].push(table)
    else alpha.push(table)
  }
  return function postal(text) {
    const line = text
      .normalize("NFKC")
      .toUpperCase()
      .replace(/[‐‑‒–—−]/g, "-")
    if (!/\d/.test(line) && !/^(?:BM |MT )?[A-Z]{3,4}$/.test(text)) return []
    const hits = []
    function numeric(code, only, preferred = only, literal = code) {
      const value = +code
      if ((!value && only !== "AE") || !groups[code.length]) return
      for (const t of groups[code.length]) {
        const { country, keys, count } = t
        if (only ? country !== only : country === "AE") continue
        let lo = 0,
          hi = keys.values.length
        while (lo < hi) {
          const m = (lo + hi) >>> 1
          if (keys.values[m] <= value) lo = m + 1
          else hi = m
        }
        const block = Math.max(0, lo - 1)
        let i = block * 32,
          nearest = keys.values[block]
        p = keys.offsets[block]
        while (nearest < value && i + 1 < count) {
          const next = nearest + nextKey()
          if (country === "BR" || country === "CL" ? next > value : value - nearest <= next - value) break
          nearest = next
          i++
        }
        const guess = +(nearest !== value)
        if (guess) {
          if (code.length < 5) continue
          // Brazilian city records mark the start of a range of street CEPs.
          const span = country === "BR" ? 1e6 : country === "CL" ? 10000 : 1000
          const limit = country === "CN" ? 99 : country === "BR" || country === "CL" ? span : 5
          if (Math.abs(value - nearest) > limit || Math.floor(nearest / span) !== Math.floor(value / span))
            continue
        }
        hits.push(result(t, i, literal, guess, country === preferred))
      }
    }
    function letters(code, format) {
      const before = hits.length
      for (const t of alpha) {
        if (format && !format.includes(t.country)) continue
        let lo = 0,
          hi = t.count
        while (lo < hi) {
          const m = (lo + hi) >>> 1
          if (t.keys[m] < code) lo = m + 1
          else hi = m
        }
        if (t.keys[lo] === code) hits.push(result(t, lo, code, 0, !!format))
      }
      return hits.length > before
    }
    // Makani IDs can look like phone numbers. Only query the spatial
    // prefixes when the address explicitly indicates the Emirates.
    if (/\b(?:MAKANI|DUBAI|UAE|AE)\b|مكاني|دبي/.test(line)) {
      const match = /\b(\d{5})[ -]?(\d{5})\b/.exec(line)
      if (match) {
        const code = match[1] + match[2]
        const point = makaniExceptions?.[code]
        if (point)
          return [{ country: "AE", lat: point[0] / 100, lng: point[1] / 100, code, guess: 0, precise: true }]
        numeric(match[1].slice(0, 2) + match[2].slice(0, 2), "AE", "AE", code)
        if (hits.length) return hits
      }
    }
    // Tag split formats before extracting tokens. Otherwise a house
    // number or a right-hand fragment can beat the actual postcode.
    const parts =
      line
        .replace(/\b(\d{5})-\d{4}\b/g, "US$1")
        .replace(/\b(\d{2})\.?(\d{3})-(\d{3})\b/g, "BR$1$2$3")
        .replace(/\b(\d{4})-(\d{3})\b/g, "PT$1$2")
        .replace(/\b(\d{3})-(\d{4})\b/g, "JP$1$2")
        .replace(/\b(\d{2})-(\d{3})\b/g, "PL$1$2")
        .replace(/\b(\d{3}) (\d{2,3})\b/g, "$1$2")
        .replace(/\b([A-Z]{2})-(\d{3,8})\b/g, "$1$2")
        .match(/[A-Z0-9]+/g) || []
    for (let i = 0; i < parts.length; i++) {
      const token = parts[i],
        before = parts[i - 1] || "",
        after = parts[i + 1] || ""
      if (/^\d{3,8}$/.test(token)) {
        let preferred
        if (token.length === 5 && usRegions.has(before)) preferred = "US"
        if (token.length === 4 && /^(NSW|VIC|QLD|SA|WA|TAS|NT|ACT)$/.test(before)) preferred = "AU"
        if (
          token.length === 4 &&
          /^[A-Z]{2}$/.test(after) &&
          text.includes(token + " " + after) &&
          (!groups[4].some((t) => t.country === after) || parts[i + 2]?.length >= 3)
        )
          preferred = "NL"
        numeric(token, null, preferred)
        if (before.length === 2) letters(before + token)
      } else if (/\d/.test(token)) {
        if (/^[A-Z]\d[A-Z]$/.test(token) && /^\d[A-Z]\d$/.test(after) && letters(token, "CA")) continue
        if (
          /^[A-Z]{1,2}\d[A-Z\d]?$/.test(token) &&
          /^\d[A-Z]{2}$/.test(after) &&
          letters(token, "GB GG IM JE")
        )
          continue
        if (/^[A-Z](?:\d\d|6W)$/.test(token) && after.length === 4 && letters(token, "IE")) continue
        if (letters(token)) continue
        if (/^\d{4}[A-Z]{2}$/.test(token)) numeric(token.slice(0, 4), "NL")
        else if (/^[A-Z]{2}\d{4,8}$/.test(token)) numeric(token.slice(2), token.slice(0, 2))
        else if (/^[A-Z]\d{4}[A-Z]{3}$/.test(token)) numeric(token.slice(1, 5), "AR")
        else if (/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(token)) letters(token.slice(0, -3), "GB GG IM JE")
        else if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(token)) letters(token.slice(0, 3), "CA")
        else if (/^[A-Z](?:\d\d|6W)[A-Z0-9]{4}$/.test(token)) letters(token.slice(0, 3), "IE")
        else if (/^[A-Z]{3}\d{4}$/.test(token)) letters(token.slice(0, 3), "MT")
      } else if (parts.length === 1 || before === "BM" || before === "MT" || /^\d{4}$/.test(after))
        letters(token)
    }
    return hits
  }
}

const alphabet = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "yo",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
  і: "i",
  є: "ye",
  ј: "j",
  љ: "lj",
  њ: "nj",
  ћ: "c",
  ђ: "d",
  ґ: "g",
  ў: "u",
  џ: "dz",
  α: "a",
  β: "v",
  γ: "g",
  δ: "d",
  ε: "e",
  ζ: "z",
  η: "i",
  θ: "th",
  ι: "i",
  κ: "k",
  λ: "l",
  μ: "m",
  ν: "n",
  ξ: "x",
  ο: "o",
  π: "p",
  ρ: "r",
  σ: "s",
  ς: "s",
  τ: "t",
  υ: "y",
  φ: "f",
  χ: "ch",
  ψ: "ps",
  ω: "o",
}
function variants(s) {
  const a = new Set()
  if (/[а-яα-ωії]/.test(s)) {
    const v = Array.from(s, (c) => alphabet[c] ?? c).join("")
    a.add(v)
    a.add(
      v.replace(/kh/g, "h").replace(/zh/g, "z").replace(/ch/g, "c").replace(/sh/g, "s").replace(/ts/g, "c"),
    )
    a.add(v.replace(/ya/g, "ia").replace(/yu/g, "iu").replace(/iy$/, "y"))
    a.add(v.replace(/ii$/, "iy").replace(/skii/, "skiy").replace(/iya$/, "ia"))
    a.add(
      v
        .replace(/v/g, "w")
        .replace(/kh/g, "ch")
        .replace(/sh/g, "sch")
        .replace(/ts/g, "z")
        .replace(/ai/g, "ei"),
    )
    a.add(v.replace(/g/g, "h").replace(/i/g, "y"))
    a.add(v.replace(/ou/g, "u").replace(/ai/g, "e").replace(/mp/g, "b").replace(/nt/g, "d"))
  } else if (/[a-z]/.test(s)) {
    a.add(s.replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u").replace(/gj/g, "d"))
    a.add(s.replace(/(.)\1/g, "$1"))
    a.add(
      s.replace(
        /(shi|shih|city|town|village|county|district|municipality|province|oblast|prefecture|region|airport|internationalairport|station|central|centre|center|downtown)$/,
        "",
      ),
    )
    a.add(
      s.replace(
        /^(cityof|villede|santiago de|municipalityof|provincia|ciudadde|districtof|communeof|kommun|countyof|newtown)/,
        "",
      ),
    )
    a.add(s.replace(/(grad|abad|pur|burg|berg|ville|nagar|town)$/, ""))
    a.add(s.replace(/y/g, "i").replace(/j/g, "y").replace(/kh/g, "h").replace(/sh/g, "s").replace(/ch/g, "c"))
    a.add(s.replace(/v/g, "w").replace(/sh/g, "sch").replace(/k/g, "c"))
  }
  a.delete(s)
  a.delete("")
  return a
}


function romanize(s, visit) {
  if (!roman[s[0]] || s.length > 24) return
  let beam = [["", 0]]
  for (const c of s) {
    const options = roman[c]
    if (!options) return
    const next = []
    for (const [prefix, cost] of beam)
      for (const [suffix, penalty] of options) next.push([prefix + suffix, cost + penalty])
    next.sort((a, b) => a[1] - b[1])
    beam = next.slice(0, 256)
  }
  for (const [form] of beam) if (form.length >= 3 && visit(form, 1)) return
}
const roman={"σ":[["s",3],["c",30],["ch",31],["",32]],"α":[["a",1],["",29]],"ν":[["n",4],["",14]],"γ":[["g",3],["",23],["y",30]],"κ":[["k",5],["",16],["c",23]],"η":[["i",3],["",23],["e",32]],"ш":[["sh",10],["s",14],["ch",21],["sch",23],["",35]],"а":[["a",2],["",32],["e",34],["o",35]],"н":[["n",1]],"г":[["g",3],["h",19]],"ј":[["i",10],["",11],["y",19],["j",29],["igh",36]],"х":[["h",6],["ch",18],["kh",22],["j",24]],"и":[["i",4],["y",18],["",27]],"ש":[["sh",12],["s",15],["",26],["sz",27],["ch",28],["sha",31],["she",33]],"א":[["a",5],["",19],["o",23],["e",25]],"נ":[["n",3],["an",23],["en",31],["ne",34]],"ג":[["g",4],["j",28],["ge",28],["ga",36]],"ח":[["h",15],["ha",19],["kh",24],["j",26],["ah",26],["ch",27],["he",35]],"י":[["i",6],["y",18],["",24],["e",25],["a",32]],"ش":[["sh",14],["",17],["ch",18],["s",22],["sch",30],["sha",32],["che",36]],"ا":[["a",5],["",10],["e",36]],"ن":[["n",5],["",16],["en",30],["an",35],["in",36]],"غ":[["g",2],["gh",29],["gha",36]],"ه":[["h",7],["",18],["e",24],["he",29],["eh",30],["ha",35]],"ي":[["i",8],["e",13],["",23],["y",23]],"ڭ":[["ng",1],["n",31],["g",35]],"خ":[["kh",11],["ch",16],["j",22],["kha",26],["",35],["g",36],["kho",37]],"ە":[["",7],["a",13],["e",22]],"ھ":[["h",4],["",19],["ha",22]],"ى":[["y",13],["i",14],["",16],["e",24],["ey",31],["a",36],["ie",37]],"ر":[["r",4],["",20],["er",26],["re",32]],"گ":[["g",4],["",16]],"ی":[["",9],["i",11],["e",24],["y",26],["a",37]],"श":[["sh",14],["sha",18],["s",26],["she",26],["sho",28],["shi",29],["sch",33]],"ई":[["i",10],["ai",14],["ea",25],["uis",27],["y",33],["",34],["ui",34]],"স":[["s",8],["sa",16],["se",30],["si",30],["so",33],["ce",34],["ci",34]],"ই":[["i",4],["y",20],["e",31]],"ਸ":[["s",8],["sa",18],["se",31],["si",31],["san",32],["ce",34],["sh",35]],"ਈ":[["i",8],["ai",22],["y",23],["ui",26],["e",27],["yi",35],["ay",36]],"ச":[["sa",18],["s",19],["",30],["ch",30],["si",30],["se",31],["cha",33]],"ங":[["ng",7],["n",16],["ing",23],["ung",31],["ong",37]],"க":[["k",21],["",22],["ka",23],["ga",24],["g",25],["ca",31],["ko",31]],"ய":[["ya",17],["i",20],["ia",21],["yo",31],["",33],["a",35],["y",36]],"เ":[["",0]],"ซ":[["s",13],["z",22],["sa",23],["se",26],["ce",28],["c",31],["ci",33]],"ย":[["i",13],["y",13],["ia",18],["ai",36],["ie",36]],"ง":[["ng",4],["n",31],["ong",31],["eng",34],["",35],["ang",35]],"ไ":[["",4],["hai",32],["kai",33]],"ฮ":[["h",8],["ha",19],["hi",21],["he",30],["j",34],["ho",35]],"ч":[["ch",3],["c",21],["",34],["cz",35]],"у":[["u",4],["w",27],["ou",28],["o",30],["oo",30],["",32]],"к":[["k",6],["c",13],["",34],["ck",35],["ke",37]],"ц":[["c",11],["ts",12],["z",16],["tz",25]],"צ":[["c",14],["ch",17],["ts",19],["che",26],["z",27],["cz",33],["ce",36]],"ו":[["o",7],["u",16],["",22],["v",27],["w",27]],"ت":[["t",4],["",17],["te",31]],"و":[["o",9],["",16],["u",18],["w",27],["v",31]],"چ":[["ch",9],["",19],["che",23],["c",24],["cha",30],["ach",33]],"ک":[["",12],["k",13],["c",17],["ake",36]],"ۇ":[["u",3],["o",26]],"च":[["cha",17],["chi",19],["ach",20],["che",20],["ch",26],["cho",27],["ci",32]],"ग":[["g",10],["ga",20],["ng",24],["go",25],["gu",29],["ing",29],["",36]],"क":[["k",17],["c",21],["ca",23],["co",24],["ka",24],["ke",28],["ko",29]],"ച":[["ch",12],["cha",23],["che",24],["",25],["ea",26],["i",28],["chi",29]],"ങ":[["ng",9],["n",17],["ing",23],["",25],["ong",28],["ngz",30],["ang",33]],"ช":[["ch",14],["cha",24],["chi",24],["shi",27],["sh",31],["che",32],["t",34]],"ཁ":[["",10],["ca",23],["kha",25],["k",27],["kho",30],["ch",35]],"ང":[["ng",9],["",10],["ong",27],["n",31],["ang",33]],"ན":[["n",5],["na",21],["ni",32],["an",34],["no",37]],"ག":[["",7],["ga",19],["k",26],["ag",33],["go",33],["g",34]],"ར":[["r",14],["",16],["ra",17],["re",22],["ri",27],["ro",34],["ru",35]],"τ":[["t",5],["d",17],["",19]],"ε":[["e",2],["",32]],"ο":[["o",3],["",14]],"υ":[["u",7],["y",16],["",28],["w",30],["i",31],["v",33],["f",37]],"е":[["e",3],["a",25]],"д":[["d",1],["",26]],"ъ":[["e",15],["o",15],["",16],["u",20],["a",26],["i",31]],"ы":[["y",6],["i",13],["",26]],"ң":[["ng",8],["n",17],["nov",23],["hoj",34]],"э":[["e",4],["a",14]],"ө":[["o",4],["u",22],["e",28]],"ү":[["u",5],["",22],["yu",33],["o",35]],"չ":[["ch",7],["c",17],["",27],["tsk",36]],"ե":[["e",2],["",28],["a",30]],"ն":[["n",2],["",26]],"դ":[["d",2],["",28],["t",33]],"ո":[["o",6],["",9]],"ւ":[["u",4],["",16],["w",36]],"ד":[["d",2],["de",24],["ad",35]],"د":[["d",3],["",23],["de",25]],"ې":[["e",2],["",34],["ay",35]],"द":[["d",14],["da",14],["de",21],["di",25],["du",27],["do",31]],"ਚ":[["cha",15],["chi",19],["che",23],["ch",25],["ci",25],["cho",26],["c",30]],"ਗ":[["g",13],["ng",18],["ga",19],["go",21],["gu",26],["nga",33],["ngo",35]],"ਦ":[["da",11],["d",14],["di",23],["de",25],["du",33],["nd",36]],"ட":[["t",12],["d",19],["da",25],["to",28],["",29],["ta",29],["de",30]],"ต":[["t",5],["to",24],["te",28],["",31],["ta",34]],"ခ":[["cha",16],["kha",16],["ch",22],["ka",27],["kh",29],["che",31],["k",33]],"င":[["",10],["in",16],["ung",17],["ng",28],["ing",30]],"ဒ":[["d",10],["da",19],["dar",27],["de",28],["dan",33],["dha",33],["erd",34]],"မ":[["",8],["m",21],["n",28],["ma",30],["a",33],["mya",33],["i",34]],"б":[["b",0]],"ж":[["j",14],["ge",16],["zh",16],["g",23],["z",27],["rz",34],["",36]],"ә":[["a",7],["e",17],["",31],["i",33],["ya",34]],"җ":[["c",5],["j",17],["zh",33],["z",34]],"л":[["l",1],["le",30],["ll",35]],"һ":[["",5],["h",11]],"с":[["s",2],["c",29],["z",35],["",36]],"п":[["p",1]],"і":[["i",3],["y",25],["ie",35]],"ґ":[["g",4],["",14]],"պ":[["p",2],["b",25],["",33]],"կ":[["k",5],["c",17],["",29],["g",36]],"ի":[["i",5],["",21],["y",23],["ie",35]],"փ":[["p",6],["pp",27],["nag",28],["",29],["sar",34],["rev",35]],"ք":[["k",9],["",15],["c",30],["ck",30],["ch",37]],"ב":[["b",7],["v",18],["w",26],["be",28],["ba",31],["ve",35],["iv",37]],"ז":[["z",8],["s",20],["j",29],["se",30],["za",31],["zh",32],["rz",35]],"ب":[["b",5],["p",20],["",27],["be",27],["ba",33],["bu",36]],"ك":[["k",9],["c",12],["ck",30],["ke",31],["",36]],"ج":[["",15],["j",15],["g",16],["ge",25],["ja",28],["dge",34]],"ګ":[["g",1]],"پ":[["p",3],["",23],["pe",29]],"ब":[["b",15],["ba",15],["be",17],["bu",22],["bo",24],["bi",29]],"ज":[["ja",22],["z",24],["ge",24],["za",25],["j",26],["je",31],["jo",31]],"इ":[["i",4],["ea",26],["igh",26],["e",32],["y",33],["is",35]],"ङ":[["in",5],["n",14],["ong",31],["ing",36],["on",37]],"ব":[["ba",12],["b",17],["be",21],["bo",24],["bu",24],["bi",27]],"জ":[["z",19],["ja",20],["za",22],["j",26],["jo",27],["je",28],["ju",28]],"ਬ":[["ba",13],["b",17],["be",20],["bo",22],["bu",22],["bi",26]],"ਜ":[["z",19],["ja",22],["za",24],["je",27],["ju",27],["ge",28],["j",29]],"બ":[["b",14],["ba",14],["be",16],["bo",27],["bu",28],["bi",29],["umb",36]],"જ":[["j",14],["ja",17],["jo",24],["nj",26],["ge",27],["uza",31],["age",33]],"ગ":[["g",12],["ga",13],["ng",23],["go",27],["gu",30],["nga",31],["ing",32]],"ப":[["p",20],["ba",21],["pa",24],["pu",24],["b",25],["",26],["be",29]],"ஜ":[["ja",12],["j",16],["ge",22],["jo",28],["geo",28],["je",33],["ji",33]],"బ":[["b",13],["ba",13],["be",18],["bo",28],["bu",28],["bi",31],["mb",36]],"జ":[["j",22],["ja",22],["ge",24],["jo",24],["z",26],["",30],["anj",31]],"గ":[["g",15],["ga",17],["ng",23],["go",24],["nga",29],["gun",32],["gu",34]],"ಬ":[["b",14],["ba",15],["be",17],["bu",25],["bo",29],["bi",30],["mb",32]],"ಜ":[["ja",16],["j",19],["jo",25],["anj",27],["je",32],["age",33],["ge",34]],"ಗ":[["g",13],["ga",16],["ng",22],["go",23],["nga",29],["gi",32],["gu",32]],"බ":[["b",11],["ba",15],["be",20],["bo",24],["bu",27],["obi",36]],"ය":[["i",19],["a",21],["ia",22],["ya",26],["ai",28],["",29],["iya",29]],"ป":[["p",4],["po",27],["pu",27],["pe",30],["pi",32],["pa",34]],"ก":[["k",9],["g",18],["c",23],["ki",33],["go",35],["",37],["ku",37]],"ပ":[["p",14],["pa",21],["pya",26],["b",31],["po",32],["at",33],["a",35]],"က":[["k",18],["ka",23],["",25],["ky",25],["auk",26],["gyi",29],["et",30]],"პ":[["p",1],["pp",36]],"ე":[["e",2],["a",28]],"კ":[["k",6],["c",11],["ck",33],["qu",34]],"ი":[["",8],["i",9],["y",26],["e",36]],"ნ":[["n",1]],"џ":[["j",12],["dge",16],["ge",21],["age",22],["g",23],["zh",32]],"о":[["o",1]],"ь":[["",2],["i",28],["l",33],["le",34]],"գ":[["g",3],["",28],["h",30],["k",31]],"ա":[["a",2],["",21],["e",35]],"ժ":[["zh",9],["j",17],["ge",24],["g",26],["z",31],["rz",33],["ges",34]],"ز":[["s",12],["",13],["z",14],["es",33],["se",36]],"ژ":[["zh",13],["ge",17],["z",22],["j",25],["je",31],["zho",31],["",35]],"व":[["wa",19],["va",23],["vi",24],["we",26],["ve",28],["woo",29],["wi",30]],"झ":[["z",18],["za",22],["jha",22],["zho",28],["zha",31],["uzh",32],["se",33]],"उ":[["u",8],["ou",15],["ow",16],["oun",34],["",36]],"ਆ":[["a",8],["ia",17],["ua",17],["ya",29]],"வ":[["va",18],["wa",19],["vi",22],["ve",26],["ua",31],["v",33],["wi",33]],"ഗ":[["g",9],["ga",13],["gu",28],["",31],["go",32],["ng",35],["ing",35]],"വ":[["vi",16],["va",18],["wa",22],["ve",28],["wi",30],["v",31],["w",34]],"ജ":[["ja",13],["ge",15],["j",19],["jo",28],["",29],["geo",31],["jam",35]],"འ":[["u",10],["",22],["o",23],["ou",27],["ua",27],["i",30],["ai",35]],"გ":[["g",1],["h",31]],"უ":[["u",3],["w",25],["o",27],["oo",37]],"ა":[["a",1]],"ჯ":[["j",6],["ge",25],["g",27],["c",30],["dge",32]],"ო":[["o",1]],"ן":[["n",3],["an",28],["en",28],["ne",30]],"न":[["n",6],["na",21],["ne",28],["on",28],["ni",32],["no",34]],"শ":[["sh",14],["sha",18],["s",23],["shi",24],["she",26],["si",27],["sch",34]],"ন":[["n",6],["na",19],["ni",28],["ne",29],["no",33],["an",34]],"চ":[["cha",15],["chi",18],["ch",21],["che",21],["ci",26],["cho",28],["ce",32]],"ਨ":[["n",7],["na",18],["ni",25],["ne",26],["no",32]],"ன":[["n",7],["on",20],["na",21],["an",34],["ne",35]],"న":[["n",7],["na",18],["on",24],["ne",32],["in",36]],"น":[["n",4],["an",27],["",30],["en",31],["in",36],["on",36]],"จ":[["cha",17],["ch",21],["ge",22],["j",23],["ji",28],["ju",31],["",33]],"ι":[["i",2],["",26],["y",30]],"ק":[["k",7],["c",17],["ca",31],["q",32],["ck",36],["ka",36],["ke",36]],"ע":[["a",11],["e",11],["",17]],"ס":[["s",3],["sa",30],["c",31]],"ה":[["a",7],["h",19],["e",20],["ha",27],["",36]],"س":[["s",6],["",16],["c",30],["sa",33],["ce",36]],"ہ":[["h",10],["",15],["a",21],["ha",25],["ah",32],["hil",37]],"स":[["s",6],["sa",20],["ce",32],["ci",32],["se",33],["si",35],["so",36]],"ক":[["k",19],["ca",20],["ka",20],["co",23],["ko",25],["c",27],["ke",33]],"ਕ":[["k",18],["ca",20],["ka",20],["co",23],["ko",26],["c",29],["ki",33]],"ക":[["k",15],["",17],["c",23],["ca",24],["ka",26],["ko",27],["co",30]],"ൻ":[["n",3],["an",20],["in",26],["ne",35]],"സ":[["s",4],["sa",25],["ce",29],["se",36]],"า":[["a",1],["",28]],"ས":[["s",8],["sa",20],["",25],["i",29],["se",29],["ga",33],["si",33]],"ရ":[["r",17],["ra",19],["ya",23],["ay",27],["y",29],["sha",34],["shw",34]],"შ":[["sh",9],["s",11],["sch",23],["ch",24]],"ს":[["s",2],["c",28],["z",34],["",36],["ss",37]],"キ":[["ki",8],["gi",23],["c",26],["chi",27],["qui",27],["ky",33],["gui",36]],"ン":[["n",2],["m",28]],"シ":[["s",19],["si",22],["j",24],["sh",24],["ge",26],["ci",27],["ch",30]],"ャ":[["a",2],["",33],["ha",36]],"サ":[["sa",4],["za",22],["s",34]],"β":[["v",3],["w",27],["b",30]],"ζ":[["z",7],["j",20],["s",25],["ge",34]],"μ":[["m",4],["b",15],["",27]],"π":[["p",5],["",13],["b",26]],"λ":[["l",1],["",34]],"ω":[["o",1],["",35]],"т":[["t",1],["th",32]],"м":[["m",1]],"բ":[["b",2],["",34]],"յ":[["",10],["y",15],["i",17],["ei",23],["eu",31]],"զ":[["s",9],["z",11],["",27],["se",36]],"ս":[["s",3],["",25],["ss",30],["c",35]],"թ":[["t",4],["tt",26],["",28],["th",28],["dt",36]],"լ":[["l",3],["",22],["ll",29]],"տ":[["t",2],["d",30],["",31],["tt",36]],"մ":[["m",2],["",32]],"ل":[["l",5],["",21],["ll",27],["le",28],["lle",30],["el",33]],"त":[["t",13],["ta",14],["to",25],["te",26],["ti",26],["",30],["tu",30]],"ल":[["l",10],["la",17],["le",20],["li",26],["lo",27]],"ত":[["ta",11],["t",13],["to",22],["ti",24],["te",27],["tu",28],["",37]],"ম":[["m",10],["ma",12],["mo",24],["me",26],["mi",27],["mu",31]],"ল":[["l",10],["la",15],["li",22],["lo",25],["le",26],["lu",34]],"ਇ":[["i",3],["y",23],["",36]],"ਤ":[["ta",12],["t",13],["ti",24],["to",25],["tu",26],["te",30]],"ਲ":[["l",11],["la",14],["li",24],["lo",24],["le",25],["lu",34]],"イ":[["i",6],["y",17],["a",28],["",34],["j",36]],"ス":[["s",3],["z",31],["th",31],["su",34]],"タ":[["ta",9],["da",14],["te",29],["to",29],["ter",30]],"フ":[["f",11],["b",17],["p",19],["bu",28],["v",29],["pu",31]],"ー":[["",4],["r",18],["e",31]],"ル":[["r",9],["l",11],["le",29],["ru",35],["lle",35],["lu",36]],"ヒ":[["bi",16],["pi",17],["vi",20],["vil",24],["ch",27],["hi",30],["hil",31]],"ュ":[["",9],["u",10],["ew",25],["e",32]],"テ":[["de",13],["te",14],["d",16],["t",16]],"ィ":[["i",2],["y",21],["",32]],"オ":[["o",1],["au",31]],"ς":[["s",3],["",24]],"р":[["r",1]],"ל":[["l",4],["le",27],["el",30],["ll",31],["lle",31],["al",34],["la",35]],"গ":[["g",12],["ga",13],["go",19],["gu",21],["gi",34],["ge",35]],"લ":[["l",9],["la",14],["li",27],["lo",28],["le",30]],"સ":[["s",6],["sa",16],["si",25],["",37]],"ல":[["l",9],["la",15],["li",25],["lo",27],["le",29]],"ஸ":[["s",2],["",34],["ce",34]],"ల":[["l",9],["la",16],["li",25],["le",27],["lo",28],["",32]],"స":[["s",6],["sa",18],["si",28],["se",35],["su",37]],"ಲ":[["l",9],["la",15],["li",26],["le",27],["lo",29],["",34]],"ಸ":[["s",5],["sa",21],["",27],["si",27]],"ല":[["la",12],["l",19],["li",19],["le",23],["lo",23],["ley",36]],"ล":[["l",5],["le",23],["li",27],["lo",30],["",33],["la",35]],"อ":[["o",8],["",16],["e",21],["a",27],["i",30],["u",30]],"ส":[["s",4],["sa",26],["es",30],["",36],["si",36],["tsu",36]],"လ":[["l",7],["la",22],["le",28],["lay",31],["li",34],["ali",36]],"စ":[["s",10],["it",23],["",24],["i",26],["san",28],["sa",31],["rce",36]],"ლ":[["l",1],["ll",24]],"ラ":[["ra",8],["la",9]],"コ":[["co",8],["go",13],["ko",15]],"מ":[["m",4],["ma",19],["me",27],["am",31]],"ט":[["t",2],["te",30],["ta",36]],"م":[["m",5],["",16],["ma",29],["me",35]],"ة":[["ah",11],["a",15],["",19],["yah",22],["at",31]],"ホ":[["po",10],["bo",12],["ho",19],["vo",35]],"チ":[["ch",8],["c",17],["ci",21],["chi",22],["ti",33]],"ミ":[["mi",2],["m",26],["my",32],["mid",36]],"з":[["z",6],["s",13],["se",30],["",32]],"я":[["a",11],["ya",11],["ia",20],["ja",30],["",31]],"आ":[["a",6],["ua",13],["",25],["oa",33]],"य":[["a",11],["ia",24],["",26],["ya",26],["io",30],["y",31],["ew",32]],"য":[["a",8],["e",22],["ya",27],["ia",31],["y",32],["",35],["i",37]],"த":[["t",18],["d",21],["ta",22],["",27],["ti",29],["da",30],["de",33]],"ട":[["t",8],["",15],["ta",26],["te",30],["to",34]],"യ":[["i",14],["a",20],["ia",20],["e",25],["ya",27],["u",31],["y",33]],"ท":[["t",12],["th",13],["",22],["thu",30],["to",32],["s",33],["tha",33]],"န":[["n",9],["an",19],["one",24],["un",27],["on",30],["",32],["ein",35]],"ტ":[["t",1],["tt",29]],"в":[["v",4],["w",14]],"հ":[["h",2],["",29]],"ܘ":[["o",5],["u",15],["",26]],"ܐ":[["a",5],["",15],["ah",26],["e",31]],"ܢ":[["n",2],["nli",30]],"ह":[["h",13],["ha",15],["",23],["ho",24],["he",27],["hil",30],["hi",31]],"উ":[["u",5],["ow",26],["w",30],["au",33],["ew",33],["ou",33],["",35]],"হ":[["h",11],["ha",13],["ho",24],["he",30],["hi",30],["hu",33]],"ਵ":[["va",18],["vi",18],["ve",21],["v",25],["wa",25],["vil",27],["vo",29]],"ਖ":[["kha",14],["kh",18],["kho",19],["khu",21],["khe",26],["khi",27]],"ഹ":[["ha",11],["h",15],["ho",21],["he",28],["hi",30]],"ხ":[["kh",9],["ch",14],["j",17],["x",29]],"χ":[["ch",7],["h",12],["kh",23]],"ρ":[["r",1],["",37]],"ר":[["r",3],["er",26],["ar",28],["ra",32],["re",32]],"ۆ":[["o",2],["u",32],["",34]],"र":[["r",7],["ra",20],["ri",26],["re",27],["ro",29]],"র":[["r",9],["ra",16],["ri",22],["re",26],["ro",26],["ru",36]],"ਹ":[["h",10],["ha",16],["ho",26],["he",29],["hu",31],["hi",32],["",35]],"ਰ":[["r",9],["ra",17],["ri",22],["re",25],["ro",26]],"હ":[["ha",11],["h",20],["ho",20],["hi",26],["",27],["oh",30],["hu",31]],"ર":[["r",5],["ra",19],["re",32],["ri",34],["ur",35],["ro",36]],"ர":[["r",8],["ra",19],["ri",26],["re",28],["ur",28],["ru",36]],"ർ":[["r",6],["er",19],["ar",26],["or",26],["ur",27],["ore",33]],"ร":[["r",6],["",23],["ri",28],["re",32],["ra",35],["ro",36],["ur",36]],"ჰ":[["h",0]],"რ":[["r",0]],"ے":[["e",6],["",14],["ay",26],["y",31]],"ट":[["t",8],["to",19],["ta",22],["te",25],["ty",32],["ti",34]],"म":[["m",11],["ma",14],["mo",22],["me",25],["mi",27],["mu",32],["",33]],"প":[["pa",15],["p",17],["po",18],["pu",18],["pe",21],["pi",26]],"ਮ":[["ma",11],["m",13],["mo",23],["me",26],["mi",26],["mu",31]],"મ":[["m",5],["ma",15],["me",33],["am",35],["mi",35]],"ମ":[["m",7],["ma",14],["mu",24],["am",27],["me",30]],"ବ":[["ba",12],["va",24],["b",26],["bi",26],["vi",27],["bo",28],["bu",30]],"ம":[["m",7],["ma",15],["",29],["me",31],["am",32],["mi",34],["mu",34]],"ม":[["m",5],["mi",32],["om",32],["",33],["ma",34],["um",34],["mae",34]],"บ":[["b",5],["",26],["bu",26],["be",31],["bo",33],["ba",34]],"མ":[["m",9],["ma",12],["mo",22],["mu",35]],"ဘ":[["b",10],["ba",14],["wbw",30],["be",31],["bo",31]],"მ":[["m",0]],"ბ":[["b",0]],"ム":[["m",2],["mu",21],["me",35]],"ハ":[["ba",12],["pa",18],["ha",19],["he",30],["va",32],["h",33],["bu",35]],"פ":[["p",6],["f",13],["pa",33],["fa",34],["pe",35]],"ओ":[["o",2],["oa",22]],"प":[["p",13],["pa",15],["po",20],["pu",21],["pe",23],["pi",29]],"ও":[["o",6],["w",12],["io",32]],"ਓ":[["o",2],["io",33]],"ਪ":[["pa",14],["p",15],["po",18],["pe",21],["pu",23],["pi",26]],"ਉ":[["u",3],["ou",29],["ow",30],["au",34],["nor",35]],"ప":[["pa",13],["pu",14],["p",17],["po",23],["pe",25],["",35]],"ವ":[["wa",15],["va",22],["vi",24],["ve",29],["we",29],["wi",30],["w",32]],"ಪ":[["pu",13],["p",14],["pa",16],["po",22],["pe",24]],"പ":[["p",11],["pa",15],["pu",21],["",30],["pe",30],["po",31],["ba",32]],"ξ":[["x",2]],"โ":[["",0]],"ห":[["",4],["h",14]],"ว":[["w",16],["ua",19],["v",24],["wa",24],["vi",27],["o",28],["u",33]],"ր":[["r",2],["",26]],"କ":[["ka",12],["k",15],["ko",22],["ku",26],["ca",29],["co",35],["cu",36]],"ର":[["r",4],["ra",19],["ri",32]],"క":[["ka",17],["k",19],["ca",21],["ko",22],["co",28],["ku",29],["ki",33]],"ర":[["r",7],["ra",20],["ri",28],["re",29],["ur",31],["ro",34]],"చ":[["ch",13],["che",15],["chi",15],["cha",19],["ach",27],["ich",31]],"ಕ":[["k",19],["ka",19],["ko",23],["ca",26],["ke",27],["c",30],["co",30]],"ರ":[["r",7],["ra",20],["ri",27],["re",33],["ur",33]],"ჩ":[["ch",3],["c",20],["ko",37]],"カ":[["ca",11],["ga",14],["ka",14]],"δ":[["d",2],["dh",26],["",35]],"ҳ":[["h",1]],"ق":[["g",13],["",15],["q",20],["qa",24],["k",30],["aq",36]],"ێ":[["e",3],["",28],["je",32],["ay",35]],"দ":[["d",12],["da",12],["de",21],["di",22],["du",28],["do",36]],"દ":[["d",12],["da",17],["di",22],["de",24],["du",25],["and",30],["nd",34]],"ଦ":[["d",10],["da",15],["di",19],["de",27],["du",27]],"ଲ":[["l",7],["la",15],["li",26],["le",33],["eli",35],["lo",36]],"ದ":[["d",11],["da",15],["de",28],["nd",29],["und",32],["and",33],["di",34]],"ಹ":[["ha",12],["h",14],["hu",25],["",26],["ho",26],["hi",33],["eh",34]],"ഡ":[["d",7],["da",21],["de",21],["do",27],["di",28],["du",34]],"ൽ":[["l",11],["al",19],["el",21],["le",24],["ill",25],["lle",29],["ell",30]],"ด":[["d",8],["de",20],["do",25],["t",26],["di",30],["du",32]],"დ":[["d",0]],"վ":[["v",5],["w",16],["",26]],"ۋ":[["w",12],["",17],["v",18],["o",25],["b",28],["u",31]],"ვ":[["v",3],["w",17]],"モ":[["mo",1]],"ク":[["g",12],["k",12],["c",21],["gu",29],["ku",32],["ke",35]],"ワ":[["wa",6],["i",21],["is",28],["",33],["wor",33],["hua",35]],"ڈ":[["d",4],["",15],["de",30]],"ธ":[["th",10],["tha",21],["o",24],["dha",29],["thi",29],["",31],["t",32]],"ッ":[["",9],["t",19],["c",20],["d",28],["l",28],["s",28],["oo",30]],"ལ":[["l",10],["la",15],["li",24],["lo",31],["lle",31],["lu",32],["le",33]],"խ":[["ch",8],["kh",18],["h",30],["",31],["g",32],["j",33]],"օ":[["o",3],["",27],["au",36]],"ط":[["t",8],["ta",18],["",30],["tta",33],["gto",34],["at",35],["ti",36]],"ܝ":[["i",5],["y",21],["",27],["e",27],["a",30]],"ड":[["d",10],["de",16],["da",23],["do",24],["di",33],["nd",35]],"է":[["e",5],["",22],["a",23],["i",31]],"ค":[["k",15],["kh",19],["c",24],["",28],["kho",28],["akh",31],["ca",34]],"ロ":[["ro",6],["lo",11]],"φ":[["f",2],["v",35],["ph",35]],"ф":[["f",1],["ph",35],["v",36]],"ֆ":[["f",2],["ff",31],["v",33]],"ف":[["f",9],["v",13],["",20],["ve",35],["fa",36]],"ফ":[["f",11],["fa",18],["fe",23],["fo",23],["fi",29],["fu",31],["pha",33]],"ਫ":[["f",13],["fa",17],["fe",24],["fi",25],["fo",27],["pho",31],["pha",33]],"ന":[["n",10],["na",10],["no",27],["ne",35],["ni",35]],"ബ":[["b",8],["ba",17],["be",24],["bi",33],["bu",33],["bay",33],["bo",34]],"တ":[["t",15],["ta",15],["taw",27],["to",28],["",30],["ut",30],["tha",31]],"ヨ":[["yo",7],["jo",13],["llo",21]],"ネ":[["ne",1],["nne",34]],"ந":[["n",9],["na",12],["",21],["no",30]],"ਯ":[["ya",11],["yo",19],["ye",22],["y",28],["u",29],["yu",35],["je",36]],"ण":[["n",9],["",16],["an",20],["na",25],["ni",29],["un",36]],"ড":[["d",15],["de",15],["do",18],["da",19],["di",25],["du",32]],"ਡ":[["d",15],["de",15],["do",20],["da",24],["di",32],["nda",32],["nde",33]],"ડ":[["d",10],["da",18],["de",21],["do",32],["di",34],["and",37]],"ન":[["n",6],["na",19],["on",28],["in",34]],"ନ":[["n",8],["na",11],["ni",28],["ne",29]],"డ":[["d",11],["da",19],["de",22],["and",27],["do",29],["nd",33]],"ಡ":[["d",12],["nd",22],["da",23],["de",23],["di",25],["du",30],["do",32]],"ನ":[["n",8],["na",18],["on",23],["ne",30],["in",31]],"ල":[["l",9],["la",14],["le",23],["li",26],["lo",28]],"න":[["n",4],["na",28],["an",29],["",30],["on",35],["in",37]],"ඩ":[["d",8],["da",19],["de",23],["do",23],["di",28],["du",32]],"ト":[["t",11],["d",13],["to",16],["do",22]],"њ":[["n",12],["ne",16],["gn",17],["nj",18],["ni",28],["gne",32],["ny",36]],"ю":[["u",6],["ew",22],["yu",22],["iew",32],["y",35]],"ট":[["t",10],["ta",18],["to",20],["te",22],["ti",24],["tu",34]],"ニ":[["ni",6],["gn",19],["n",20],["ny",31],["nj",36]],"マ":[["ma",2],["m",36]],"ճ":[["c",12],["ch",18],["j",20],["tso",29],["ben",32],["lic",36]],"ક":[["k",16],["ka",20],["ko",21],["ca",22],["co",24],["ke",28],["ku",32]],"ત":[["ta",14],["t",15],["at",20],["ti",25],["",30],["to",30],["tha",31]],"ଜ":[["ja",11],["j",15],["",25],["za",29],["z",32],["zi",33]],"ತ":[["t",16],["ta",18],["tha",25],["",26],["ti",27],["at",28],["th",28]],"ത":[["th",15],["t",17],["",20],["ta",20],["ti",32],["tho",32],["a",33]],"ウ":[["v",8],["w",13],["u",17]],"ア":[["a",2],["re",36]],"ঙ":[["n",4],["an",21],["in",24],["on",35]],"ଗ":[["g",7],["ga",11],["gu",26]],"ள":[["la",12],["l",15],["le",21],["",27],["li",28],["lu",29],["ul",36]],"ര":[["ra",11],["ri",15],["r",23],["re",26],["ram",31],["ru",34],["iru",36]],"ග":[["ga",13],["g",14],["go",21],["gu",26],["",27],["egu",37]],"ර":[["r",6],["ra",17],["",24],["ur",34],["ro",35]],"ђ":[["gy",18],["j",20],["ji",20],["dzi",20],["g",23],["dz",23],["gi",26]],"ց":[["z",9],["ts",15],["tz",24],["c",26],["zz",31]],"ಯ":[["a",11],["ya",24],["ai",28],["ia",28],["",30],["i",30],["yo",33]],"හ":[["ha",9],["",24],["h",24],["hi",27],["hu",32],["ho",33],["hil",33]],"ノ":[["no",1],["n",34]],"ٹ":[["t",5],["",14],["to",24],["te",36]],"ಟ":[["t",8],["ta",21],["te",22],["to",22],["ti",32]],"హ":[["ha",11],["h",18],["ho",23],["",33],["hu",34],["hil",36],["hut",36]],"ғ":[["g",9],["gh",10],["",29]],"ղ":[["gh",12],["",18],["g",25],["k",33],["n",36],["l",37]],"ћ":[["c",7],["q",19],["ci",19],["ch",23]],"ஹ":[["ha",10],["h",17],["ho",18],["he",31],["",33],["hu",33]],"ะ":[["a",4],["o",17],["",28],["e",30]],"ヘ":[["be",8],["pe",15],["he",24],["ve",30],["ba",32],["ge",34]],"ح":[["ha",14],["h",15],["ah",24],["",28],["ham",29],["hi",32],["aha",33]],"এ":[["e",3],["",19],["a",22]],"ద":[["d",12],["da",18],["du",24],["and",24],["de",29],["di",30],["nd",35]],"ռ":[["r",2],["rr",33],["",36]],"റ":[["t",12],["",14],["ra",23],["ta",32],["ri",35]],"ယ":[["e",11],["ya",20],["",23],["y",23],["i",28],["ei",32],["yu",33]],"ჟ":[["j",13],["z",13],["zh",17],["",31],["g",31],["ge",32],["rz",35]],"リ":[["ri",9],["li",13],["ry",32],["l",33],["ly",36],["lli",36],["ree",36]],"כ":[["k",10],["ka",20],["ch",21],["kha",29],["kh",33],["che",34],["ikh",36]],"अ":[["a",2],["an",33]],"অ":[["a",9],["",11],["o",19],["au",32]],"ৱ":[["wa",11],["ua",14],["a",15],["ue",29]],"ਅ":[["a",1],["e",32]],"વ":[["wa",13],["vi",24],["va",26],["ve",26],["we",30],["woo",31],["w",32]],"அ":[["a",1],["ha",27]],"ಮ":[["m",9],["ma",13],["mu",26],["mo",28],["me",29],["mi",30]],"അ":[["a",1]],"മ":[["ma",10],["m",11],["mo",24],["me",29],["mi",29],["mu",31]],"ദ":[["d",10],["da",18],["di",18],["du",27],["de",30]],"ම":[["m",7],["ma",16],["mo",29],["mi",30],["am",32]],"အ":[["",12],["a",13],["ah",18],["e",32],["ahs",35],["inn",36]],"ջ":[["j",10],["g",24],["",27],["c",29],["gi",31],["mab",33],["ary",36]],"ډ":[["d",3],["de",18]],"ස":[["s",6],["sa",19],["",29],["so",32],["ce",36]],"ศ":[["si",8],["",16],["s",21],["t",28],["n",33],["et",37]],"ם":[["m",3],["am",26]],"ए":[["e",6],["a",12],["ue",35],["",36],["an",37]],"ਟ":[["t",10],["to",17],["ta",23],["te",23],["ti",27]],"थ":[["th",5],["tha",22],["tho",27],["the",28],["thu",33],["thi",35]],"আ":[["a",0]],"ય":[["ia",16],["ya",20],["y",23],["ai",25],["e",26],["a",30],["u",34]],"ണ":[["n",10],["on",18],["un",24],["nam",27],["ona",33],["an",34],["na",34]],"ქ":[["k",4],["x",23],["c",25]],"レ":[["re",8],["le",12],["l",32],["lle",32],["la",35]],"ක":[["k",16],["ca",19],["co",23],["ka",25],["ke",27],["ki",30],["ock",30]],"พ":[["ph",9],["p",16],["pha",23],["phi",28],["pe",36]],"ټ":[["t",2],["to",31],["te",33]],"ਊ":[["u",12],["ow",13],["ue",23],["ew",27],["yu",27],["",32],["ou",33]],"પ":[["pu",11],["pa",16],["p",18],["po",23],["pe",24],["pi",36]],"ટ":[["t",7],["ta",18],["to",20],["te",23]],"ట":[["t",7],["ta",19],["to",23],["te",26]],"ൺ":[["on",2],["own",24],["n",35]],"ケ":[["ge",11],["ke",11],["que",26],["gue",31],["ca",33],["ghe",34]],"շ":[["sh",10],["s",14],["sch",19],["",31],["ch",36]],"ญ":[["n",15],["ai",17],["oen",20],["an",27],["nya",29],["y",30],["en",34]],"ェ":[["e",1],["a",32],["",36]],"ナ":[["na",1],["ne",37]],"ת":[["t",9],["th",18],["at",20],["et",29],["ta",34],["",36]],"య":[["ya",18],["ia",21],["",23],["a",23],["i",28],["ai",31],["oi",31]],"ヤ":[["ya",4],["ja",20],["a",32],["lla",32]],"ض":[["",11],["da",27],["z",29],["d",32],["ad",32],["yad",36]],"ध":[["dha",10],["dh",15],["dhu",24],["hoo",24],["dhi",27],["dho",29]],"फ":[["f",12],["fo",17],["fa",21],["fe",29],["fie",29],["fi",32]],"ҷ":[["j",3],["g",30],["dge",34]],"ը":[["",13],["i",13],["e",24],["a",28],["h",36]],"ঞ":[["n",5],["an",15],["en",31],["a",33],["in",36]],"ਐ":[["e",6],["a",22],["an",24],["ai",30],["en",30],["",31]],"セ":[["se",5],["ce",21],["ze",26],["sse",30]],"ص":[["s",11],["sa",17],["as",30],["",31],["su",33],["is",35],["ssa",35]],"ァ":[["a",2],["e",25],["er",34]],"ま":[["ma",0]],"ء":[["",5],["a",23],["ort",31],["yda",32]],"ண":[["n",5],["an",24],["na",25],["ni",33],["",34],["on",36]],"ფ":[["f",3],["p",18],["ff",33],["ph",36]],"ପ":[["pu",7],["pa",13],["po",25],["pe",27],["p",28]],"ସ":[["sa",10],["s",13],["si",16],["so",28]],"ڤ":[["v",2],["",30]],"ฟ":[["f",8],["v",27],["fu",27],["fe",28],["ow",32],["fie",35]],"ზ":[["z",5],["s",11]],"エ":[["e",2]],"ற":[["ra",18],["ro",19],["",24],["t",24],["r",25],["tta",31],["re",33]],"お":[["o",3],["",14]],"さ":[["sa",3],["za",14]],"か":[["ka",4],["ga",12]],"し":[["shi",7],["",8],["ji",30]],"қ":[["k",9],["q",11],["",20],["kh",36]],"た":[["ta",5],["da",10]],"ソ":[["so",3],["zo",22],["sso",31]],"ভ":[["va",17],["vi",17],["ve",18],["v",21],["vo",28],["vil",28],["ovo",30]],"ォ":[["o",2],["a",24],["al",29]],"మ":[["ma",11],["m",14],["me",24],["mo",24],["mi",26],["mu",30],["man",30]],"メ":[["me",2],["ma",28],["m",36],["mo",37]],"ख":[["kha",10],["kh",20],["kho",22],["khe",23],["khu",25],["khi",31]],"ゥ":[["u",3],["",21]],"θ":[["th",2],["",34],["c",37]],"ث":[["th",3],["uth",20]],"သ":[["tha",11],["th",16],["hsi",26],["hio",30],["hse",30],["rth",30],["tho",30]],"თ":[["t",4],["th",14],["",29]],"ਏ":[["e",5],["ue",19],["y",29],["ye",29],["ay",33]],"แ":[["",1]],"ع":[["a",7],["",14],["u",34],["e",36]],"な":[["na",0]],"ӏ":[["",1],["h",34]],"త":[["t",16],["ta",19],["",23],["ti",24],["th",25],["te",27],["tha",27]],"ප":[["p",12],["pa",17],["po",19],["pu",22],["pe",26],["pi",30]],"ට":[["t",12],["ta",15],["to",15],["te",23],["",32]],"খ":[["kha",11],["kh",19],["kho",20],["khe",24],["khu",25],["khi",27]],"ツ":[["z",13],["c",15],["ts",15],["zz",26],["tsu",30],["ds",36]],"ヌ":[["nu",11],["ne",12],["n",25],["nes",27],["neu",28],["ine",29],["nou",34]],"щ":[["shc",7],["st",21],["ej",25],["zcz",32],["hch",34],["sht",35],["szc",35]],"є":[["ie",12],["e",18],["ye",22],["je",23],["ers",28],["ier",28],["ieu",32]],"వ":[["wa",14],["va",23],["vi",26],["ve",28],["wi",29],["we",30],["w",33]],"ව":[["wa",17],["va",22],["ua",32],["wi",32],["a",33],["vi",33],["woo",34]],"ظ":[["za",23],["dha",23],["uza",24],["zaf",24],["aza",25],["ze",26],["iz",27]],"ধ":[["dha",9],["hoo",19],["dhi",22],["dh",23],["d",32],["dho",32],["dhu",32]],"भ":[["vil",12],["ve",16],["vi",19],["val",26],["v",30],["va",30],["bha",32]],"ڑ":[["ar",11],["r",17],["d",21],["oir",25]],"ც":[["c",10],["ts",13],["z",15],["tz",27],["t",36]],"ں":[["n",4],["age",21],["en",29],["",34]],"ұ":[["u",2]],"থ":[["tha",11],["th",15],["thu",21],["the",26],["tho",28],["thi",31]],"ਥ":[["tha",11],["th",15],["thu",21],["tho",22],["the",27],["uth",33]],"う":[["",11],["o",11],["u",12]],"ョ":[["o",1],["oh",37]],"љ":[["lj",12],["ll",15],["l",16],["ly",28],["gli",30],["li",31]],"い":[["i",0]],"ข":[["kh",4],["khu",24],["kho",30],["",31],["kha",32],["khe",32],["uk",36]],"ဝ":[["",3],["w",27],["wa",29],["we",35]],"ユ":[["yu",18],["u",19],["eu",19],["ju",21],["l",23],["lle",27],["les",31]],"ձ":[["dz",6],["j",25],["z",32],["zz",32],["ces",36],["pin",36],["tum",36]],"ذ":[["the",21],["dh",22],["hdh",24],["dho",26],["za",28],["adh",28],["az",31]],"ץ":[["ch",19],["c",21],["z",22],["ach",24],["ce",26],["tz",26],["ets",27]],"և":[["ev",8],["iv",15],["yev",30],["yiv",32],["kav",35]],"み":[["mi",0]],"ำ":[["am",3],["",16]],"ծ":[["ts",6],["",25],["tsm",26],["dzo",33],["dz",36],["mer",36]]}

const rules=[["zhen$",""],["xiang$",""],["h",""],["i","y"],["k","c"],["j","y"],["","h"],["jiedao$",""],["","e"],["a$",""],["y","i"],["e",""],["^k","c"],["","y"],["","a"],["e","a"],["k",""],["a",""],["j",""],["$","e"],["","i"],["i$",""],["u","o"],["a","o"],["i$","y"],["i",""],["o",""],["u",""],["as$",""],["","l"],["^k",""],["","o"],["j","i"],["l",""],["e","i"],["a","e"],["^amphoe",""],["shi$",""],["i","e"],["v","w"],["j$","y"],["o","a"],["y",""],["","s"],["i","a"],["s","z"],["^v","w"],["h$",""],["o","i"],["","c"],["","u"],["w","u"],["s",""],["w","v"],["o","u"],["w","o"],["u$",""],["s$",""],["y$","i"],["","n"],["$","s"],["^cityof",""],["a","u"],["j","h"],["z","s"],["$","h"],["^","la"],["e$",""],["c","ts"],["g","h"],["oe","u"],["l$",""],["","r"],["o$",""],["city$",""],["s","c"],["","t"],["a$","e"],["^g","h"],["^","el"],["^kingamphoe",""],["d",""],["cdp$",""],["","j"],["e","o"],["l","r"],["t",""],["r","l"],["^j","y"],["kh","j"],["n",""],["^ban",""],["village$",""],["chen$",""],["a$","o"],["k","g"],["o$","a"],["$","i"],["c",""],["^gmina",""],["c","k"],["","g"],["y","e"],["chhi$",""],["n$",""],["si$",""],["e$","a"],["c","z"],["$","a"],["o$","e"],["o","e"],["u","a"],["r",""],["xian$",""],["t","d"],["ks","x"],["on$",""],["qu$",""],["e$","i"],["k$","c"],["u$","o"],["$","o"],["z",""],["ju","ew"],["a","i"],["station$",""],["^tj","c"],["n","m"],["hsien$",""],["","k"],["j","l"],["$","le"],["i$","e"],["i","u"],["eh","a"],["^hs","x"],["p","b"],["c","s"],["$","city"],["ch","j"],["^k","g"],["$","n"],["tsj","ch"],["e","u"],["","m"],["k","qu"],["b","v"],["","de"],["^comunade",""],["^z","c"],["$","t"],["u","w"],["s$","z"],["khaj","hei"],["as$","o"],["^t","d"],["z","h"],["$","y"],["g",""],["^el",""],["","d"],["^p","b"],["^c","k"],["ts","c"],["e$","o"],["cho$",""],["i","ee"],["u","oo"],["ivald$",""],["","ain"],["^s","c"],["ru","l"],["vu","woo"],["hs","x"],["q","g"],["^dzh","j"],["b","p"],["town$",""],["^z","s"],["^e","a"],["oy",""],["m","n"],["^","h"],["^w","v"],["au","ow"],["siti$","city"],["d","t"],["i$","ey"],["^","le"],["dzh","j"],["u","e"],["^ch","j"],["^opstina",""],["centre$",""],["^kota",""],["k","q"],["^","al"],["^la",""],["$","g"],["^r","l"],["vald$",""],["$","u"],["^c","z"],["ejl$","ale"],["u","i"],["ul$",""],["ch","q"],["chengguanzhen$",""],["tz$","ce"],["w",""],["g","k"],["^","y"],["jo","e"],["$","chengguanzhen"],["koy$",""],["shih$",""],["^s","z"],["i","ea"],["e","ai"],["aj","ei"],["i","o"],["j","z"],["w$","o"],["oo","u"],["j","zh"],["v","u"],["","oy"],["j","g"],["","z"],["n$","m"],["$","l"],["de",""],["j$","i"],["center$",""],["","p"],["ei","ay"],["w$","v"],["^k","q"],["$","koy"],["machi$",""],["^mueang",""],["chang$",""],["o$","u"],["ej","a"],["^kommun",""],["ts",""],["","w"],["$","village"],["^comuna",""],["^d",""],["zh$","ge"],["v$","w"],["hacienda$",""],["^lungsodng",""],["y","j"],["z$","s"],["","f"],["khauz","haus"],["^","ban"],["o","au"],["$","es"],["^","bad"],["bh","v"],["^","santamaria"],["","b"],["$","r"],["^","kampung"],["^","santiago"],["ch",""],["ur","l"],["z","ts"],["i","j"],["^c","s"],["v","b"],["i$","a"],["i","l"],["^i","ea"],["um$","o"],["ville$",""],["c$","ts"],["^muang",""],["$","surmer"],["ts","ch"],["u","v"],["l","t"],["m",""],["^berlin",""],["hsu$",""],["^colonia",""],["koyu$",""],["sumu$",""],["^u","w"],["^","los"],["","ank"],["eu$",""],["s","x"],["a$","i"],["courthouse$",""],["q","k"],["ij","y"],["^ch","q"],["^c","ts"],["^kh","j"],["ugh$",""],["gaj","hei"],["ingamphoek",""],["witz$","vice"],["w$","u"],["ej","ay"],["ejk$","ake"],["jieban$",""],["um$",""],["ru$","l"],["^tsj","ch"],["au","o"],["m$","n"],["t","l"],["^f","v"],["kommun$",""],["dz","j"],["^a","e"],["htaj","tei"],["g$",""],["d$","t"],["^ciudadde",""],["aj","i"],["^b","p"],["$","dosul"],["y","g"],["^changwat",""],["^","sanpedro"],["g","q"],["xia","chengguanzhe"],["tujiazuxiang$",""],["^new",""],["f","v"],["e$","ay"],["g","j"],["p",""],["s$","ce"],["junction$",""],["^amphoemuang",""],["ejk","ake"],["ju$","iew"],["$","d"],["c","tz"],["ai","e"],["hy$","i"],["^","sanjuan"],["x","ch"],["^stadt",""],["x","gh"],["ph","f"],["leu","r"],["oe$","u"],["^t",""],["^villa",""],["^","las"],["ktorij","ctori"],["i$","ee"],["^obcina",""],["^","k"],["^","villa"],["iy$",""],["r","n"],["isveits$",""],["aj","y"],["zh","j"],["^k","qu"],["nt","d"],["h","j"],["k","ch"],["y$","e"],["n","u"],["x","o"],["h","z"],["w","ou"],["ay","ei"],["^b","v"],["l","i"],["dzh","c"],["n","r"],["^kampong",""],["$","ville"],["oj","eu"],["ch","x"],["$","cun"],["^phumi",""],["pu$",""],["district$",""],["ij$","yi"],["kh","g"],["uv$","ow"],["ia$",""],["j$",""],["^","sanmiguel"],["yaozuxiang$",""],["nk","g"],["mp","b"],["cun$",""],["is$",""],["ovcy$","ivtsi"],["","ch"],["^bayanng",""],["jia",""],["x","kh"],["^h",""],["khuares$","juarez"],["ain",""],["gauz","haus"],["^vo","wa"],["$","on"],["^hacienda",""],["^ejido",""],["eu",""],["^x",""],["w","oo"],["lakanbalen$",""],["ana$","on"],["j","kh"],["","le"],["^","san"],["hv","chw"],["$","surseine"],["skommun$",""],["^kolonij","coloni"],["$","lesbains"],["^s","x"],["^q","k"],["f","ph"],["^eh","a"],["^distrettodi",""],["o","y"],["linn$",""],["^uo","wa"],["khaj","heigh"],["aj","hei"],["^i",""],["^tu","do"],["jie$",""],["sij","ci"],["tie","dia"],["c","ss"],["jtsj","hch"],["$","j"],["c","t"],["^j",""],["ksk","xc"],["icj","ytsi"],["e","ha"],["g$","k"],["a$","h"],["x","s"],["y","ie"],["ye","i"],["^a",""],["y$",""],["^villade",""],["tj","c"],["^","colonia"],["j","e"],["y","ij"],["ai$","es"],["d","th"],["khorion$","chori"],["apura$","pur"],["^o","au"],["c$","z"],["^ph","f"],["ey","i"],["e","yi"],["$","surloire"],["hlk","lc"],["skoye$","ka"],["y","h"],["x",""],["^l","r"],["^q","g"],["^i","e"],["x$","ch"],["au$","ov"],["i","h"],["z","se"],["^","new"],["depot$",""],["^dz","j"],["b",""],["^y",""],["t$","d"],["^aw","o"],["^al",""],["^a","o"],["up$",""],["$","town"],["t$",""],["c$","tz"],["ityofc",""],["u$","w"],["c","g"],["ej","ai"],["leu$","r"],["^g","k"],["v",""],["ks$","x"],["hy","i"],["^le",""],["^kha","hu"],["^","zurichkreis"],["$","dopiaui"],["ino","yni"],["its","ytsi"],["desus$",""],["^ciudad",""],["er","l"],["z","c"],["j$","h"],["ss","c"],["","la"],["y","u"],["nh","gn"],["^","sanfrancisco"],["ak","c"],["tsun$",""],["$","beach"],["^","puerto"],["municipality$",""],["hmilianos","milianoz"],["ward$",""],["ij","yi"],["towndistrict$",""]]
function respell(s, visit) {
  if (!/^[a-z]{4,36}$/.test(s)) return
  for (const [key, value] of rules) {
    if (key[0] === "^") {
      if (s.startsWith(key.slice(1)) && visit(value + s.slice(key.length - 1), 1)) return
    } else if (key.endsWith("$")) {
      if (s.endsWith(key.slice(0, -1)) && visit(s.slice(0, s.length - key.length + 1) + value, 1)) return
    } else {
      if (!key) continue
      let i = s.indexOf(key)
      while (i >= 0) {
        if (visit(s.slice(0, i) + value + s.slice(i + key.length), 1)) return
        i = s.indexOf(key, i + 1)
      }
    }
  }
}

const abbreviations = {
  st: "saint",
  ste: "sainte",
  sta: "santa",
  ft: "fort",
  mt: "mount",
  n: "north",
  s: "south",
  e: "east",
  w: "west",
}
const regionCodes = {
  canada: "",
  alberta: "ab",
  britishcolumbia: "bc",
  manitoba: "mb",
  newbrunswick: "nb",
  newfoundlandandlabrador: "nl",
  novascotia: "ns",
  ontario: "on",
  quebec: "qc",
  saskatchewan: "sk",
  princeedwardisland: "pe",
  newsouthwales: "nsw",
  victoria: "vic",
  queensland: "qld",
  westernaustralia: "wa",
  southaustralia: "sa",
  tasmania: "tas",
  australiancapitalterritory: "act",
  northernterritory: "nt",
}
const filler = new Set(
  "in near downtown city of area town village municipality district province region county state".split(" "),
)
const street = new Set(
  "road avenue lane boulevard street rue via calle rua plaza place drive ave st rd av blvd dr route highway strasse str jalan jl no".split(
    " ",
  ),
)
function unpack(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  const start = 8 + view.getUint32(0, true),
    end = start + view.getUint32(4, true)
  if (start <= 8 || end <= start || end >= bytes.length) throw Error("Invalid or truncated model")
  const data = bytes.subarray(8, start)
  const sight = openSights(bytes.subarray(start, end)),
    postal = openPostal(bytes.subarray(end))
  let p = data.indexOf(10) + 1
  const h = JSON.parse(new TextDecoder().decode(data.subarray(0, p - 1)))
  const { N, dict, countries } = h
  const lat = new Float32Array(N),
    lng = new Float32Array(N),
    reg = new Uint16Array(N)
  function delta() {
    let v = 0,
      s = 0,
      b
    do {
      b = data[p++]
      v |= (b & 127) << s
      s += 7
    } while (b & 128)
    return (v >>> 1) ^ -(v & 1)
  }
  const airports = Uint32Array.from({ length: 26 ** 3 }, word),
    centers = new Uint32Array(dict.length)
  let a = 0
  const hints = new Map()
  function hint(k, c) {
    if (k) {
      let l = hints.get(k)
      if (!l) hints.set(k, (l = []))
      if (!l.includes(c)) l.push(c)
    }
  }
  for (const [cc, v] of Object.entries(countries)) {
    hint(cc.toLowerCase(), cc)
    v.forEach((s, i) => {
      if (i !== 2) hint(s, cc)
    })
  }
  dict.forEach(([cc, name, code, count], i) => {
    let x = 0,
      y = 0
    centers[i] = a + (count >> 1)
    for (let j = 0; j < count; j++) {
      x += delta()
      y += delta()
      lat[a] = x / 32
      lng[a] = y / 32
      reg[a++] = i
    }
    hint(name, i)
    hint(code, i)
    hint(adminCodes[cc]?.get(name), i)
    hint(localRegions[cc]?.[name], i)
    if (cc === "EE") hint(name.replace(/maa$/, "") + "maakond", i)
    if (cc === "CA" || cc === "AU") hint(regionCodes[name], i)
    const simple = name.replace(
      /(region|province|oblast|district|governorate|county|prefecture|state|department)$/,
      "",
    )
    if (simple !== name && simple.length >= 4) hint(simple, i)
  })
  function word() {
    p += 4
    return view.getUint32(8 + p - 4, true)
  }
  const ranks = data.subarray(p, (p += N))
  const offsets = new Uint32Array(h.amb)
  const lists = p
  let index = 0
  for (const [code, count] of h.counts.entries()) {
    for (let j = 0; j < count; j++) {
      offsets[index++] = (p << 4) + code
      p += 2 * code
    }
  }
  const high = p
  p += Math.ceil((high - lists) / 8)
  const tables = h.tables.map(({ n, seed, bits, width }) => {
    // These widths (32, 28 and 9) never straddle more than four bytes.
    // The canonical table is probed thousands of times per correction.
    // Give it a dense word array and read both other tables in place.
    const size = bits + width,
      offset = p,
      mask = 2 ** size - 1
    const at = (i) => {
      const bit = i * size
      return (view.getUint32(8 + offset + (bit >> 3), true) >>> (bit & 7)) & mask
    }
    p += Math.ceil((n * size) / 8) + 4
    const slots = size === 32 ? new Uint32Array(n) : null
    if (slots) for (let i = 0; i < n; i++) slots[i] = at(i)
    return { n, at, slots, seed, bits, mask: (1 << bits) - 1, scratch: new Uint32Array(6) }
  })
  const spell = new Uint32Array(new Uint8Array(data.subarray(p, p + contexts * 4)).buffer)
  return {
    rows: [],
    spell,
    airports,
    centers,
    h,
    lat,
    lng,
    reg,
    hints,
    ranks,
    offsets,
    lists,
    high,
    sight,
    postal,
    tables,
    data,
  }
}
function candidates(model, text, emit) {
  const {
    airports,
    centers,
    h,
    lat,
    lng,
    reg,
    hints,
    ranks,
    offsets,
    lists,
    high,
    sight,
    postal,
    tables,
    data,
  } = model
  // Administrative suffixes delimit otherwise unsegmented CJK addresses.
  text = text
    .normalize("NFKC")
    .replace(/^(?:[\s"‘“📍]*(?:city of|town of|village of|downtown|near|in)\s+)/iu, "")
    .replace(/\s+area\s*$/i, "")
    .replace(/(?:จังหวัด|อำเภอ|ตำบล|เขต|แขวง|ถนน|หมู่ที่|ซอย|จ\.|อ\.|ต\.)(?=[ก-๛])/gu, " ")
    .replace(
      /(특별자치시|특별시|광역시|특별자치도|[가-힣]시|[가-힣]도|[가-힣]군|[가-힣]구)(?=[가-힣])/gu,
      "$1 ",
    )
    .replace(/^(?:中華人民共和国|中华人民共和国|中国|中國|日本国|日本|대한민국)(?=[一-龥가-힣])/u, "")
    .replace(
      /([市区區县県縣郡都府省州道镇鎮村町街路里鄉乡])(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu,
      "$1 ",
    )
  const parts = [...text.matchAll(/[\p{L}\p{M}]+/gu)]
  const n = parts.length
  if (n > 48) return
  const tokens = parts.map((m) => fold(m[0])),
    bounds = [1],
    hasNum = +/\d/.test(text)
  for (let i = 1; i < n; i++) {
    const gap = text.slice(parts[i - 1].index + parts[i - 1][0].length, parts[i].index)
    bounds.push(+/[,;/|\t\d]|\s-\s/.test(gap))
  }
  bounds.push(1)
  const info = [],
    spans = []
  for (let i = 0; i < n; i++) {
    let k = ""
    for (let j = i; j < n && j < i + 9; j++) {
      k += tokens[j]
      const hint = hints.get(k)
      const connective =
        hasNum &&
        j < n - 1 &&
        i === j &&
        !bounds[i + 1] &&
        /^(?:de|la|le|el|al|il|do|da|du|in|st|no|at|co|ru|an|on|to|via|van|san|dr|av|se|ul|is|am|so)$/.test(k)
      if (hint && !connective) info.push({ i, j, hint, k })
      if (k.length > 1 || /[^a-z]/.test(k)) spans.push([i, j, k])
    }
  }
  if (n > 9 && n <= 18) spans.push([0, n - 1, tokens.join("")])
  // Do not repair fragments of a complete place name merely because
  // one of its connecting words is also a country code (de, la, etc.).
  const whole = !hasNum && n > 1 && info.length && !bounds.slice(1, n).includes(1) && tokens.join("")
  const completeName =
    whole && lookup(tables[0], whole) >= 0 && lookup(tables[2], whole) === (hash(whole, 7491) & 511)
  const options = []
  const japanese = /[都府県道].+[市区郡町村]/.test(text)
  const structured = hasNum && (tokens.some((t) => street.has(t)) || /[,;]/.test(text))
  const allowRepair = !nonPlace.test(text)
  // Forward is synchronous. Reuse the numeric rows across calls while
  // bounding the memory retained after an unusually long address.
  function nextRow() {
    const i = options.length
    if (i >= 160) return new Float64Array(88)
    const row = (model.rows[i] ??= new Float64Array(88))
    return row.fill(0)
  }
  let qualifiedPlace = false
  const codes = hasNum ? postal(text) : []
  if (!n && (!/^\s*[0-9 -]{4,10}\s*$/.test(text) || text.trim().length < 4)) return
  const suffix = info.find((z) => z.j === n - 1 && z.hint.some((t) => typeof t === "string"))
  const compact = text.toUpperCase().replace(/[ -]/g, "")
  const endCode = Math.max(-1, ...codes.map((c) => compact.lastIndexOf(c.code)))
  // 0–58 describe the span and its hints. 59–67 add postal and sight
  // evidence. 68–81 cover agreement, address structure and script.
  // 82–87 are rule-only flags: CJK suffix, precise postcode, agreement
  // on a full name, house number, rural locality and Japanese municipality.
  function collect(f, lat, lng, country, i, j, two, code) {
    const suffixCC = +(suffix?.hint.includes(country) ?? false)
    const outside = +((suffix && suffix.i > j) || false)
    f[72] = suffixCC * outside
    f[73] = outside
    f[74] = +!!two
    f[75] = +(!!code && compact.lastIndexOf(code) === endCode)
    f[76] = +/^[A-Z]+$/.test(text)
    f[77] = +/[^a-zA-Z0-9 .,'’\-/]/.test(text)
    f[78] = +(i >= 0 && j === n - 2)
    f[79] = +/\d.*\d{4}/.test(text)
    f[80] = +(!!code && /^(US|DE|FR|IT|BR|GB|ES|JP|IN|CA|NL|AU)$/.test(country))
    f[81] = +(!!code && country === "US")
    f[82] = +(i === j && i >= 0 && /(?:[一-龥][市都]|[가-힣]시)$/.test(parts[i][0]))
    // A leading house number can coincide with a valid postcode on
    // another continent. Preserve leading ZIP + city and formatted codes.
    const house =
      code &&
      /^\d{4,5}$/.test(code) &&
      text.trimStart().startsWith(code) &&
      ((n >= 3 && f[47]) ||
        /\b(?:st|street|rd|road|apt|highway|hwy|parkway|pkwy|court|ct|drive|dr|way|lane|ln|terrace|avenue|ave|blvd)\b/i.test(
          text,
        )) &&
      !/^\d{4} [A-Z]{2}\b/.test(text.trimStart())
    f[85] = +!!house
    options.push({ f, lat, lng, country, i, j, two })
  }
  for (const code of codes) {
    const hint = info.some((z) => z.hint.includes(code.country))
    const area = info.some((z) => z.hint.some((t) => typeof t === "number" && h.dict[t][0] === code.country))
    const f = nextRow()
    f[0] = code.code.length / 8
    f[1] = n / 5
    f[3] = +!n
    f[8] = 1
    f[14] = +hint
    f[34] = +hint
    f[15] = +area
    f[47] = +/[,;]/.test(text)
    f[11] = +tokens.some((t) => street.has(t))
    f[59] = 1
    f[60] = code.guess
    f[61] = +/[A-Z]/.test(code.code)
    f[62] = Math.min(codes.length, 10) / 5
    collect(f, code.lat, code.lng, code.country, -1, -1, false, code.code)
    f[83] = +!!code.precise
  }
  for (const [i, j, key] of spans) {
    let known = 0,
      streetCount = 0
    for (let b = 0; b < n; b++) {
      if (b >= i && b <= j) continue
      if (filler.has(tokens[b])) {
        known++
        continue
      }
      if (street.has(tokens[b])) streetCount++
      for (const z of info)
        if ((z.j < i || z.i > j) && z.i <= b && z.j >= b) {
          known++
          break
        }
    }
    const unknown = n - (j - i + 1) - known
    const single = i === 0 && j === n - 1
    const crossesHint = info.some(
      (z) => z.i >= i && z.j <= j && ((z.i > i && bounds[z.i]) || (z.j < j && bounds[z.j + 1])),
    )
    const isHint = +hints.has(key)
    let resolved = false,
      landmark = false
    const localStreet = +(street.has(tokens[i]) || street.has(tokens[j]))
    function add(id, rank, amb, order, edit, alias, kind = 0, poi) {
      let rg = reg[id],
        cc = poi?.country ?? h.dict[rg][0],
        country = 0,
        region = 0,
        foreign = 0,
        after = 0
      for (const z of info) {
        if (z.i <= j && z.j >= i) continue
        const strength = z.k.length > 3 ? 2 : 1
        if (z.hint.includes(cc)) {
          country = Math.max(country, strength)
          if (z.i > j) after = 1
        } else if (z.hint.includes(rg)) {
          region = Math.max(region, strength)
          if (z.i > j) after = 1
        } else if (z.hint.some((t) => typeof t === "string")) foreign = Math.max(foreign, strength)
      }
      if (edit === 7 && !region && !country && !single) return
      if ((country || region) && kind === 0 && edit !== 7) {
        resolved = true
        if (!edit && !unknown && key.length > 3) qualifiedPlace = true
      }
      const features = nextRow()
      features[0] = Math.min(key.length, 16) / 8
      features[1] = Math.min(n, 10) / 5
      features[2] = (j - i) / 3
      features[3] = +single
      features[4] = +(i === 0)
      features[5] = +(j === n - 1)
      features[6] = bounds[i]
      features[7] = bounds[j + 1]
      features[8] = hasNum
      features[9] = Math.min(unknown, 4)
      features[10] = Math.min(known, 3)
      features[11] = streetCount > 0 ? 1 : 0
      features[12] = localStreet
      features[13] = isHint
      features[14] = country
      features[15] = region
      features[16] = foreign
      features[17] = after
      features[18] = rank
      features[19] = +amb
      features[20] = Math.min(order, 3)
      features[21] = +!!edit
      features[22] = +(edit === 2)
      features[23] = +(edit === 3)
      features[24] = +(edit === 4)
      features[25] = +(edit === 5)
      features[26] = +alias
      features[27] = +/[^a-z]/.test(key)
      features[28] = i / n
      features[29] = (n - 1 - j) / n
      features[30] = +(key.length <= 3)
      features[31] = +(key.length <= 2)
      features[32] = +(unknown === 0)
      features[33] = +(tokens[i - 1] === "in" || tokens[i - 1] === "downtown")
      features[34] = +(country > 0 || region > 0)
      features[35] = +(i > 0 && street.has(tokens[i - 1]))
      features[36] = +(j + 1 < n && street.has(tokens[j + 1]))
      features[37] = +(kind === 1)
      features[38] = +(kind === 2)
      features[39] = +(kind === 3)
      features[40] = +(parts[i][0] === parts[i][0].toUpperCase())
      features[41] = +(i === 0 && j === n - 1 && hasNum === 0)
      features[42] = +(i > 0 && bounds[i] && bounds[j + 1])
      features[43] = +/\d/.test(text.slice(0, parts[i].index))
      features[44] = +/\d/.test(text.slice(parts[j].index + parts[j][0].length))
      features[45] = +(key === h.countries[cc]?.[2])
      features[46] = +(key === h.dict[rg]?.[1])
      features[47] = +/[,;]/.test(text)
      features[48] = +(i === 0 && n > 1 && bounds[j + 1])
      features[49] = +(edit === 6)
      features[50] = +(edit === 1)
      features[51] = +(i > 0 && bounds[i])
      features[52] = +(j + 1 < n && bounds[j + 1])
      features[53] = +(known === 0)
      features[54] = +(key.length >= 7)
      features[55] = +(n > 1 && j === n - 1 && i > 0 && bounds[i])
      features[56] = +(j === n - 1 && i > 0 && !localStreet)
      features[57] = +(i === 0 && j < n - 1 && !localStreet)
      features[58] = +(filler.has(tokens[i]) || filler.has(tokens[j]))
      features[63] = +!!poi
      features[64] = poi ? (poi.views - 12) / 4 : 0
      features[65] = +(poi?.kind === 1)
      features[66] = +(poi?.kind === 2)
      features[67] = +(poi?.kind === 3)
      features[86] = +(poi?.kind === 5)
      features[87] = +(japanese && cc === "JP" && i > 0 && /[市区町村]$/.test(parts[j][0]))
      collect(features, poi?.lat ?? lat[id], poi?.lng ?? lng[id], cc, i, j, edit === 7)
    }
    function match(s, edit, alias = false) {
      const v = lookup(tables[+alias], s)
      if (v < 0 || (!alias && lookup(tables[2], s) !== (hash(s, 7491) & 511))) return false
      if (v < h.N) add(v, ranks[v], false, 0, edit, alias)
      else {
        const a = offsets[v - h.N]
        if (a === undefined) return false
        for (let u = 0; u < (a & 15); u++) {
          const b = (a >>> 4) + 2 * u,
            t = (b - lists) >> 1
          const id = data[b] + 256 * data[b + 1] + 65536 * ((data[high + (t >> 2)] >> (2 * (t & 3))) & 3)
          add(id, ranks[id], true, u, edit, alias)
        }
      }
      return true
    }
    if (
      (single ||
        (key.length >= 3 &&
          (hasNum ? bounds[i] && bounds[j + 1] : unknown === 0 || key.length >= text.length * 0.45))) &&
      n <= 18
    ) {
      let poi = sight(
        parts
          .slice(i, j + 1)
          .map((m) => m[0])
          .join(" "),
      )
      if (single && (hasNum || /[、・市区県郡都府省州道町]/.test(text))) poi = sight(text) ?? poi
      if (single && !poi && /^[ァ-ヿー]{3,}$/.test(text)) {
        const state = sight(text + "州")
        if (state?.kind === 2) poi = state
      }
      if (single && !poi && n > 1) {
        const stripped = text
          .replace(/^\d+[a-z]?\s+/i, "")
          .replace(/\s*\([^()]*\)\s*$/, "")
          .trim()
        if (stripped !== text) poi = sight(stripped)
      }
      if (!single && hasNum && bounds[i] && bounds[j + 1] && j > i)
        poi = sight(text.slice(parts[i].index, parts[j + 1]?.index ?? text.length)) ?? poi
      landmark = !!poi && (poi.kind === 0 || poi.kind === 3 || poi.kind === 4) && j > i
      if (poi) add(-1, 0, false, 0, 0, false, 4, poi)
    }
    if (isHint && (key.length >= 3 || single)) {
      for (const target of hints.get(key)) {
        if (typeof target === "string") {
          if (h.heads[target] != null) add(h.heads[target], 0, false, 0, 0, false, 1)
        } else if (key.length > 3) add(centers[target], 0, false, 0, 0, false, 2)
      }
    }
    if (/^[a-z]{3}$/.test(key) && i === j && (/^[A-Z]{3}$/.test(parts[i][0]) || /airport/i.test(text))) {
      const code =
        airports[(key.charCodeAt(0) - 97) * 676 + (key.charCodeAt(1) - 97) * 26 + key.charCodeAt(2) - 97]
      if (code) add(code - 1, 0, false, 0, 0, false, 3)
    }
    let exact = match(key, 0)
    let expanded = key
    let aliasHit = !exact && match(key, 0, true)
    if (!exact && /[市区區县県縣郡都府省州道镇鎮村町街路里鄉乡시군구]$/.test(key) && key.length > 2) {
      const root = key.replace(/(?:특별자치시|특별시|광역시|.)$/, "")
      aliasHit = match(root, 0, true) || aliasHit
      if (japanese && i > 0 && j === i) {
        const town = sight(parts[i][0].slice(0, -1))
        if (town?.country === "JP") add(-1, 0, false, 0, 0, false, 4, town)
      }
    }
    if (!completeName && !exact && !aliasHit && key.length >= 4 && unknown === 0)
      exact = match(key + "city", 1)
    if (!exact && !aliasHit && single && !structured && !landmark && key.length >= 5 && key.length <= 14) {
      edits(key, model.spell, (s, op) => {
        if (op === 3 || op === 2 || op === 4) {
          if (!possible(s + "city", model.spell)) return
          const v = lookup(tables[0], s + "city")
          if (v >= 0 && v < h.N && ranks[v] >= 2) match(s + "city", op)
        }
      })
    }
    if (!exact && j > i) {
      expanded = tokens
        .slice(i, j + 1)
        .map((t) => abbreviations[t] || t)
        .join("")
      if (expanded !== key) exact = match(expanded, 0)
    }
    if (!completeName && !exact && !aliasHit && (unknown === 0 || (bounds[i] && bounds[j + 1]))) {
      for (const form of variants(key))
        if (form.length >= 3 && match(form, 1)) {
          exact = true
          break
        }
      if (!exact) {
        romanize(key, match)
        if (!hasNum && (single || (known && bounds[j + 1] && bounds[i]))) respell(key, match)
      }
    }
    if (
      !completeName &&
      !crossesHint &&
      // A miss on an entire street + locality is not a misspelled town.
      !(structured && (single || localStreet || bounds.indexOf(1, i + 1) <= j)) &&
      (!exact || (known && !resolved)) &&
      unknown === 0 &&
      n < 12 &&
      (!isHint || known) &&
      (!i || bounds[i] || known) &&
      (!single || !aliasHit || key.length >= 5)
    ) {
      let one = false
      if (key.endsWith("city") && key.length > 7) {
        edits(key.slice(0, -4), model.spell, (s, op) => {
          if (possible(s, model.spell) && match(s, op)) one = true
        })
      }
      if (expanded !== key) {
        edits(expanded, model.spell, (s, op) => {
          if (possible(s, model.spell) && match(s, op)) one = true
        })
      }
      edits(key, model.spell, (s, op) => {
        if (possible(s, model.spell) && match(s, op)) one = true
      })
      if (
        allowRepair &&
        !landmark &&
        !qualifiedPlace &&
        !resolved &&
        (!hasNum || (n < 6 && !codes.some((c) => c.precise))) &&
        !isHint &&
        !exact &&
        !aliasHit &&
        ((single && !one && key.length >= 6) ||
          (known && info.some((z) => (z.j < i || z.i > j) && z.k.length >= 2)))
      )
        repair(key, model.spell, match)
    }
  }
  for (const a of options) {
    const { f, lat, lng, country, i, j, two } = a
    if (options.length <= 160) {
      const scale = Math.cos((lat * Math.PI) / 180)
      for (const b of options) {
        if (b === a || b.country !== country || b.f[21]) continue
        const d = (lat - b.lat) ** 2 + ((lng - b.lng) * scale) ** 2
        const near = d < 0.045 ? 3 : d < 0.25 ? 2 : d < 2 ? 1 : 0
        if (b.f[59]) {
          if (f[59]) continue
          f[69] = Math.max(f[69], near)
          f[70] = Math.max(f[70], 2 - b.f[60])
        } else if (f[3] && b.f[3] && !f[21] && !f[59] && near === 3 && f[63] !== b.f[63]) {
          // A sight and a city or airport can agree on a short name.
          // Keep this out of the net trained on disjoint spans.
          f[84] = 1
        } else if (b.i > j || b.j < i) {
          f[68] = Math.max(f[68], near)
          f[71] = Math.max(f[71], 1 + b.f[18] / 3)
        }
      }
    }
    emit(f, lat, lng, country, i, j, two)
  }
}
export async function open(input) {
  if (input == null) {
    const url = new URL("model.bin", import.meta.url)
    if (url.protocol !== "file:") throw Error("Pass the local model to create(files)")
    input = await process.getBuiltinModule("fs/promises").readFile(url)
  }
  return create({ "model.bin": input })
}

export function create(files) {
  const input = files["model.bin"]
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.length !== 13222636) throw Error("Missing or truncated model.bin")
  const model = unpack(bytes)
  const net = {"rows":[[0.009521,17,31,1,60,11,1,17,8,28,5,-8,-13,49,-46,-9,-12,10,-4,39,-53,-27,-14,-20,-52,-2,-14,1,-35,16,-30,11,-3,58,-18,52,0,-19,-24,-119,-62,64,-13,41,38,-1,3,-4,19,12,32,-8,-16,31,27,50,11,1,21,-6,-6,26,12,55,45,-58,15,-49,-13,34,-127,81,54,-25,-10,-23,-116,50,-14,-4,-43,7,16,18],[0.0011986,28,66,14,-3,-8,42,41,35,55,-13,28,56,46,-9,6,13,-46,55,-4,6,-39,-9,-15,35,36,-43,6,49,-5,79,34,-11,-18,46,28,-11,37,-97,-6,-65,-19,28,50,66,19,-4,1,29,32,29,-82,71,61,22,44,36,56,127,49,-36,-38,-78,60,1,-37,-25,-13,21,-51,-21,-10,-93,-20,25,-23,51,109,-55,52,34,21,9,-24],[-0.0032601,2,16,11,16,23,13,-9,7,-21,18,10,7,-24,10,50,-12,-77,-5,-4,30,8,20,7,-63,-3,8,-6,36,-59,21,20,-29,11,-20,37,10,-20,0,52,-53,-33,-8,-14,-2,7,-17,-15,14,-9,-8,12,-20,12,-36,2,-9,4,-24,20,94,0,42,-2,26,6,-42,-1,-127,62,-14,-5,21,32,-19,16,41,-50,9,5,3,28,5,-78],[-0.0006968,21,5,7,-22,22,-15,-7,-12,-17,15,12,-1,7,13,18,10,3,24,-9,-5,58,15,-14,-3,-75,18,-71,-54,62,26,5,90,24,-1,-10,20,-42,71,44,58,41,25,-35,-12,-39,44,-85,-20,26,-8,55,-86,-2,-33,-5,18,-4,-18,-30,-53,47,127,-46,-14,12,8,-19,-18,34,25,3,88,24,5,50,-97,-45,57,21,-45,-13,-56,-46],[-0.0032012,3,42,20,60,19,-16,-35,11,-27,70,6,13,39,7,44,-8,46,-28,-18,50,56,6,64,-53,27,63,18,83,41,9,-7,64,34,-33,69,2,2,52,109,101,37,-21,-39,28,49,15,34,6,6,12,80,32,26,-2,-62,-32,57,-74,-8,-23,50,69,-51,20,64,57,60,41,-39,51,37,127,15,-11,32,-41,-25,46,41,-22,20,-3,30],[-0.0043562,10,9,-25,-32,52,23,22,4,26,8,-9,-27,35,-40,42,-16,36,-41,-49,-60,82,34,13,-42,-62,21,-13,-53,15,-31,20,-92,-9,19,-17,6,127,-50,-23,22,-73,28,6,0,19,-21,6,-54,2,0,0,23,-21,16,28,37,-22,-36,-21,-53,6,69,39,1,38,-75,37,-31,-81,11,0,68,-5,5,3,63,-72,3,-57,-20,-7,-20,-9],[-0.0204984,16,-18,23,-21,16,8,12,-2,-9,-7,4,5,-34,-17,30,-15,-5,-8,-73,-55,-35,4,-20,-17,43,14,7,-33,-13,29,40,-61,60,-1,-20,1,-39,-3,-127,-17,-9,16,5,-16,8,-35,-52,-35,33,-6,-21,-21,-22,-75,17,7,-9,1,-10,55,32,19,-104,7,-56,-31,-67,-41,88,1,11,-3,-13,-51,41,34,17,-79,-5,-1,-18,-1,16],[-0.008786,10,-4,10,34,13,0,6,0,-1,-4,9,2,55,3,14,-12,37,22,-37,-23,37,17,24,15,22,23,22,31,33,10,-5,29,47,4,16,-5,-11,44,-33,27,8,-9,-10,11,-6,-6,-72,-11,18,-37,29,6,-26,4,7,-7,5,-2,-5,-31,24,25,-10,4,17,2,-9,44,-37,-20,54,-127,3,-28,-3,15,-18,24,-10,14,20,-1,24],[0.0253084,-12,-16,-50,17,31,10,-5,1,-6,11,-19,9,26,2,12,4,-10,-12,-25,11,-12,2,-6,-5,30,31,5,24,39,-41,-45,30,-51,13,-44,6,-12,-63,21,8,37,47,-16,-4,-22,12,-4,-25,-2,5,-42,-11,-13,-15,13,0,-9,-30,-3,10,16,-82,53,7,-76,16,36,27,25,-38,127,-21,10,30,0,23,27,-21,-29,11,24,-13,8],[-0.0032714,-10,49,21,15,-20,11,0,-3,-23,32,1,-16,29,46,37,-49,-62,47,-39,-13,11,-30,-5,-1,21,59,14,20,44,13,-16,54,-2,-15,-116,-59,24,25,-40,38,-71,-90,-61,68,10,12,43,41,31,14,-23,-58,6,-38,18,42,24,14,27,60,7,9,-17,-4,24,28,3,69,27,-17,28,-41,-85,-21,48,127,-30,40,-1,39,50,-4,-12],[0.0136182,3,-24,0,-127,-4,-6,2,7,1,1,-12,-1,-9,-49,-64,10,23,-19,24,-8,18,-29,-36,46,22,-28,-36,-35,-59,11,6,11,0,1,-14,9,-66,-7,27,12,-45,-37,-49,27,8,-9,28,13,-12,-39,-56,-55,16,6,9,9,28,5,-4,-79,-13,-3,20,-9,8,-7,24,44,-7,-13,-30,-17,-11,-6,8,99,-20,-34,4,29,33,-22,-10],[-0.0143774,9,-25,13,-9,2,-7,7,6,3,6,12,11,1,12,3,6,-68,2,17,-30,6,-2,7,12,8,-2,10,-26,17,22,-6,15,15,-1,0,14,-21,-53,51,-110,-2,8,-16,8,-23,36,-127,-73,-32,14,7,9,29,7,2,-4,18,16,0,9,25,5,-1,13,26,14,1,-18,27,-3,-16,8,-12,-9,17,-7,2,9,-5,-9,2,10,1],[-0.0027992,15,-13,15,-25,12,-1,8,6,3,39,-13,17,1,-11,65,-21,-127,-39,2,15,9,22,-7,1,42,-5,15,10,27,21,-2,21,-25,10,-28,4,20,-3,-72,16,-40,-57,-28,44,22,-5,105,26,-36,-4,-30,7,45,-12,0,-2,35,-2,-3,42,52,17,6,39,26,-8,26,-76,28,-74,20,79,17,8,47,3,-23,39,17,14,37,31,45],[-0.0000808,28,-18,27,26,30,17,13,-8,7,20,20,-13,13,-2,13,-13,9,-4,-47,-16,51,42,30,-46,-56,26,-26,18,33,26,4,22,52,7,10,-11,-19,56,74,79,-15,13,-37,-55,17,-37,-117,-39,24,-11,50,-34,-13,6,-1,-18,-32,-30,-28,92,58,127,-33,45,5,-11,5,-15,26,14,-30,89,41,-31,13,23,-78,36,-18,10,9,1,19],[-0.028902,37,-96,20,15,-6,-1,7,-5,3,3,3,-2,7,45,-11,2,-7,21,-9,-4,-17,-9,18,27,-2,-11,1,-23,11,9,61,0,20,2,-24,23,4,108,-59,-7,-33,-52,4,-70,-16,-26,-31,-16,-3,-127,18,14,14,5,21,10,-32,28,9,1,31,25,-6,14,0,-38,21,0,13,-14,-8,6,-3,-20,26,47,-2,52,-6,13,11,9,12],[0.0007896,31,54,13,-18,6,55,43,38,52,-22,25,21,38,14,-14,13,-56,47,8,3,-58,-25,-23,36,63,-40,31,55,22,36,11,-26,15,50,20,1,68,-75,-2,-94,-11,21,72,67,9,-19,20,26,42,30,-104,81,35,26,36,30,58,119,48,-59,-13,-60,119,13,-49,-22,-11,-19,-63,-45,24,-88,-37,16,-6,42,127,-32,49,-4,15,6,-5],[0.0149425,-28,9,-5,34,7,13,-11,-7,-24,-18,35,22,-43,50,8,-30,-17,-34,-79,13,-4,-15,-23,33,2,-5,-6,-8,9,-22,-6,-101,127,35,19,-32,-11,-119,67,22,-65,-34,0,26,-32,-60,23,-11,25,-33,-60,15,-32,-44,-4,-7,13,-29,15,30,19,-30,14,12,16,-4,36,-9,-55,38,-17,-21,4,67,-10,-41,65,99,-19,7,27,24,-13],[-0.0016197,29,48,27,93,29,-9,-6,-25,-36,39,14,-46,11,-10,-51,12,56,-25,-7,-4,60,-43,-12,-41,-15,24,-63,38,74,5,-15,54,78,-21,44,15,37,54,34,52,17,56,-47,-60,28,-58,-13,8,85,36,62,-99,-74,-49,-13,-2,-22,-24,-24,127,51,78,-92,19,66,60,33,52,69,23,10,120,-55,-5,43,49,-55,35,-23,-59,5,-19,44],[-0.013979,14,-68,67,65,3,-4,4,-18,11,7,-12,-3,2,73,6,17,-75,-7,-28,2,-69,-27,77,2,80,71,80,-62,-127,-13,25,47,110,0,-59,-35,-4,-64,4,9,-23,51,16,3,80,-48,-25,21,10,41,35,37,-48,35,-32,-48,9,-4,-5,-10,32,7,-43,8,11,27,-30,5,9,-50,19,-5,-37,-28,-15,84,11,15,8,8,-27,22,2],[0.0195564,-21,19,-78,37,-11,7,-3,-7,-11,-1,2,10,17,50,107,19,-126,-36,-30,19,-6,-4,-6,19,-36,-3,-30,-32,-37,2,-12,43,-42,-12,-4,32,2,-127,-92,13,-4,13,18,-67,-17,-5,-14,21,29,-10,20,6,-29,-7,-4,-19,60,16,-5,7,21,-92,70,13,-1,24,-14,9,17,-48,-1,-6,-34,69,-17,-74,64,-2,4,2,9,-1,18],[-0.0030507,4,20,21,-14,8,-6,-3,13,-19,28,4,-18,-42,2,61,-24,-127,-113,8,28,0,20,-2,-12,40,15,26,-12,0,22,-6,-26,-46,3,0,3,-39,21,-50,33,-50,-15,-29,32,11,-26,106,34,6,-7,-9,-12,29,-26,23,-6,7,-7,-4,17,41,39,-6,43,32,7,39,23,-13,-68,15,41,32,7,49,47,-11,60,2,7,16,30,43],[0.0190377,-19,25,-38,2,-12,6,-14,-1,1,5,-15,-9,63,-35,-25,4,24,-13,1,-6,-47,-23,-20,-9,-3,-42,-13,0,6,11,13,48,-8,20,54,19,-67,25,-43,-51,-9,21,22,10,-3,98,-6,7,1,16,-12,4,-20,28,13,-7,6,0,14,-24,-13,-61,31,5,0,1,12,-31,24,50,-127,16,19,13,-24,-35,32,-37,-1,-2,4,12,-1],[0.0095633,-15,-12,3,57,-4,-21,12,-25,5,10,5,16,36,49,58,-6,47,-20,34,42,10,18,-22,50,15,33,-13,35,108,15,-11,-27,127,19,-16,40,100,69,4,-88,1,-88,16,-33,20,-43,3,-29,18,16,4,-25,-7,-1,-15,-28,-38,37,-46,9,-13,-104,94,18,1,38,21,-74,95,-26,125,-99,-1,17,43,-33,42,83,-26,0,-40,-2,-22],[-0.0175336,8,-14,18,-8,4,4,8,-6,11,-3,-1,9,10,-4,29,-12,-127,-2,-15,-22,35,8,3,8,11,5,11,21,25,-7,29,-34,33,30,2,-14,14,-32,-92,-41,1,10,-14,18,-7,-25,-20,-82,1,-18,2,5,-22,21,8,2,8,5,0,-23,16,16,-31,11,3,-6,-78,-89,28,5,-5,-19,-12,-16,16,-39,-16,-46,5,7,19,0,-22],[-0.0063124,-1,91,-10,23,46,-22,21,-24,2,-9,0,-2,-15,49,53,5,-17,-5,-25,-4,41,-10,-84,-113,-40,-5,-74,-45,-4,30,-5,28,92,3,-29,36,4,57,8,43,2,39,-32,-45,-48,6,-4,58,47,10,-54,-87,-21,-43,-9,8,-36,-2,-51,77,-48,48,58,11,-122,-26,-127,8,38,1,32,93,8,0,19,13,-113,-18,6,4,43,-3,8],[0.0112442,7,6,-12,-83,1,11,14,11,2,-15,11,-13,7,-15,-20,5,-11,8,5,1,-7,10,2,0,23,18,3,37,1,16,16,-12,22,13,0,2,25,-127,20,-47,4,-20,17,14,10,-12,11,5,-6,-7,-1,-6,-5,-27,15,3,18,25,20,-64,-7,-20,27,-25,-27,-2,-7,2,-57,-4,10,-17,-8,2,-8,-4,20,-5,12,6,15,-4,-15],[-0.0118465,-1,17,4,-7,18,11,9,0,14,0,-16,5,2,4,25,-11,-127,-39,3,1,12,11,10,1,17,10,12,36,12,-35,17,27,-24,11,-8,-15,65,-18,72,19,23,-34,-3,39,8,-7,-8,-33,18,2,1,17,-36,15,-14,-6,0,-9,-5,-50,-2,5,-30,-4,27,-19,-3,-62,-94,1,2,37,1,-12,16,28,-18,25,-13,-15,-15,-16,-13],[-0.008361,-4,-2,14,-36,2,5,6,13,14,-39,-5,-5,-45,-90,10,-17,-87,21,-36,-5,4,-7,-18,50,58,-15,21,-57,-11,-2,-24,27,-99,-8,-26,-14,-116,14,-16,25,-21,18,7,27,-127,29,-64,13,43,41,-12,-16,7,35,12,15,51,-6,12,-1,45,27,-67,19,-35,3,6,-6,4,-38,-26,-8,13,-17,11,-86,41,34,34,-49,3,40,30],[-0.0154996,8,-28,-22,-13,-41,-25,11,-11,15,22,0,-6,-11,-10,62,-8,44,-23,15,-14,-71,-63,65,-64,-33,-47,5,28,-6,10,21,7,-74,-19,-7,20,-34,-50,61,23,17,-8,-127,14,-63,24,-56,1,-18,12,116,48,7,22,15,10,26,21,-5,-99,8,6,28,-11,-10,24,-71,-2,42,-8,-27,51,27,14,10,-81,-61,1,-9,-2,30,-2,11],[-0.0138101,13,-30,23,21,12,-7,17,-10,6,-1,4,9,-37,50,12,-4,-28,-51,-17,9,-46,0,6,-5,36,4,0,57,31,28,24,19,10,8,13,-14,4,45,-89,-77,41,-18,6,-23,-19,64,6,-43,57,-19,11,2,-34,-47,10,-26,-9,15,-12,32,24,31,-12,8,27,3,-31,-51,-13,10,46,-55,-9,-41,34,89,-12,-127,-9,-11,24,-5,-3],[0.001267,48,66,30,8,26,32,59,56,47,-23,10,36,8,24,19,2,-53,28,34,20,-50,-17,-8,37,38,-41,3,67,36,77,34,-22,6,61,30,-2,77,-82,17,-69,8,50,59,75,2,-13,-3,0,38,29,-90,82,71,21,66,65,46,127,45,-29,-39,-53,55,-26,-6,-21,11,10,-68,-2,7,-80,-11,16,-16,82,94,-31,68,19,-7,42,-30],[-0.0122749,-7,-36,11,-89,-21,2,-19,-3,-33,14,-4,-4,14,6,-117,-23,-17,-13,-8,2,-1,-37,10,66,-57,-24,1,11,-113,8,-22,-19,127,4,-74,-48,-35,-25,-39,-80,68,16,-87,-84,-21,-2,-124,6,-34,-115,-5,46,-8,-53,-3,1,-62,-12,10,18,40,18,-44,-14,-67,64,62,22,-58,56,-18,-6,31,-39,20,57,41,-1,30,-12,4,-31,2],[0.016224,27,33,1,52,24,20,28,11,20,-17,-2,6,-11,15,-88,22,-8,-36,22,16,-73,-127,-44,26,100,-56,14,-74,-5,44,-20,-73,52,-2,52,-15,10,-110,11,4,-41,-7,6,39,-8,-96,33,-18,-11,-31,-71,-24,-24,-19,-4,-17,-2,27,1,51,16,-17,78,14,-55,-29,-14,-33,-49,-42,-66,18,-23,36,6,-22,37,29,11,-5,33,-7,-1],[-0.0000389,-56,-33,-93,-63,-30,-44,-124,-45,20,17,-21,2,19,-20,-23,-23,33,20,-78,-67,-87,-19,-124,-44,-73,-21,-25,-91,79,-16,-121,31,22,-12,-71,-12,-113,-71,-13,-16,46,-127,95,-86,15,11,-46,18,-11,-27,-73,22,-32,-18,-65,-9,22,-107,6,-105,-60,-28,3,-70,-16,-34,33,-103,-71,-35,9,-118,-50,-81,-120,-14,-41,74,-107,-64,-21,-85,22],[-0.0021075,-4,28,13,-27,11,-31,-6,-14,6,22,25,31,-13,53,-18,-7,-86,-3,-18,42,50,45,8,-127,-37,16,-64,-80,-15,50,-13,45,-64,7,-48,12,-83,28,81,-97,-25,43,-15,-13,-16,-9,-37,36,-63,-14,18,-7,11,19,-14,12,-18,3,-50,103,49,64,9,36,-19,24,-61,-59,-106,-33,-16,-2,34,-24,19,-13,-42,54,10,21,14,19,31],[0.0144146,4,0,10,27,13,-4,1,3,-9,-5,-11,0,-16,34,16,-5,32,2,-5,6,3,14,17,17,16,10,16,24,-36,-4,0,0,-1,8,11,6,-20,-41,-11,-89,14,27,23,5,0,-23,21,11,-22,-5,6,22,22,-30,10,19,-26,-16,-13,33,8,31,-5,-80,2,-51,-53,5,37,-7,-127,97,11,-53,12,42,33,-17,-8,-11,42,20,-54],[-0.0142488,0,14,24,-26,6,-19,1,-17,28,-1,-26,-32,-29,30,32,-33,-120,42,-45,5,2,8,16,9,33,26,10,51,-52,19,17,-43,18,-10,-21,-48,48,-57,-127,-80,34,22,-11,46,-30,-24,7,-50,-2,50,-12,38,-17,90,11,0,10,3,-33,3,32,8,13,19,-62,1,-5,-37,-21,11,24,-26,-19,-32,-34,12,0,7,-7,26,28,18,-18],[-0.0037138,-6,50,9,21,14,-4,-9,-2,-18,16,13,-14,-41,23,58,-45,-103,-14,10,69,13,4,-9,1,-6,34,-64,1,93,-21,12,10,25,2,30,-6,-44,19,-78,-60,-88,-27,-35,9,32,-26,34,-13,8,-9,-32,-28,-3,-29,19,9,7,-15,-10,-8,24,40,-5,19,-9,-23,-24,-28,127,-50,9,47,87,8,70,74,-45,-60,18,-21,18,10,26],[0.0302978,-87,-16,-9,6,-16,-8,-18,-6,-17,2,-1,-15,-22,-14,16,-36,-32,-6,-6,2,-7,1,7,-4,3,-38,4,-3,-23,-30,-127,1,5,-41,-32,10,3,5,1,35,-95,-2,-16,17,-6,0,-4,-4,6,19,51,3,-6,-5,-9,12,-14,-12,-33,12,-13,-55,-1,10,-23,21,-42,-4,42,94,104,-3,6,77,-23,49,67,-11,4,-36,8,-40,1],[-0.0005999,-14,66,-9,-29,13,0,10,-23,-1,54,32,-9,-27,74,17,-38,33,10,-20,-13,48,11,35,-21,-89,70,-93,77,-23,2,30,66,62,-55,-8,1,-80,43,84,84,8,61,-60,-26,7,0,-14,12,2,25,93,-52,14,-24,-24,4,29,-33,-1,115,34,73,-127,33,-98,58,-93,-45,-87,30,1,85,91,-41,28,-70,-65,114,57,-28,46,-12,57]],"bias":0.099422}
  function logit(net, f) {
    let score = net.bias
    for (const row of net.rows) {
      let v = row[1]
      for (let j = 0; j < row.length - 2; j++) v += row[j + 2] * f[j]
      if (v > 0) score += v * row[0]
    }
    return score
  }
  return {
    forward(text) {
      if (typeof text !== "string" || !text || text.length > 512) return null
      text = locationText(text)
      let top = -Infinity,
        hit = null,
        features,
        second = -Infinity
      let evidence = 0,
        precisePlace
      const address = /\d/.test(text) ? addressCountries(text) : null
      const properName = !address && /^\p{Lu}\p{Ll}/u.test(text)
      const language = address && addressLanguage(text, model.h.profiles)
      const ruralCA = address?.has("CA") && /\b[a-z]0[a-z] ?\d[a-z]\d\b/i.test(text)
      candidates(model, text, (f, lat, lng, country, i, j, two) => {
        const full = f[3],
          edit = f[21],
          sight = f[63],
          code = f[59],
          airport = f[39]
        const local = !sight && !code && !f[37] && !f[38]
        if (!edit && full && local && !airport && !f[26]) evidence |= 2
        if (sight && f[65] && (full || (f[34] && f[32])) && !f[8]) precisePlace = { country, lat, lng }
        if (code && (f[83] || f[68] >= 2)) evidence |= 8
        let score = logit(net, f) + f[72] + 0.5 * f[69]
        if (full && !edit) {
          if (f[37]) score += f[31] ? 12 : 15
          if (f[31] && f[40] && f[18] === 3 && local) score += 4
          if (f[40] && f[30] && !f[31] && f[18] >= 2 && f[26] && !f[20]) score += 3
          // A state or a monument may borrow the city's name. Prefer
          // the leading populated place when the query is unqualified.
          if (local && !airport && !f[8] && !f[20]) {
            if (f[18] === 3) score += f[46] ? 6 : 1.5
            if (f[45] && f[18] >= 2) score += 4.5
          }
          if (local && f[18] === 3 && f[20]) score += 0.9
          if (local && f[84] && f[18] && f[12]) score += 1
          if (local) score += airport ? 3 : f[26] ? 9 : 10.4
          // For homonyms, two independent indexes placing the same
          // name nearby outweigh a population-only tie breaker.
          if (properName && f[84]) score += f[27] ? 1 : 4.5
          if (properName && sight && !f[13] && !f[30] && !f[86] && !f[47]) score += 2
        }
        if (f[34] && f[32] && local) score += edit ? 3 : 8
        if (full && !edit && local && f[2] && !f[26] && !f[8] && !f[47] && !f[12]) score += 1.5
        if (local && !edit && !f[8] && f[32] && f[34] && f[6] && f[7]) score += 1.5
        if (f[15] && !code) score += edit ? 1 : 3
        if (local && !edit && !f[8] && f[5] && f[11] && !f[12] && !f[30] && f[9] >= 2) {
          if (f[35] || f[42]) score += 3 + f[18]
        }
        if (local && !edit && f[18] && !full && !f[8] && f[4] && !f[12]) {
          if (f[32] && !f[34] && !f[16]) score += f[18] + 2
          if (f[32] && / city$/i.test(text) && f[78]) score += 6
          if (f[9] <= 2 && / (?:international |regional )?airport$/i.test(text)) score += 4 + f[18]
        }
        if (edit) {
          if (two) score += full ? 2 : -1.5
          if (f[34] && f[32] && !f[8]) score += 2.5
          if (f[49] || f[50]) score -= 1.3
          if (f[32] && f[34] && !f[8] && (f[24] || f[23] || f[25] || f[22])) score += 1.5
          if (full && !two && (f[22] || f[23] || f[25] || f[24])) score += 1
          if (f[34] && !f[8] && f[32] && f[6] && f[7]) score += 1.5
          if (f[34] && f[32] && (f[14] >= 2 || f[15])) score += 1.5
          if (full && f[0] >= 1 && !f[26]) score += 1.8
          if (f[18]) score += 0.5
          if (f[23] && f[18] >= 2 && full && !two && !f[8]) score += 2
          if (f[15] && f[32] && f[6] && f[7]) score += 2
          if (full && !f[26]) score += 1.65 + 0.8 * f[23] + 0.8 * f[22] + 0.5 * f[25]
        }
        if (sight) {
          // Prefer a well-known landmark to a homonymous small town.
          score += 3 * f[64] + 2.4 * f[2] - 4 * f[8] + full - 1.7 * f[65]
          if (f[67] && full && !f[31]) {
            if (f[40] && f[0] <= 0.5) score += 10
            else if (f[2] || f[30]) score += 5
            else score -= 6
          }
          if (full && f[8] && f[2] && f[12] && f[64] > 1 && !f[47]) score += 4
          if (f[31] && f[13]) score -= 4
          if (full && !f[65] && !f[66] && f[2] && !f[47]) score += 1.5
          if (!full && f[2] && !f[65] && !f[66] && !f[8]) score += f[68]
          if (!full && f[65] && !f[68] && !f[34]) score -= 2
          if (f[34] && !full) score -= 1.5
          if (full && f[65] && f[8] && /\b(?:sector|district|arrondissement|zona|zone)\b/i.test(text))
            score += 12
          if (!f[65] && !f[66] && (full || (f[32] && f[34])) && (f[2] || f[67])) {
            score += 3 + 3 * f[72] + 3 * f[8]
          }
          if (f[65] && full && !f[8]) score += f[27] ? 1.5 : 0.5
          if (!full && f[67] && f[40] && f[68]) {
            score += 5
            if (/\([A-Z]{3}\)/.test(text)) score += 10
          }
          // A named feature with a matching town or a country qualifier
          // usually gives better coordinates than its enclosing city.
          if (f[2] && !f[65] && !f[66] && !f[8]) {
            if (f[68] >= 2 || (f[72] && f[32])) score += 3
            if (full && f[84]) score += 1.5
          }
          if (full && f[64] >= 1 && !f[65] && !f[66] && !f[67] && !f[2] && !f[8]) score += 2
          if (f[34] && f[32] && !f[65] && !f[66] && f[72] && f[2]) score += 2
          if (f[66] && !full && !f[34] && !f[68]) score -= 3
          if (!full && f[67] && f[40] && /airport|international|terminal/i.test(text)) score += 9
          if (full && f[64] > 1.6 && !f[65]) score += 4
        }
        if (local && full && edit && !f[26] && !two) score += 0.7
        if (f[38] && !full && !f[68]) score -= 1

        if (f[82] && !edit && !f[38] && !full) score += 6
        if (address) {
          if (!full && !f[83]) score += language(country)
          // Rural Canadian forward sortation areas can cover hundreds of
          // kilometres. Prefer a named locality within the same area.
          if (ruralCA && country === "CA" && !edit && !code && !f[12] && f[69] && (f[42] || f[4] || f[15]))
            score += 26
          if (f[59] && f[75] && !f[60] && !f[68] && f[0] >= 0.5) {
            if (f[72] || address.has(country)) score += 2
            if (f[79] && f[81]) score += 2
          }
          if (local && f[9] && (f[42] || f[5]) && f[34] && !edit && !f[12]) score += 2
          if (
            f[59] &&
            !f[85] &&
            f[0] <= 0.5 &&
            !f[83] &&
            !f[68] &&
            /^\s*\d{1,4}\s+.*\b(?:street|road|lane|avenue|drive|blvd|rd|ave|st|dr|ln)\b/i.test(text)
          )
            score -= 7
          if (f[59] && f[75] && f[72] && !f[60] && f[0] >= 0.5) score += 3
          if (f[59] && f[83] && !f[60]) score += 3
          if (f[59] && f[0] >= 0.5 && !f[60] && address.has(country) && address.size === 1) score += 3
          if (!f[59] && f[42] && !f[12] && f[18] && !edit && !f[38]) score += 1.5
          if (local && !edit && !f[12] && f[0] >= 0.5 && !full) {
            score += 1.5 * f[42] + f[18] * 0.7 + f[15] + f[69]
            if (f[35] && !f[6]) score -= 3
            // In a run-on address the locality usually immediately
            // precedes the final province, after the street address.
            if (f[17] && f[78] && !f[4] && f[43] && f[15]) score += 4
            if (f[4] && f[43] && f[9] && f[17] && !f[7]) score -= 2
          }
          if (code && !f[60] && f[0] >= 0.5 && (f[72] || f[83])) score += 3
          if (code && f[68] === 3) score += 3
          if (sight && !full && (f[65] || f[66]) && f[42]) score += 3

          if (f[27] && f[82] && !edit && !sight) score += 4
          if (f[27] && !edit && !sight && !f[38] && f[18] && f[4] && /[가-힣ぁ-ヿ一-龥]/.test(text))
            score += 1.5
          if (code && f[75] && f[0] >= 0.5 && f[15] && !f[60] && !f[68] && !f[14] && !f[83]) score -= 2
          if (f[27] && !edit && !f[82] && f[18] && f[4] && /[ก-๛א-תء-ي]/u.test(text)) score += f[18]
          if (
            f[59] &&
            f[0] >= 0.5 &&
            f[75] &&
            !f[60] &&
            address.has(country) &&
            /[가-힣ぁ-ヿ一-龥а-яёก-๛]/i.test(text)
          )
            score += 4
          if (f[27] && /[一-龥]/.test(text) && f[26] && f[18]) score += 2 + f[18] + f[4]
          if (f[59] && f[75] && !f[60] && f[0] >= 0.5 && address.has(country)) score += 1.5
          if (f[59] && country === "JP" && f[0] === 0.875 && !f[60]) score += 6
          if (f[27] && f[26] && f[18]) score += f[18] + f[4]
          if (f[59] && f[75] && f[0] >= 0.5 && f[79]) score += 1.5
          if (address.has(country)) score += 2.5
          if (f[59]) {
            if (f[83]) score += 5
            if (f[85] && !f[68] && !f[83]) score -= 20
            score += 2 * f[75] + 2 * f[72] + 2 * f[61] + 1.5 * f[15] + 2 * f[68] - 2 * f[60]
            if (address.has(country) && f[75] && f[0] >= 0.5) score += 4
            if (country === "US" && f[0] === 0.625 && !f[60] && (!address.size || address.has("US")))
              score += 2.5
            if (f[0] === 0.5 && !f[60] && address.has(country)) {
              if (country === "AT" && /gasse|straße/i.test(text)) score += 3
              if (country === "CH" && /strasse|gässli/i.test(text)) score += 3
              if (country === "AU" && /^\d+ [a-z ]+ (?:street|road|avenue|st|rd)\b/i.test(text)) score += 2
            }
            if (f[0] < 0.5 && !f[61]) score -= 5
          } else if (f[9] && f[8]) score += f[5] + f[42] + f[43] - f[44] + f[72]
        }
        // A region is context for a town, even when the local spelling
        // is absent from the administrative dictionary.
        if (!full && !edit && !code) {
          if (f[66] && f[5] && f[47] && f[71]) score -= 8
          if (f[6] && f[7] && f[47] && !f[5] && !f[12] && (local || f[65]) && f[71])
            score += 3 + 2 * f[68]
          if (f[87]) score += 14
          if (f[86]) score += (f[5] || (f[6] && f[7]) ? 10 : 4) + 2 * (f[69] + f[68])
          if (country === "IT" && !f[5] && f[68] && (address?.has(country) || /\(.*\)$/.test(text))) score += 7
        }
        if (full && f[86]) score += 6
        if (full && sight && f[65] && !f[8] && !f[47] && !f[30] && !f[13] && f[27]) score += 2
        if (score > top) {
          if (hit && (hit.lat !== lat || hit.lng !== lng)) second = top
          top = score
          features = f
          hit = { lat, lng, country, confidence: 0 }
        } else if (hit.lat !== lat || hit.lng !== lng) second = Math.max(second, score)
      })
      if (hit) {
        if (
          precisePlace &&
          precisePlace.country === hit.country &&
          !features[59] &&
          !features[63] &&
          Math.hypot(
            hit.lat - precisePlace.lat,
            (hit.lng - precisePlace.lng) * Math.cos((hit.lat * Math.PI) / 180),
          ) < 0.065
        ) {
          hit.lat = precisePlace.lat
          hit.lng = precisePlace.lng
        }
        hit.confidence = confidence(text, features, evidence, top, second)
      }
      if (hit?.country === "DD") hit.country = "DE"
      return hit
    },
  }
}


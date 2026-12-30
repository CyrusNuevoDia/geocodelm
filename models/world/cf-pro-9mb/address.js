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
export function addressCountries(text) {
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

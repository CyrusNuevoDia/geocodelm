// Street words and formatting provide a country prior even when a postal
// number is valid in several countries. Leave shared forms ambiguous.
const conventions = [
  [
    "US",
    /\b(?:street|st|avenue|ave|road|rd|lane|ln|blvd|drive|dr|highway|hwy|court|ct|parkway|pkwy|way|trail|terrace|suite|apt|north|south|west|east)\b/i,
  ],
  [
    "FR",
    /\b(?:rue|chemin|allee|allée|impasse|route de|boulevard de|avenue de|quai|lotissement|résidence|place de|cedex|lieu dit)\b/i,
  ],
  ["DE AT CH", /(?:stra(ss|ß)e|gasse|weg|platz|str\.|ring\b|\bam\b|\bauf der\b)/i],
  ["IT", /\b(?:via|viale|piazza|corso|vicolo|strada|località|largo|piazzale)\b/i],
  ["ES MX", /\b(?:calle|avenida|camino|carretera|plaza|paseo|carrer|urbanización|travesía)\b/i],
  ["BR PT", /\b(?:rua|travessa|praça|praca|estrada|rodovia|alameda|bairro)\b/i],
  ["NL BE", /(?:straat|plein|laan|dijk|gracht|singel|kade|steeg|plantsoen)\b|\b\d{4} ?[a-z]{2}\b/i],
  ["DK NO", /(?:vej|gade|gate|gata|veien|vegen|alleen)\b/i],
  ["SE", /(?:vägen|gatan|gränd|stigen|backen)\b/i],
  ["FI", /(?:tie|katu|polku|kuja)\b/i],
  ["PL", /\b(?:ulica|ul|aleja|aleje|osiedle)\b|\b\d{2}-\d{3}\b/i],
  ["CZ SK", /[řěůčšž]/i],
  ["HU", /\b(?:utca|út|tér|körút|köz)\b/i],
  ["RO", /\b(?:strada|bulevardul|calea|intrarea|aleea)\b/i],
  ["TR", /\b(?:mahallesi|sokak|caddesi|sokağı|mah|cad)\b/i],
  ["JP", /[ぁ-ヿ丁目番地都県]|\b\d{3}-\d{4}\b/],
  ["KR", /[가-힣]/],
  ["CN", /[街道路区省市镇号]/],
  ["RU UA", /[а-яё]/i],
  ["GR", /[α-ω]/i],
  ["IN", /[\u0900-\u0dff]/],
  ["TH", /[ก-๛]/],
  ["ID", /\b(?:jalan|jl|kecamatan|kabupaten)\b/i],
  ["GB", /\b[a-z]{1,2}\d[a-z\d]? ?\d[a-z]{2}\b/i],
  ["CA", /\b[a-z]\d[a-z] ?\d[a-z]\d\b/i],
]
export function addressCountries(text) {
  const list = new Set()
  for (const [codes, re] of conventions) if (re.test(text)) { for (const cc of codes.split(" ")) list.add(cc) }
  return list
}

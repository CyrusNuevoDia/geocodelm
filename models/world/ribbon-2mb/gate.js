// A whole place name, an explained address and an edit of a dictionary
// word imply very different odds, even at the same ranker margin.
const everyday = new Set((
  "home work office online nowhere anywhere unknown none null undefined test testing sample example demo foo bar baz temp default admin root user guest login password private other address here there please team club business company service services limited group global international llc inc ltd corp com org net studio software data project school restaurant shop store house cafe bank mall hotel park street road avenue garden airport station museum university church hospital market center centre plaza place city central north south east west new old blue white black red green brown orange apple happy spring love normal reading mobile hello pizza music king queen hill river water beach mountain football google facebook amazon microsoft netflix youtube abc xyz the this that it a of in to on at for is and or i me my you do go no yes ok hi bye thanks help good bad time today day night morning tomorrow world earth remote everywhere somewhere location map search where near from live best first last name mail email phone number book car dog cat coffee tea food lunch dinner room flight main high customer support sales order item product model version series code unit account payment invoice shipping error state status file server report meeting call message weather news alice bob john smith david davidson mary joseph peter paul richard george james frank jennifer jane maria mark anthony kevin robin michael lewis martin wilson thomas william robert charles roger steve adam daniel jack tom sam mike franklin ford lincoln taylor miller oliver joe alex anderson lee williams jon sarah emily anna jones alexander jordan ben henry chris nick samuel jackson toyota samsung tesla iphone ipad android windows mac laptop macbook watch pro max nike adidas sony dell hp lenovo intel twitter instagram linkedin spotify github slack zoom chrome chatgpt openai python linux javascript java tool art rat bat job money horse exam nothing blank broadband camera tv channel system beta document draft final hall lion jim pat sport united game cloud app podcast movie song delivery size right left side way clock table grand war peace rock square police department training foundation research science history lake lane drive bay fan sports running walking bear wolf mouse fox fish bird pink purple yellow gold silver gray light sun moon sky star sea forest wood tree rose flower snow rain wind stone sand bridge port village college court union saint heights farms capital point view valley gardens building terminal national downtown northern southern eastern western"
).split(" "))
const landmarkWords = /\b(?:airport|station|terminal|bridge|park|garden|square|market|street|road|plaza|island|lake|mount|mountain|river|falls|national|museum|gallery|university|stadium|tower|castle|palace|temple|cathedral|church|mosque|hotel|hospital|monument|theatre|aeroport|bahnhof|museo|musee)\b/i
export function evidence(text, f, hit, address, match, margin, x) {
  const q = text.trim()
  const lower = q.toLowerCase()
  const words = lower.match(/[a-z]+/g)
  let generic = 0
  if (words) for (const w of words) if (everyday.has(w)) generic++
  const digits = q.match(/\d/g)?.length ?? 0
  const count = q.split(/\s+/).length
  x.set(f)
  x.set([
    match, margin, +!!generic, generic / (words?.length || 1), +landmarkWords.test(q),
    +/^[A-Z][a-z]/.test(q), +(q !== lower), +(count === 1), +(count === 2), +(count >= 3),
    +/^[0-9]+$/.test(q), +/^\d{5}$/.test(q), +/^\d{6}$/.test(q), +/^[a-z]+[ -]?\d+$/i.test(q),
    +/^\d+[ -]?[a-z]+$/i.test(q), +/\d[a-z]|[a-z]\d/i.test(q), +/([a-z])\1{2}|@|https?:|^[=<>]|\d+[:/]\d+/i.test(q),
    +(address?.has(hit.country) ?? false), +!!address?.size, digits / q.length,
    +/[^\x00-\x7F]/.test(q), +/^[\p{L}\p{M} '-]+$/u.test(q), +/^(?:19|20)\d{2}$/.test(q),
    +/^[A-Z]{2,3}$/.test(q), +/^\d{4}-\d{1,2}-\d{1,2}/.test(q),
  ], 83)
  return x
}
export function confidence(x, logOdds, text, corrected) {
  const rank = Math.sqrt(x[83] * x[84])
  const neural = Math.min(rank, 1 / (1 + 4 * Math.exp(-logOdds)))
  const q = text.trim().replace(/^📍\s*/, "")
  const direct = x[3] && !x[8] && !x[21] && !x[59]
  const alias = x[26], foreign = x[27], popular = x[18], sight = x[63]
  const administrative = x[37] || x[38]
  const airport = x[40] && (x[39] || x[67] || sight && x[65] && x[64] >= 2 || alias && popular >= 2)
  const supported = x[68] || x[69] || x[34] && (x[32] || x[47]) || x[72]
  const landmark = sight && x[3] && (x[2] || x[64] >= 1.5)
  const label = x[96] || x[97] || /^\d+ +\d+$/.test(q)
  const generic = x[86] === 1
  const noise = x[99] || x[105] || x[107] || /^(?:[a-z] ){2,}[a-z]$|^(.)\1+$|^1234(?:56)?$/i.test(q)
  const weak = .06 * rank
  // Units, program identifiers and web handles often contain valid
  // two-letter country codes and short numbers.
  if (/^\d+(?:[.,]\d+)?\s*(?:[kmgpt]i?b|[kmg]hz|[ckm]m|kg|oz|lb|mg|ml|kw|mph|gbps|am|pm|mins?|hours?|days?)\b/i.test(q) ||
      /(?:https?:|www\.|@|^[=+<>#]|[_{}]|\p{Extended_Pictographic})/iu.test(q)) return weak
  // A matched road without a locality and a product-like label have
  // no independent evidence for the location of a partial lexical hit.
  if (x[8] && x[36] && !x[34] && !x[69] && !x[68] && !x[59]) return weak
  if (sight && label && x[98] && landmark && !noise) return rank
  if (label && x[30] && !x[61] && !x[14] && !x[15] && !x[69]) return weak
  // A bare acronym can be a GeoNames alternate for a small settlement.
  // Prefer transport records and corroborated city or country codes.
  if (x[106] && x[39] && !x[18]) return weak
  if (x[31] && alias && !x[18] && !supported) return weak
  if (!direct && !(x[3] && x[23]) && x[85] && !x[89] && !x[47] && !x[68] && !x[69] && !x[8] && !x[87] && !foreign) return weak
  // Everyday words can look like a high-population alias after spaces
  // are removed. The spelling index alone cannot validate the phrase.
  if (alias && !foreign && !supported && x[85] && x[2] && !x[89]) return weak
  if (x[21] && !corrected && !x[89] && !foreign && !x[47] && (x[49] || x[30]) && !x[68]) return weak
  if (direct && !alias && !sight && !generic && x[103] && x[104]) return x[84]
  if (x[30] && !foreign && !supported && !administrative && !airport && !landmark && !x[89] && !(alias && popular)) return weak
  if (direct && x[31] && !administrative && !foreign && !airport && !landmark && !x[18]) return weak
  if (noise || label && !x[61] && !x[14] && !x[15] && !(supported && !x[21] && !generic) && !landmark) return weak
  if (generic && !x[61] && !x[68] && !x[69] && !(direct && administrative && !x[30]) &&
      !(landmark && x[2] && x[89] && !x[65]) &&
      !(direct && x[89] && popular >= 2 && !alias)) return weak
  if (corrected && !x[8] && !x[85] && x[0] >= .5) return x[84]
  if (x[59]) {
    if (x[61] || x[14] || x[68] || x[100] || x[15] && x[0] >= .5) return rank
    if (x[94] && x[81] || x[95] && x[80]) return rank
    return x[93] && !x[60] && x[0] >= .5 ? neural : weak
  }
  if (foreign && popular && (x[47] || /[،，、]/.test(q)) && !x[21] && !x[8] && !x[30]) return x[84]
  if (x[34] && !x[9] && (x[14] === 2 || x[15] === 2) && !x[21] && !alias && !generic) return x[84]
  if (direct && administrative && (!x[31] || x[40])) return x[84]
  if (direct && alias && !foreign && x[0] <= .625 && !generic && !x[31] && (popular || x[88])) return rank
  if (alias && !foreign && !x[34] && !x[89] && !x[2] && !x[18]) return weak
  if (x[8] && x[3] && !x[21] && !alias && !sight && !x[30] && !generic && /\b\d{5,6}\b/.test(q)) return x[84]
  if (direct && alias && !popular && !foreign && !x[34]) return weak
  if (supported || landmark || airport && x[3] || x[82] && !x[21]) return rank
  if (x[8] && !x[21] && !alias && x[0] >= .5 && (x[11] || x[100] || /\b\d{4,6}\b/.test(q))) return rank
  if (x[3] && !x[21] && !alias && !sight && !generic && x[89] && !x[31]) return rank
  if (x[8]) return x[11] && x[43] && x[5] || popular && x[0] >= .5 && (x[3] || x[43] || x[47]) ? neural : weak
  if (direct) {
    if (foreign || popular && !x[31]) return rank
    if (x[30]) return !alias && !sight && !x[31] && x[89] ? x[84] : weak
    if (!alias && !sight && (q.length > 4 || x[89])) return x[84]
    return weak
  }
  if (x[3] && x[21] && !x[74] && (popular >= 2 && x[0] >= .625 || x[0] >= .75 && (x[22] || x[23] || x[25]))) return rank
  if (!x[8] && !x[21] && !alias && !x[9] && x[10] && x[0] >= .5 && !generic) return neural
  if (!x[21] && (popular && x[47] || foreign && popular || x[34] && x[0] >= .625 ||
      popular >= 2 && x[0] >= .625 && (x[9] <= 1 && x[4] || x[87]))) return neural
  return weak
}

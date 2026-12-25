// Decides whether two names mean the same town: Shinjuku, Shinjuku-ku and 新宿区 do, and so do Stockholm and "Stockholms kommun".
const LETTERS: Record<string, string> = { ł: "l", ø: "o", đ: "d", ð: "d", ß: "ss", ı: "i", æ: "ae", œ: "oe", þ: "th" }
export const fold = (s: string) =>
  s.toLowerCase().replace(/[łøđðßıæœþ]/g, (c) => LETTERS[c]).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’'ʻ`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()

const BEFORE = /^(the |(royal |london |metropolitan )*borough of |((rural )?city|town|village|shire|district|municipality|county|municipal district|regional municipality) of |(municipio|municipi|partido|departamento|provincia|distrito|canton|comuna|commune|concelho|ayuntamiento|estado|region) (de la |de los |del |de |di |do |da |d )|(gemeente|gemeinde|gmina|comuna|comune di|municipiul|orasul|oras|stadt|opcina|opstina|obshtina|obstina|grad|dimos|dhimos|bashkia|powiat|kreisfreie stadt|landeshauptstadt) )/
const AFTER = / (shi|ku|cho|machi|mura|son|ken|fu|to|xian|qu|zhen|xiang|qi|diqu|sheng|zizhixian|zizhiqu|city|town|district|county|shire|municipality|metropolitan municipality|regional council|city council|council|borough|metropolitan borough|kommun|kommune|kunta|vald|linn|novads|pagasts|pilseta|savivaldybe|rajono savivaldybe|miesto savivaldybe|raion|rayon|obec|mesto|stadt|gemeente|province|prefecture)$/
const JOINED = /(?<=^\p{L}{4,})(shi|cho|machi|mura)$/u // Rankoshimachi
const AREA = /(自治[县縣州区區旗]|地区|地區|[市区區町村县縣镇鎮乡鄉旗省府県都]|[시군구읍면])$/u

/** Every form of a name that counts as the same. */
export function keys(name: string): string[] {
  const found = new Set<string>()
  // NFKD takes Korean syllables apart, so their endings go first.
  const spell = (part: string) => {
    let words = fold(part)
    for (let i = 0; i < 4 && words; i++) {
      found.add(words.replaceAll(" ", ""))
      found.add(words.replaceAll(" ", "").replace(JOINED, ""))
      const genitive = / kommune?$/.test(words)
      const shorter = words.replace(AFTER, "").replace(BEFORE, "").trim()
      if (genitive) found.add(shorter.replace(/s$/, "").replaceAll(" ", ""))
      if (shorter === words) break
      words = shorter
    }
  }
  for (const part of [name, ...name.split(/\s*[/()]\s*|\s+[-–]\s+|,\s+/)]) {
    spell(part)
    if (part.length > 1 && AREA.test(part)) spell(part.replace(AREA, ""))
  }
  found.delete("")
  return [...found]
}

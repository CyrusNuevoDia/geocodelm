import { tune } from "./tune.ts"
import { fold } from "./letters.ts"
import { type Heard, parseSounds } from "./patterns.ts"
import { compile } from "./rules.ts"
import { mandarin, sound } from "./scripts.ts"

/** One guess at how a query sounds. `silent` scales the cost of vowels it leaves out; `toll` is what assuming this reading costs, in nats. */
export type Hearing = { heard: Heard; silent: number; toll: number; via: string }

/** A Latin spelling from an unknown language. */
const latin = compile(
  "a>a b>b c(eiy)>[scC] c>[kcC] d>d e>e f>f g(eiy)>[gJZx] g>g h>h i>i j>[JyZxh] k>k l>l m>m n>n o>o p>p q>[kCg] r>r s>[sSz] t>t u>u v>[vfwb] w>[wvu] x>[xSk]s? y(aeiou)>y y>[iyY] z>[zcs]" +
    " ch>[CSxk] tch>C tsch>C sch>S sh>S shch>S cz>[Cc] cs>[Cc] ck>k dz>[zcJ] dj>J dzh>J gh>g gn>[ny]y? kh>[xkh] ll>[ly] ng>[N]g? nh>[ny]h? ny>ny ou>[uo]u? oe>[ouw]e? ph>[fp] qu>k[wv]? sz>[sS] th>t ts>c tz>c tj>[Cc] zh>[ZJ] hs>S" +
    " as$>a~[sS]~ is$>i~[sS]~ us$>u~[sS]~ os$>o~[sS]~ o$>o~ e$>e~ a$>a~",
)

/** Latin letters that stand for Arabic ones, vowels mostly missing: "mdyswn" is Madison. */
const consonantal = compile(
  "a>[aeiou]? b>[bp] c>k d>d e>e? f>[fv] g>[gJ] h>[hae] i>[iyea] j>[JgZ] k>k l>l m>m n>n o>[ou] p>p q>[kg] r>r s>s t>t u>[uo] v>v w>[uowv] x>x y>[iyea] z>z" +
    " kh>[xk] gh>[gx] sh>S ch>C zh>Z ng>[N]g? tsh>C th>[ts] dh>d ^aw>[ou] ^ay>[iea] h$>[ae]?",
)

/** Japanese and Korean readings pad consonants with vowels: "gurimuzubi" is Grimsby, "moseukeuba" is Moscow. */
const japanese = compile(
  "a>a i>i u>u? e>e o>o to>to? do>do? k>k g>g s>[st] sh>S z>z j>[Jz] t>t ch>[Ct] ts>[ct] d>d n>[nm] h>[hxf] f>[fh] b>[bv] p>p m>m y>y r>[rl] l>[lr] w>w v>v",
)
const korean = compile(
  "a>a ae>[ea] ya>ya eo>[oeua] e>e yeo>y[oeu] ye>ye o>o wa>wa oe>we wae>we yo>yo u>u wo>w[oeu] we>we wi>wi yu>yu eu>Y? ui>i i>i" +
    " g>[gk] kk>k n>n d>[dt] tt>t r>[rl] l>[lr] m>m b>[bpv] pp>p s>[sS] ss>s j>[Jz] jj>J ch>[Cc] k>k t>[tds] p>[pfv] h>[hx] ng>[Nn]",
)
const JAPANESE = /^(?:(?:[kgnhbpmr]y|sh|ch|ts|[kgsztdnhbpmyrwfvjl])?[aeiou]|n(?![aeiouy]))+$/
const KOREAN = /^(?:(?:kk|tt|pp|ss|jj|ch|[gndrlmbsjktph])?(?:yeo|yae|wae|ae|ya|eo|ye|wa|oe|yo|wo|we|wi|yu|eu|ui|[aeoui])(?:ng|[gnlmbktps](?![aeiouyw]))?)+$/
const PINYIN = /^(?:[bpmfdtnlgkhjqxrzcsyw]|zh|ch|sh)?(?:i?a(?:ng?|[io])?|ua(?:ng?|i)?|i?e|i(?:ng?|u|ong)?|en?g?|ei|ou?|ong|u(?:[ino]|an|e)?|v|er|ie|ue|uo)$/

/** Every plausible hearing of some lower-case words. `readHan` gives the pinyin of a Han character. */
export function hearings(words: string[], readHan: (han: string) => string): Hearing[] {
  const read = (reading: (word: string) => string) =>
    parseSounds(
      words
        .map((word) =>
          word.replace(/[\p{Script=Latin}\p{M}]+|[^\p{Script=Latin}]+/gu, (run) =>
            /\p{Script=Latin}/u.test(run) ? reading(fold(run)) : (sound(run, (han) => mandarin(readHan(han))) ?? ""),
          ),
        )
        .join(" "),
    )
  const text = words.join(" ")
  const plain = { heard: read(latin), silent: 1, toll: 0, via: "plain" }
  if (/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text)) {
    if (/[\u0590-\u06ff]/.test(text)) plain.silent = tune("abjadSilent", 0.2)
    if (/[\u0900-\u0eff]/.test(text)) plain.silent = 0.7
    return [plain]
  }
  const found: Hearing[] = [plain]
  const joined = fold(words.join(""))
  const vowels = joined.match(/[aeiou]/g)?.length ?? 0
  if (vowels < joined.length * 0.3 && joined.length > 3) found.push({ heard: read(consonantal), silent: tune("abjadSilent", 0.2), toll: tune("abjad", 2), via: "abjad" })
  if (words.length > 1 && words.every((word) => PINYIN.test(word))) found.push({ heard: read(mandarin), silent: 1, toll: tune("pinyin", 1), via: "pinyin" })
  else if (joined.length > 4) {
    if (JAPANESE.test(joined)) found.push({ heard: read(japanese), silent: 1, toll: tune("japanese", 2), via: "japanese" })
    if (/eu|eo/.test(joined) && KOREAN.test(joined)) found.push({ heard: read(korean), silent: 1, toll: tune("korean", 1), via: "korean" })
  }
  return found
}

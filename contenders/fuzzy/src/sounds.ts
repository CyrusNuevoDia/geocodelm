import { tune } from "./tune.ts"
import { compile } from "./rules.ts"

/** Broad sounds. S = sh, Z = zh, C = ch, J = dj, c = ts, x = kh, N = ng, Y = the vowel of Russian "y" and Turkish "i without dot". */
export const SOUNDS = "\0aeiouYbpfvwdtszSZCJcgkhxlrmnNy"

const VOWELS = "ā>a á>a à>a â>a ã>a ä>e å>o ă>a ą>a ạ>a ả>a ē>e é>e è>e ê>e ë>e ė>e ę>e ě>e ĕ>e ẹ>e ī>i í>i ì>i î>i ï>i į>i ĩ>i ı>Y ō>o ó>o ò>o ô>o õ>o ö>o ø>o ő>o ơ>o ŏ>o ū>u ú>u ù>u û>u ü>u ů>u ű>u ư>u ŭ>u ų>u ũ>u ə>e æ>e œ>e"
const LETTERS =
  VOWELS +
  " a>a b>b c(eiyéèêíî)>s c>k d>d e>e f>f g>g h>h i>i j>J k>k l>l m>m n>n o>o p>p q>k r>r s>s t>t u>u v>v w>w x>ks y(aeiouáéíóúāēīōūäöü)>y y>i z>z" +
  " ł>l đ>d ð>d þ>t ß>s ñ>ny š>S ž>Z č>C ć>C ś>S ź>Z ż>Z ş>S ș>S ţ>c ț>c ç>s ğ>  ř>r ň>n ń>n ľ>l ť>t ď>d ģ>g ķ>k ļ>l ņ>n" +
  " sh>S sch>S ch>C tch>C zh>Z kh>x gh>g ph>f th>t ts>c tz>c dj>J dzh>J ck>k qu>kw ng>N"

const SLAVIC = "c>c č>C š>S ž>Z ch>x j>y ě>ye w>v đ>J ć>C dž>J h>h lj>ly nj>ny y>i"
const SPANISH = "ll>y j>x g(eiéí)>x gu(eiéí)>g h>  ch>C z>s v>b qu>k ü>w"
const FRENCH_AFRICA = "ou>u ch>S dj>J gn>ny tch>C qu>k oua>wa oui>wi é>e"
const INDIC = "kh>k ph>p chh>C jh>J bh>b dh>d gh>g w>v ee>i oo>u th>t"
const NORDIC = "å>o ä>e ö>o ø>o æ>e kj>C tj>C sj>S skj>S j>y w>v ck>k aa>o gj>y hj>y c>k y>i"

/** How spelling maps to sound, by country. Countries not listed use LETTERS alone. */
const SPELLING: [countries: string, rules: string][] = [
  ["CN", "zh>J q>C x>S j>J r>Z r$>r er>er z>c c>c h>x ng>N ch>C sh>S"],
  ["TW", "hs>S ch>J k>g t>d p>b ts>c ng>N j>Z h>x"],
  ["ES MX AR CO PE VE CL EC GT CU BO DO HN PY SV NI CR PA UY PR GQ", SPANISH],
  ["BR PT AO MZ CV GW ST", "ão>aun ãe>ain õe>oin ões$>oins lh>ly nh>ny ch>S x>S j>Z g(eiéí)>Z gu(eiéí)>g qu(eiéí)>k qu>kw h>  ç>s z$>s w>v"],
  [
    "FR RE GP MQ GF BE LU MC",
    "eau>o aux$>o au>o ou>u oi>wa ch>S j>Z g(eiéèy)>Z gu(eiéè)>g gn>ny qu>k h>  ai>e ay>e ei>e eu>o œu>o x$>  s$>  t$>  d$>  es$>  e$>  er$>e ez$>e y>i ill>iy ent$>an en>an em>am ain>en in>en",
  ],
  ["CI SN ML BF NE CM GA CG CD BJ TG MG GN HT DZ MA TN MR TD CF DJ KM BI RW", FRENCH_AFRICA],
  [
    "US GB CA AU NZ IE ZA",
    "tion>Son sion>Zon igh>ay ee>i ea>i oo>u ou>u ow>o aw>o au>o ew>yu ay>ey ai>ey ey$>i ie$>i y$>i e$>  es$>s wh>w kn>n wr>r g(e)>J ch>C ck>k ur>er ough>o th>t ue$>u",
  ],
  ["DE AT CH LI", "sch>S ch>x chs>ks tsch>C z>c tz>c w>v v>f ei>ay ie>i eu>oy äu>oy ä>e ö>o ü>u j>y qu>kv ck>k ah>a eh>e oh>o uh>u ih>i ^st>St ^sp>Sp th>t c>k ph>f"],
  ["NL SR", "oe>u ij>ey ui>oy ou>au sch>sx g>x w>v v>f j>y ee>e oo>o aa>a uu>u z>z ch>x"],
  ["IT SM VA", "ch>k gh>g gli>ly gn>ny sc(eiéì)>S sci(aou)>S c(eiéì)>C ci(aou)>C g(eiéì)>J gi(aou)>J z>c qu>kw h>  cc(ei)>C gg(ei)>J zz>c"],
  ["PL", "sz>S cz>C rz>Z ż>Z ź>Z ś>S ć>C dz>z dź>J dż>J ch>x w>v ł>l c>c j>y ó>u ą>on ę>en si(aeouąęó)>S y>Y szcz>SC"],
  ["CZ SK HR SI BA RS ME MK LT LV", SLAVIC],
  ["HU", "sz>s s>S cs>C zs>Z gy>d c>c cz>c j>y ly>y ny>ny ty>t ö>o ő>o á>a a>a"],
  ["RO MD", "c(ei)>C ch(ei)>k g(ei)>J gh>g ș>S ş>S ț>c ţ>c ă>a â>Y î>Y j>Z"],
  ["TR AZ TM CY", "c>J ç>C ş>S ğ>  j>Z y>y x>x q>g"],
  ["VN", "đ>d d>z gi>z nh>n ng>N ngh>N ch>C tr>C x>s kh>x th>t qu>kw gh>g c>k y>i"],
  ["ID MY BN TL SG", "c>C j>J sy>S kh>x ng>N ny>ny ch>C"],
  ["KR KP", "eo>o eu>Y ae>e oe>we ui>i j>J ch>C ŏ>o ŭ>Y"],
  ["RU UA BY KZ KG UZ TJ MN BG", "zh>Z kh>x ts>c ch>C shch>S yy$>i iy$>i y(aeiouë)>y y>Y"],
  ["IN PK BD NP LK MM", INDIC],
  ["SE NO DK IS FO", NORDIC],
  ["FI EE", "ä>a ö>o j>y y>u aa>a ää>a ii>i uu>u ee>e oo>o w>v"],
  ["GR", "ch>x th>t dh>d gk>g mp>b nt>d"],
  ["AL XK", "q>C ç>C xh>J x>z zh>Z gj>J nj>ny dh>d ë>Y c>c j>y y>i th>t"],
  ["SO", "x>h c>  q>k dh>d"],
]

export const spoken = (() => {
  const base = compile(LETTERS)
  const byCountry = new Map(
    SPELLING.flatMap(([countries, rules]) => {
      const rewrite = compile(LETTERS, rules)
      return countries.split(" ").map((country) => [country, rewrite] as const)
    }),
  )
  return (name: string, country: string) => (byCountry.get(country) ?? base)(name)
})()

/**
 * What it costs, in nats, to write the second sound as the first: "nN" is an n heard for the name's ng. Pairs not listed cost UNLIKE.
 * The tiers are rounded by hand after counting which sounds line up in data/train.
 */
const CONFUSIONS: [number, string][] = [
  [1.3, "iY hx nN Yi xh"],
  [2.1, "rZ tc uw CJ zZ iy wu JZ ZJ yi"],
  [2.8, "kg SZ ZS wo ow ie ao kx cC JY"],
  [3.2, "ae bv vb sc uo td au fv vf vw wv pf gh bp ou Jz zJ eY ea Yu Ye"],
  [3.7, "yJ kC aY kJ SC CS gx Ss sS uv rl kc pb sz zs Cc cs lr"],
  [4.3, "Jg tJ dz JC eo ei nm ue oY cz zc oe ai"],
  [5, "Cx cZ gZ kh iu dt sZ Jy cJ Nn Jd dJ oa gJ gk xk xg ya Ya mn"],
  [6, "hk hf Zc ry mg ey ye ia fw Zy Zs sC eu oi io fp fb Cy bm Sx Sh ts tC st ck mN Nm rt dr rd ln nd cd uY wb fh"],
]
const SAME = tune("free", 0.15)
const UNLIKE = tune("unlike", 9)
const LEVEL = tune("level", 1)

export const swapCosts = (() => {
  const table = SOUNDS.split("").map((a) => SOUNDS.split("").map((b) => (a === b ? SAME : UNLIKE)))
  for (const [cost, pairs] of CONFUSIONS) for (const [heard, named] of pairs.split(" ")) table[SOUNDS.indexOf(heard)][SOUNDS.indexOf(named)] = cost * LEVEL
  return tune("swap", table)
})()

const costOf = (tiers: [number, string][], otherwise: number) => (sound: string) => (sound === "\0" ? 0 : (tiers.find(([, sounds]) => sounds.includes(sound))?.[0] ?? otherwise))
/** Cost of a sound that only the query has, and of one that only the name has. */
export const added = costOf([[5, "aeigy"], [6, "ouhkJs"]], tune("addConsonant", 7.5))
export const dropped = costOf([[1.7, "hy"], [2.5, "eYw"], [3.1, "aiou"], [3.5, "dtscZ"]], tune("dropConsonant", 4.5))

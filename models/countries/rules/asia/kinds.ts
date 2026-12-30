// Words for kinds of area. A name is stored as its stem and a kind, and matches with the kind, without it, or with another one.

/** Groups that kinds fall into. "Kita Ward", "Kita-ku" and 北区 agree, "Kita City" disagrees. */
export const GROUPS = ["", "country", "region", "prefecture", "city", "district", "county", "town", "village", "banner"] as const
export type Group = (typeof GROUPS)[number]

/** Local endings, longest first, and the Latin ending an answer's name gets. Characters are the simplified ones, as after folding. */
type Kind = { tail: string; group: Group; shown: string }
const kinds = (list: string): Kind[] => list.split("|").map((k) => { const [tail, group, shown = ""] = k.split(":"); return { tail, group: group as Group, shown } }).sort((a, b) => b.tail.length - a.tail.length)
const CHINESE = kinds("特别行政区:region|自治区:region|省:region|自治州:prefecture: Prefecture|地区:prefecture: Prefecture|盟:prefecture: League|市:city|自治县:county: County|县:county: County|自治旗:banner: Banner|旗:banner: Banner|林区:district: District|新区:district: New District|区:district: District|街道办事处:town: Subdistrict|街道:town: Subdistrict|镇:town|乡:town|村:village|社区:village|里:village")
export const KINDS: Record<string, Kind[]> = {
  CN: CHINESE, TW: CHINESE, HK: CHINESE, MO: CHINESE,
  JP: kinds("都:region|道:region|府:region|县:region|市:city|区:district:-ku|郡:county:-gun|町:town|村:village"),
  KR: kinds("특별자치도:region|특별자치시:region|특별시:region|광역시:region|직할시:region|자치도:region|도:region|시:city|구:district:-gu|군:county:-gun|읍:town:-eup|면:town:-myeon|동:town:-dong|가:town:-ga|리:village:-ri"),
}
/** Kinds as heard in Japanese addresses written in kana. */
export const SAID: Record<string, string> = { と: "都", どう: "道", ふ: "府", けん: "县", し: "市", く: "区", ぐん: "郡", ちょう: "町", まち: "町", むら: "村", そん: "村" }

const LATIN: Record<string, string> = {
  CN: "region:sheng,zizhiqu,province,prov,autonomous region,ar,municipality|prefecture:diqu,meng,zizhizhou,prefecture,pref,autonomous prefecture,league|city:shi,city|district:qu,district,dist,ward,new district,new area,xinqu|county:xian,zizhixian,county,autonomous county,hsien|banner:qi,banner,zizhiqi|town:zhen,xiang,jiedao,town,township,subdistrict,street|village:cun,village",
  TW: "region:province,sheng|city:shi,shih,city|district:qu,district,dist|county:xian,hsien,county|town:zhen,chen,xiang,hsiang,siang,town,township,urban township,rural township|village:cun,tsun,li,village",
  JP: "region:ken,fu,to,do,prefecture,pref,metropolis|city:shi,city|district:ku,ward,district|county:gun,district,county|town:cho,machi,town|village:mura,son,village",
  KR: "region:do,province,teukbyeolsi,gwangyeoksi,teukbyeoljachido,teukbyeoljachisi,special city,metropolitan city,special self governing province|city:si,shi,city|district:gu,ku,district|county:gun,kun,county|town:eup,up,myeon,myun,myon,dong,tong,ga,town,township|village:ri,li,ni,village",
}
LATIN.HK = LATIN.MO = "district:district,qu|city:city|village:tsuen,village|town:town,new town|region:sar,special administrative region"
/** Latin words for kinds, without spaces, and their groups. */
export const LATIN_KINDS: Record<string, Map<string, Group[]>> = Object.fromEntries(Object.entries(LATIN).map(([country, list]) => {
  const words = new Map<string, Group[]>()
  for (const part of list.split("|")) { const [group, names] = part.split(":"); for (const n of names.split(",")) { const key = n.replaceAll(" ", ""); words.set(key, [...(words.get(key) ?? []), group as Group]) } }
  return [country, words]
}))

const PEOPLES = "(?:(?:蒙古|回|藏|维吾尔|苗|彝|壮|布依|朝鲜|满|侗|瑶|白|土家|哈尼|哈萨克|傣|黎|傈僳|佤|畲|高山|拉祜|水|东乡|纳西|景颇|柯尔克孜|土|达斡尔|仫佬|羌|布朗|撒拉|毛南|仡佬|锡伯|阿昌|普米|塔吉克|怒|乌孜别克|俄罗斯|鄂温克|德昂|保安|裕固|京|塔塔尔|独龙|鄂伦春|赫哲|门巴|珞巴|基诺|各)族)+"
export const PEOPLE = new RegExp(`^(.+?)(${PEOPLES}|维吾尔(?=自治区)|哈萨克(?=自治)|蒙古(?=自治))$`, "u")
/** A people's name between a stem and its kind: 麻阳[苗族]自治县. */
export const PEOPLE_AT = new RegExp(`^(?:${PEOPLES}|维吾尔(?=自治区))`, "u")

/** 即墨区 is 即墨 and 区. Stems of one character stay whole when they're looked up, see open.ts. */
export function split(name: string, country: string): { stem: string; kind: number } {
  const list = KINDS[country]
  // 京都 isn't the capital 京.
  const kind = name === "京都" ? -1 : list.findIndex((k) => name.endsWith(k.tail) && name.length > k.tail.length)
  if (kind < 0) return { stem: name, kind: -1 }
  const stem = name.slice(0, -list[kind].tail.length)
  return { stem: country === "CN" && stem.length > 2 && /[族尔克古]$/.test(stem) ? (stem.match(PEOPLE)?.[1] ?? stem) : stem, kind }
}

/** What follows a name that is a street's or a building's: 南京路, 昭和通, "Nanjing Road". */
export const STREET: Record<string, RegExp> = {
  zh: /^(?:[东西南北中一二三四五六七八九十]{0,2}[路街巷弄衖]|大道|大街|大马路|正街|胡同|[一二三四五六七八九十]段|公路|广场|大厦|小区|花园|号|号楼)(?!道|镇|乡)/u,
  JP: /^(?:通|通り|どおり|街道|线|丁目|番|号|桥|川|山|ビル|びる)/u,
  KR: /^(?:대로|로|길|[0-9]+가|교)(?![동읍면])/u,
}
export const LATIN_STREET = new Set("road rd street st str avenue ave lane ln blvd boulevard highway hwy lu jie dajie dadao xiang dori doori tori ro gil daero beilu nanlu donglu xilu zhonglu".split(" "))
/** Words that say nothing about where. */
/** The same in characters: old town, scenic area, hot spring, station, airport, nearby. Folded to simplified characters. */
export const LOCAL_NOISE = /古镇|古城|古村|古街|老街|苗寨|风景区|景区|梯田|温泉|驿|国际|空港|机场|火车站|附近|周边|한옥마을|마을|역$|국제|공항|근처/g
export const NOISE = new Set("no room floor f flat unit block bldg building sec section the of in at near and po box zip postal code tel r o c p airport international station university hospital hotel park temple shrine museum castle building tower air base".split(" "))

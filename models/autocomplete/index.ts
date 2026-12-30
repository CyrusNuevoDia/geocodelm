// SUG2 has one record per entity. Alternate spellings and word starts refer to
// those records, so a translated landmark never gets a second set of coordinates.
export const suggestKinds = ["town", "area", "country", "sight"] as const

// A town never reaches 10^8 people. Spend its unused upper half of the
// six-bit rank on finer population differences between large cities.
export function encodeSuggestRank(kind: typeof suggestKinds[number], size: number) {
  if (kind === "town" && size >= 5) return Math.min(63, 32 + Math.round((size - 5) * 12))
  return (suggestKinds.indexOf(kind) << 6) | Math.round(size * 4)
}

function suggestSize(rank: number) {
  return rank >= 32 && rank < 64 ? 5 + (rank - 32) / 12 : (rank & 63) / 4
}

// Common Traditional / Japanese Shinjitai → Simplified Han pairs so zh-Hant,
// zh-Hans and jp Kanji share one index key and match interchangeably.
const hanPairs = "亞亚億亿儀仪優优儲储兒儿兩两冊册軍军農农凱凯劃划劉刘劍剑劇剧勸劝動动勵励勞劳勢势區区協协單单衛卫卻却廠厂歷历壓压參参雙双發发變变敘叙臺台葉叶號号聽听啟启吳吴員员問问喚唤喪丧喬乔嚴严圖图團团園园圓圆國国圍围聖圣堅坚場场墊垫墜坠壇坛壘垒壞坏壩坝壯壮壽寿夠够夢梦獎奖奧奥奪夺奮奋婦妇媽妈孫孙學学寧宁實实審审寫写寬宽寵宠寶宝將将專专尋寻對对導导層层屆届屬属岡冈島岛峽峡崑昆崗岗嵐岚嶺岭嶼屿嶽岳巔巅師师帥帅帳帐帶带幣币幫帮幹干幾几庫库廁厕廂厢廈厦廚厨廝厮廟庙廢废廣广廳厅開开異异棄弃張张強强彈弹歸归當当錄录彙汇徑径從从復复徹彻徵征憶忆應应懷怀懸悬戀恋憲宪慶庆憂忧憑凭戰战戲戏戶户擴扩掃扫揚扬換换揮挥損损搖摇搶抢撐撑撲扑擁拥擇择擊击擋挡擔担據据擠挤擬拟擺摆擾扰攝摄攜携攤摊攪搅敗败敵敌數数斷断齊齐齋斋於于無无舊旧昇升時时晉晋晝昼暫暂曆历曉晓書书會会機机殺杀雜杂權权條条來来楊杨東东極极構构樞枢槍枪楓枫標标棧栈棟栋欄栏樹树棲栖樣样橋桥檢检棗枣業业樓楼榮荣盤盘樂乐樺桦橫横檔档檜桧櫻樱歡欢歐欧歲岁殘残殼壳毀毁氣气漢汉湯汤決决沒没沖冲溝沟況况淺浅漿浆澆浇濁浊測测濟济瀏浏渾浑濃浓湧涌濤涛淨净淪沦淵渊減减溫温滅灭滾滚滯滞滿满漁渔漲涨漸渐潔洁潛潜潤润潰溃澤泽濱滨濺溅濾滤瀕濒灘滩灣湾燈灯靈灵災灾燦灿爐炉點点煉炼熾炽爛烂烏乌煙烟煩烦燒烧熱热營营燭烛爭争愛爱爺爷爾尔牆墙牽牵犧牺狀状猶犹獨独狹狭獅狮獄狱獵猎獲获獸兽獻献瑪玛環环現现瓊琼產产電电畢毕畫画療疗確确碼码磚砖礎础礙碍礦矿礫砾禮礼禪禅禦御禱祷稅税種种稱称穀谷積积穎颖穩稳窮穷窯窑競竞筆笔築筑簡简簫箫簽签簾帘籃篮籌筹籠笼類类粵粤糧粮糾纠紀纪約约紅红紋纹納纳紐纽純纯紗纱紙纸級级紛纷細细紳绅紹绍終终組组結结絕绝繞绕繪绘給给絡络統统絲丝經经綜综綠绿綢绸維维綱纲網网綴缀綸纶綿绵緊紧緒绪線线緩缓締缔編编緣缘縛缚縫缝縮缩縱纵總总績绩織织繕缮繳缴繼继續续纜缆羅罗罰罚罷罢羨羡義义習习聯联聰聪聲声職职肅肃脈脉脫脱脹胀臘腊腦脑腫肿腳脚腸肠膠胶膩腻臉脸膽胆臨临與与興兴舉举艦舰艙舱艱艰艷艳藝艺節节蘇苏範范莊庄莖茎萊莱蓮莲萬万葦苇蔥葱蔭荫蕭萧薩萨藍蓝藥药蘭兰蘿萝處处虛虚虜虏虧亏蟲虫蠻蛮術术衝冲裝装補补裡里製制複复褲裤見见規规視视親亲覺觉覽览觀观觸触訂订計计訊讯討讨訓训託托記记訟讼訪访設设許许訴诉診诊証证評评詞词詢询試试詩诗話话該该詳详誌志認认誕诞語语誠诚誤误說说誰谁課课調调談谈請请諒谅論论諸诸諾诺謀谋謂谓謝谢謠谣謙谦講讲謹谨證证識识譜谱譯译議议護护譽誉讀读讓让讚赞豐丰貝贝貞贞負负財财貢贡貧贫貨货販贩貪贪貫贯責责貴贵買买貸贷費费貼贴貿贸賀贺資资賈贾賊贼賓宾賞赏賢贤賣卖賦赋質质賴赖賺赚賽赛贊赞贈赠贏赢趙赵趕赶趨趋跡迹躍跃車车軌轨軒轩軟软較较載载輔辅輕轻輛辆輝辉輩辈輪轮輯辑輸输轉转轟轰辭辞辦办辨辩辯辩邊边遼辽達达遷迁過过邁迈運运還还這这進进遠远違违連连遲迟選选遜逊遞递適适遭遭遺遗遙遥鄭郑鄰邻郵邮鄉乡醫医釋释針针釣钓銀银銅铜銘铭銳锐銷销鋒锋鋼钢錦锦錫锡錯错鍋锅鍛锻鍵键鍾钟鎮镇鏡镜鐵铁鑄铸鑒鉴長长門门閃闪閉闭閑闲間间閘闸鬧闹閣阁閥阀閱阅闊阔關关闡阐隊队陽阳陰阴陣阵階阶際际陸陆陳陈險险隨随隱隐隸隶隻只雞鸡離离難难雲云霧雾靜静鞏巩韓韩韻韵響响頁页頂顶項项順顺須须頌颂預预頑顽頓顿頗颇領领頭头頻频顆颗題题額额顏颜願愿顛颠顧顾顯显風风飄飘飛飞飢饥飯饭飲饮飽饱飾饰餅饼養养館馆馬马駐驻駕驾駛驶駝驼駿骏騎骑驅驱驕骄驚惊驛驿體体鬱郁魚鱼魯鲁鮮鲜鯨鲸鳥鸟鳳凤鳴鸣鴻鸿鵝鹅鶴鹤鷹鹰麗丽麥麦麵面黃黄黨党齒齿龍龙龜龟姫姬広广桜樱沢泽浜滨渋涩県县円圆竜龙仏佛図图鉄铁関关駅驿絵绘経经総总続续変变辺边伝传転转読读売卖発发滝泷縄绳齢龄霊灵様样両两歴历暦历労劳録录囲围営营栄荣塩盐応应仮假価价拡扩覚觉楽乐勧劝観观気气帰归偽伪戯戏拠据挙举駆驱軽轻芸艺撃击検检権权険险顕显験验厳严鉱矿済济斎斋剤剂桟栈賛赞歯齿児儿従从獣兽縦纵処处奨奖焼烧浄净譲让醸酿瀬濑斉齐摂摄専专戦战繊纤銭钱荘庄騒骚臓脏対对帯带択择単单団团弾弹遅迟鋳铸庁厅聴听逓递闘斗悩恼脳脑廃废払拂弁辩豊丰満满訳译薬药揺摇頼赖覧览猟猎緑绿涙泪隷隶練练錬炼"
const hanMap = new Map<string, string>()
for (let i = 0; i < hanPairs.length; i += 2) if (hanPairs[i] !== hanPairs[i + 1]) hanMap.set(hanPairs[i], hanPairs[i + 1])

export function foldSuggest(text: string): string {
  const lower = text.toLowerCase()
  if (/^[a-z0-9]+(?: [a-z0-9]+)*$/.test(lower)) return lower
  // Vowel marks in e.g. Hindi and Thai carry meaning. Only strip accents,
  // Arabic vowel points and Hebrew niqqud, then recompose Hangul syllables.
  let folded = lower.normalize("NFKD").replace(/[\u0300-\u036f\u0591-\u05bd\u05bf-\u05c7\u064b-\u065f\u0670ʻʼ]/g, "")
    .normalize("NFC").replace(/ß/g, "ss").replace(/ł/g, "l").replace(/ø/g, "o").replace(/đ/g, "d")
    .replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/ı/g, "i")
    .replace(/[یى]/g, "ي").replace(/ک/g, "ك").replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()
  if (/[\u4e00-\u9fff]/.test(folded)) folded = folded.replace(/[\u4e00-\u9fff]/g, (c) => hanMap.get(c) ?? c)
  return folded
}

export type ParsedSuggestQuery = {
  placeRaw: string
  placePrefix: string
  contextPrefix: string
  hasTrailingSpace: boolean
  isNumeric: boolean
  rawFolded: string
}
type Point = { lat: number; lng: number }
export type SuggestCandidate = Point & {
  name: string
  country: string
  region: string | null
  kind: (typeof suggestKinds)[number] | "postcode"
  postcode?: string
  size: number
  score: number
  highlights?: readonly (readonly [start: number, end: number])[]
  spelling?: "canonical" | "alias"
  locate?: () => string | null
}
export type SuggestIndexOptions = {
  limit?: number
  countries?: ReadonlySet<string>
  bbox?: readonly [number, number, number, number]
  kinds?: ReadonlySet<string>
  near?: Point
  radiusKm?: number
}

export function parseSuggestQuery(raw: string): ParsedSuggestQuery {
  const comma = raw.search(/[,،，、]/)
  const placeRaw = (comma < 0 ? raw : raw.slice(0, comma)).trim()
  const rawFolded = foldSuggest(raw)
  const placePrefix = comma < 0 ? rawFolded : foldSuggest(placeRaw)
  const contextPrefix = comma < 0 ? "" : foldSuggest(raw.slice(comma + 1))
  return { placeRaw, placePrefix, contextPrefix, rawFolded, hasTrailingSpace: /\s$/u.test(raw), isNumeric: /^\d[\d ]*$/.test(placePrefix) }
}

/** Half-open UTF-16 offsets into the original label, excluding query context. */
export function highlightMatch(label: string, query: string): [number, number][] {
  return highlightPrefix(label, parseSuggestQuery(query).placePrefix)
}

let graphemes: Intl.Segmenter | undefined
function prefixEnd(word: string, key: string, length: number) {
  if (length === key.length) return word.length
  if (word.length === key.length && !/[\p{M}ʻʼ]/u.test(word)) return length
  // Folding can expand one glyph (ß → ss) or remove combining marks. Never
  // slice a displayed grapheme in half, even for a partial expansion.
  graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" })
  for (const { segment, index } of graphemes.segment(word)) {
    length -= foldSuggest(segment).length
    if (length <= 0) return index + segment.length
  }
  return word.length
}

// Return the offset in the spaced key, so word boundaries and highlights
// use the same alignment even when several separators were omitted.
function compactEnd(key: string, prefix: string) {
  let end = 0
  for (let i = 0; i < prefix.length; i++) {
    if (key[end] === " ") end++
    if (key[end++] !== prefix[i]) return 0
  }
  return end
}

function highlightPrefix(label: string, prefix: string): [number, number][] {
  if (!prefix) return []
  if (/^[a-z0-9 ]+$/i.test(label) && label.toLowerCase().startsWith(prefix)) return [[0, prefix.length]]
  if (!prefix.includes(" ") && /[^\p{L}\p{M}\p{N}]/u.test(label)) {
    const key = foldSuggest(label)
    const end = compactEnd(key, prefix)
    if (end > prefix.length) prefix = key.slice(0, end)
  }
  const tokens = prefix.split(" ")
  const spans: [number, number][] = []
  let next = 0, merge = false
  for (const { 0: word, index } of label.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    const key = foldSuggest(word), token = tokens[next]
    if (!key.startsWith(token)) {
      merge = false
      continue
    }
    const end = index + prefixEnd(word, key, token.length)
    if (merge) spans[spans.length - 1][1] = end
    else spans.push([index, end])
    if (++next === tokens.length) return spans
    merge = key === token
  }
  return []
}

type KeyList = { length: number; key(i: number): string; id(i: number): number; starts?: number[] }
export type SuggestIndex = {
  bytes: number
  name(id: number): string
  homes: string[]
  home: Uint16Array
  lat: Float64Array
  lng: Float64Array
  ranks: Uint8Array
  size(id: number): number
  lists: KeyList[]
}

const signed = (v: number) => v & 1 ? -(v + 1) / 2 : v / 2

export function openSuggestIndex(bytes: ArrayBuffer): SuggestIndex {
  const view = new DataView(bytes)
  if (bytes.byteLength < 12 || view.getUint32(0) !== 0x53554732) throw Error("Expected SUG2 suggest.bin (rebuild the autocomplete index)")
  const count = view.getUint32(4, true), aliases = view.getUint32(8, true)
  const start = 12 + count * 8 + aliases * 2
  if (!count || count > 65536 || start >= bytes.byteLength) throw Error("Invalid SUG2 header")
  const data = new Uint8Array(bytes, 12)
  const packed = data.subarray(6 * count, 7 * count)
  // The structured geocoder reads ranks directly in quarter steps. Keep
  // that contract while the picker can use the finer packed population.
  const ranks = packed.slice()
  const size = (id: number) => suggestSize(packed[id])
  const decoder = new TextDecoder()
  const text = new Uint8Array(bytes, start)
  const first = text.indexOf(0), second = text.indexOf(0, first + 1)
  if (first < 0 || second < 0) throw Error("Invalid SUG2 names")
  const homes = decoder.decode(text.subarray(0, first)).split("\n")
  // Index line boundaries without allocating 65,000 separate strings at open.
  function strings(from: number, end: number, length: number) {
    const offsets = new Uint32Array(length + 1)
    let lines = 0
    if (from < end) offsets[lines++] = from
    for (let i = from; i < end; i++) if (text[i] === 10) offsets[lines++] = i + 1
    if (lines !== length) throw Error("Invalid SUG2 name count")
    offsets[length] = end + 1
    const values = new Array<string>(length)
    return (i: number) => values[i] ??= decoder.decode(text.subarray(offsets[i], offsets[i + 1] - 1))
  }
  const name = strings(first + 1, second, count)
  const key = strings(second + 1, text.length, aliases)
  const home = new Uint16Array(count), lat = new Float64Array(count), lng = new Float64Array(count)
  const origins = new Uint32Array(homes.length)
  for (let i = 0; i < count; i++) {
    if (packed[i] < 64) ranks[i] = Math.round(size(i) * 4)
    const h = home[i] = data[i] | (data[count + i] << 8)
    if (h >= homes.length) throw Error("Invalid SUG2 region")
    const high = data[7 * count + i]
    let y = data[2 * count + i] | (data[3 * count + i] << 8) | ((high & 15) << 16)
    let x = data[4 * count + i] | (data[5 * count + i] << 8) | ((high >> 4) << 16)
    const scale = ranks[i] >> 6 === 3 ? 500 : 100
    const origin = origins[h] - 1
    if (origin < 0) origins[h] = i + 1
    else {
      y = signed(y) + Math.round((lat[origin] + 90) * scale)
      x = signed(x) + Math.round((lng[origin] + 180) * scale)
    }
    lat[i] = (y - 90 * scale) / scale
    lng[i] = (x - 180 * scale) / scale
    if (Math.abs(lat[i]) > 90 || Math.abs(lng[i]) > 180) throw new RangeError("Invalid SUG2 coordinates")
  }
  const ids = new Uint16Array(aliases)
  for (let i = 0; i < aliases; i++) {
    ids[i] = view.getUint16(12 + 8 * count + 2 * i, true)
    if (ids[i] >= count) throw Error("Invalid SUG2 alias")
  }
  // The builder already sorted by folded spelling. Normalize only keys visited
  // by binary search, keeping cold open independent of Unicode folding cost.
  const folded = new Array<string>(count)
  const lists = [
    { length: count, key: (i: number) => folded[i] ??= foldSuggest(name(i)), id: (i: number) => i },
    { length: aliases, key, id: (i: number) => ids[i] },
  ]
  const retained = bytes.byteLength + 2 * text.length + 113 * count + 44 * (homes.length + aliases) + 2 * 26 * 27 * 8
  return { name, homes, ranks, size, home, lat, lng, lists, bytes: retained }
}

const regions: Record<string, string> = {
  US: "al alabama,ak alaska,az arizona,ar arkansas,ca california,co colorado,ct connecticut,de delaware,dc district of columbia,fl florida,ga georgia,hi hawaii,id idaho,il illinois,in indiana,ia iowa,ks kansas,ky kentucky,la louisiana,me maine,md maryland,ma massachusetts,mi michigan,mn minnesota,ms mississippi,mo missouri,mt montana,ne nebraska,nv nevada,nh new hampshire,nj new jersey,nm new mexico,ny new york,nc north carolina,nd north dakota,oh ohio,ok oklahoma,or oregon,pa pennsylvania,ri rhode island,sc south carolina,sd south dakota,tn tennessee,tx texas,ut utah,vt vermont,va virginia,wa washington,wv west virginia,wi wisconsin,wy wyoming",
  CA: "ab alberta,bc british columbia,mb manitoba,nb new brunswick,nl newfoundland and labrador,ns nova scotia,nt northwest territories,nu nunavut,on ontario,pe prince edward island,pei prince edward island,qc quebec,sk saskatchewan,yt yukon",
  AU: "nsw new south wales,vic victoria,qld queensland,sa south australia,wa western australia,tas tasmania,nt northern territory,act australian capital territory",
  DE: "bw baden wurttemberg,by bavaria,by bayern,be berlin,be state of berlin,bb brandenburg,hb bremen,hh hamburg,he hesse,he hessen,mv mecklenburg vorpommern,ni lower saxony,ni niedersachsen,nw north rhine westphalia,nw nordrhein westfalen,nrw north rhine westphalia,rp rheinland pfalz,rp rhineland palatinate,sl saarland,sn saxony,sn sachsen,st saxony anhalt,st sachsen anhalt,sh schleswig holstein,th thuringia,th thuringen",
  BR: "ac acre,al alagoas,ap amapa,am amazonas,ba bahia,ce ceara,df federal district,df distrito federal,es espirito santo,go goias,ma maranhao,mt mato grosso,ms mato grosso do sul,mg minas gerais,pa para,pb paraiba,pr parana,pe pernambuco,pi piaui,rj rio de janeiro,rn rio grande do norte,rs rio grande do sul,ro rondonia,rr roraima,sc santa catarina,sp sao paulo,se sergipe,to tocantins",
  GB: "eng england,sct scotland,sco scotland,wls wales,wal wales,nir northern ireland,ni northern ireland",
  MX: "agu aguascalientes,bcn baja california,bcs baja california sur,cam campeche,chp chiapas,chh chihuahua,cmx mexico city,cdmx mexico city,coa coahuila,col colima,dur durango,gua guanajuato,gro guerrero,hid hidalgo,jal jalisco,mex mexico,mic michoacan,mor morelos,nay nayarit,nle nuevo leon,oax oaxaca,pue puebla,que queretaro,roo quintana roo,slp san luis potosi,sin sinaloa,son sonora,tab tabasco,tam tamaulipas,tla tlaxcala,ver veracruz,yuc yucatan,zac zacatecas",
}
const regionCodes = new Map<string, string>()
for (const [country, list] of Object.entries(regions)) for (const entry of list.split(",")) {
  const split = entry.indexOf(" "), code = entry.slice(0, split), name = entry.slice(split + 1)
  const key = regionCodes.get(country + name) ?? code
  regionCodes.set(country + name, key)
  regionCodes.set(country + code, key)
}
const countryAliases: Record<string, string> = { uk: "GB", britain: "GB", usa: "US", uae: "AE", gbr: "GB" }
const countryNames = new Map<string, string>()
let display: Intl.DisplayNames | undefined

export function matchesRegion(country: string, name: string, input: string) {
  const region = foldSuggest(name), key = foldSuggest(input)
  if (!region || !key) return false
  const code = regionCodes.get(country + region)
  return region === key || (code !== undefined && regionCodes.get(country + key) === code)
}

function contextBonus(hit: SuggestCandidate, context: string): number {
  const code = hit.country
  if (code.toLowerCase() === context || countryAliases[context] === code) return 2
  const region = foldSuggest(hit.region ?? hit.locate?.() ?? "")
  if (matchesRegion(code, region, context)) return 2
  if (region.startsWith(context)) return 1
  let country = countryNames.get(code)
  if (country === undefined) {
    display ??= new Intl.DisplayNames(["en"], { type: "region" })
    country = foldSuggest(display.of(code) ?? "")
    countryNames.set(code, country)
  }
  return country === context ? 2 : country.startsWith(context) ? 1 : 0
}

/** A second pass after merging pack hits mustn't double the global boost. */
export function applyContextFilter<T extends SuggestCandidate>(candidates: readonly T[], contextPrefix: string): T[] {
  const context = foldSuggest(contextPrefix)
  if (!context) return [...candidates].sort((a, b) => b.score - a.score)
  // Once an exact region or country is available, "CA" no longer needs
  // expansions like Caraga. Retain all partial matches while typing "C".
  const exact: T[] = [], partial: T[] = []
  for (const hit of candidates) {
    const bonus = contextBonus(hit, context)
    if (bonus === 2) exact.push(hit)
    else if (bonus) partial.push(hit)
  }
  return (exact.length ? exact : partial).sort((a, b) => b.score - a.score)
}

function distance(a: Point, b: Point) {
  const r = Math.PI / 180
  const d = Math.sin((a.lat - b.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((a.lng - b.lng) * r / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, d)))
}

/** Input is ranked. A town and its enclosing area often share a label. */
export function dedupeSuggestions<T extends SuggestCandidate>(candidates: readonly T[], limit = 5): T[] {
  // Apply precedence after filters, including for fingerprint aliases from warm packs.
  const canonical = candidates.find(h => h.spelling === "canonical")
  if (canonical && candidates.some(h => h.spelling === "alias" && h.score >= canonical.score)) {
    candidates = candidates.map(h => h.spelling === "alias" && h.score >= canonical.score ? { ...h, score: canonical.score - 0.01 } : h)
      .sort((a, b) => b.score - a.score)
  }
  const kept: T[] = []
  const groups = new Map<string, T[]>()
  let areas = 0
  for (const hit of candidates) {
    if (kept.length >= limit) {
      if (!areas) break
      if (hit.kind !== "town") continue
    }
    const kind = hit.kind === "area" ? "town" : hit.kind
    const name = kind === "country" ? "" : foldSuggest(hit.postcode ?? hit.name).replaceAll(" ", "")
    const key = hit.country + kind + name
    const group = groups.get(key)
    if (group) {
      if (kind === "country" || kind === "postcode") continue
      const near = group.findIndex((other) => distance(other, hit) <= (kind === "town" ? 15 : 2))
      if (near >= 0) {
        if (group[near].kind === "area" && hit.kind === "town") {
          const prev = group[near]
          group[near] = hit
          kept[kept.indexOf(prev)] = hit
          areas--
        }
        continue
      }
    }
    if (kept.length >= limit) continue
    if (group) group.push(hit)
    else groups.set(key, [hit])
    if (hit.kind === "area") areas++
    kept.push(hit)
  }
  return kept.sort((a, b) => b.score - a.score)
}

function lowerBound(list: KeyList, prefix: string, lo = 0, hi = list.length) {
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (list.key(mid) < prefix) lo = mid + 1
    else hi = mid
  }
  return lo
}

// Edits to the first two letters generate many probes. Cache each Latin
// bigram's boundaries lazily so warm searches often skip empty ranges.
function correctionStart(list: KeyList, key: string) {
  const first = key.charCodeAt(0) - 97, second = key.charCodeAt(1) - 97
  if (first < 0 || first > 25 || second < 0 || second > 25) return lowerBound(list, key)
  const starts = list.starts ??= new Array<number>(26 * 27)
  const bucket = first * 27 + second
  const lo = starts[bucket] ??= lowerBound(list, key.slice(0, 2))
  const hi = starts[bucket + 1] ??= lowerBound(list, key[0] + String.fromCharCode(98 + second), lo)
  return lowerBound(list, key, lo, hi)
}

function matchesTail(prefix: string, key: string, i: number, offset: number) {
  if (key.length < prefix.length + offset) return false
  for (; i < prefix.length; i++) if (prefix[i] !== key[i + offset]) return false
  return true
}

function transposed(prefix: string, key: string, i: number) {
  return i + 1 < prefix.length && prefix[i] === key[i + 1] && prefix[i + 1] === key[i] &&
    matchesTail(prefix, key, i + 2, 0)
}

// Horizontal and diagonal neighbours on a staggered QWERTY keyboard.
const adjacent: Record<string, string> = {
  q: "wa", w: "qeas", e: "wrsd", r: "etdf", t: "ryfg", y: "tugh", u: "yihj", i: "uojk", o: "ipkl", p: "ol",
  a: "qwsz", s: "weadzx", d: "ersfxc", f: "rtdgcv", g: "tyfhvb", h: "yugjbn", j: "uihknm", k: "iojlm", l: "opk",
  z: "asx", x: "sdzc", c: "dfxv", v: "fgcb", b: "ghvn", n: "hjbm", m: "jkn",
}

function keyboardEdit(prefix: string, key: string) {
  let i = 0
  while (i < prefix.length && prefix[i] === key[i]) i++
  if (transposed(prefix, key, i)) return "swap"
  if (adjacent[prefix[i]]?.includes(key[i])) return "neighbor"
}

function keyboardScore(edit: "swap" | "neighbor", size: number, key: string, length: number) {
  // Once both corrections are large cities, the quality of the completion
  // matters more than another order of magnitude of population.
  const weight = size - (edit === "swap" ? 0.9 : 0.75) * Math.max(0, size - 5.5)
  if (edit === "swap") return weight + 2.7 - 0.1 * Math.min(4, key.length - length)
  // Give a multiword completion credit up to the next word's initial.
  // Substituting one of only four letters is particularly ambiguous.
  const space = key.indexOf(" ")
  const end = space < 0 ? key.length : Math.min(key.length, space + 2)
  return weight + (length === 4 ? 0.1 : 1.6) + Math.min(1, length / end) + (length === key.length ? 0.05 : 0)
}

// Inside the two-letter bucket, the first mismatch leaves four possible
// alignments. Check the unchanged tail without allocating suffix strings.
function editedLength(prefix: string, key: string, i = 2) {
  if (key.length < prefix.length - 1) return 0
  while (i < prefix.length && key[i] === prefix[i]) i++
  if (i === prefix.length) return 0
  if (transposed(prefix, key, i) || matchesTail(prefix, key, i + 1, 0)) return prefix.length
  if (matchesTail(prefix, key, i, 1)) return prefix.length + 1
  return matchesTail(prefix, key, i + 1, -1) ? prefix.length - 1 : 0
}

// Only on long misses. Try each alignment at the first mismatch and leave
// the second edit to the same tail check as a regular correction.
function twoEditLength(prefix: string, key: string) {
  if (key.length < prefix.length - 2) return 0
  let i = 3
  while (i < prefix.length && key[i] === prefix[i]) i++
  if (i === prefix.length || i === key.length) return 0
  const left = prefix.slice(0, i), right = prefix.slice(i + 1)
  return editedLength(left + key[i] + right, key, i + 1) ||
    editedLength(left + right, key, i) ||
    editedLength(left + key[i] + prefix.slice(i), key, i + 1) ||
    (prefix[i + 1] === key[i] && prefix[i] === key[i + 1]
      ? editedLength(left + key[i] + prefix[i] + right.slice(1), key, i + 2) : 0)
}

function phonetic(key: string) {
  return key.replace(/ph/g, "f").replace(/c(?=[eiy])|z/g, "s").replace(/[cq]/g, "k").replace(/([a-z])\1+/g, "$1")
}

const sounds = ["ph f", "ie ei", "ae a", "ue u", "oe o"].flatMap((pair) => {
  const [a, b] = pair.split(" ")
  return [[a, b], [b, a]]
})
const initials: Record<string, string> = { c: "kszq", s: "cz", z: "sc", k: "cq", q: "ck" }

function soundChanges(prefix: string, visit: (key: string) => void) {
  for (const [a, b] of sounds) {
    for (let i = prefix.indexOf(a); i >= 0; i = prefix.indexOf(a, i + 1)) visit(prefix.slice(0, i) + b + prefix.slice(i + a.length))
  }
}

function corrections(prefix: string, visit: (key: string) => void) {
  // Edits touching either of the first two letters cross bucket boundaries.
  for (let i = 0; i < 2; i++) {
    const left = prefix.slice(0, i), right = prefix.slice(i + 1)
    visit(left + right)
    if (right[0] !== prefix[i]) visit(left + right[0] + prefix[i] + right.slice(1))
    for (const c of "abcdefghijklmnopqrstuvwxyz") {
      if (c !== prefix[i]) visit(left + c + right)
      if (!i || c !== prefix[i]) visit(left + c + prefix.slice(i))
    }
  }
  soundChanges(prefix, visit)
}

// Scan canonical towns only. A spelling change that crosses the three-letter
// boundary spends one edit before the scan. Cap probes for repetitive input.
function recoverTowns(index: SuggestIndex, prefix: string, visit: (id: number, key: string, end: number) => void) {
  const main = index.lists[0]
  let probes = 0
  function recover(input: string) {
    if (++probes > 8) return
    const anchor = input.slice(0, 3)
    for (let i = lowerBound(main, anchor); i < main.length; i++) {
      const key = main.key(i)
      if (!key.startsWith(anchor)) break
      if (index.ranks[i] >= 64) continue
      const end = input === prefix ? twoEditLength(input, key) : editedLength(input, key, 3)
      if (end) visit(i, key, end)
    }
  }
  recover(prefix)
  for (const c of initials[prefix[0]] ?? "") recover(c + prefix.slice(1))
  soundChanges(prefix, recover)
}

export function querySuggestIndex(index: SuggestIndex, query: ParsedSuggestQuery, options: SuggestIndexOptions = {}): SuggestCandidate[] {
  const { placePrefix, contextPrefix, hasTrailingSpace } = query
  // Folding trims trailing punctuation. An explicit hyphen or apostrophe is
  // evidence that the user has started a compound name.
  const prefix = placePrefix && /[-'’]$/.test(query.placeRaw) ? placePrefix + " " : placePrefix
  const { limit = 5, countries, bbox, kinds, near, radiusKm } = options
  if (radiusKm !== undefined && (!Number.isFinite(radiusKm) || radiusKm <= 0)) throw new RangeError("radiusKm must be finite and positive")
  if (!prefix || limit <= 0 || !Number.isFinite(limit)) return []
  const { name, home, homes, lat, lng, ranks, lists } = index
  const hits = new Map<number, SuggestCandidate>()
  const shortPrefix = !countries && !hasTrailingSpace && /^[a-z]{2,4}$/.test(prefix)
  const localPrefix = shortPrefix && !!near && radiusKm !== undefined
  const marked = /[^\x00-\x7f]/.test(query.placeRaw) ? query.placeRaw.toLowerCase() : ""
  const separator = query.placeRaw.search(/[- '’]/)
  // For a single letter, thousands of hits can share a prefix. Once enough
  // distinct winners exist, discard lower scores before allocating records.
  let floor = -Infinity, bestExact = -Infinity, strongPrefix = false, strongTown = false, exactWholeTown = false
  function consider(id: number, key: string, consumed: number, edits: 0 | 1 | 2, alias: boolean) {
    const typo = edits > 0
    if (typo && key.length <= 3) return
    const rank = ranks[id], kind = suggestKinds[rank >>> 6]
    if (kinds && !kinds.has(kind)) return
    const y = lat[id], x = lng[id]
    // One degree of latitude alone is over 111 km, even across the date line.
    if (near && radiusKm !== undefined && Math.abs(y - near.lat) * 111 > radiusKm) return
    if (bbox) {
      const [w, s, e, n] = bbox
      if (y < s || y > n || (w <= e ? x < w || x > e : x < w && x > e)) return
    }
    const whole = consumed === key.length, word = key[consumed] === " "
    const localShort = localPrefix && !whole
    const size = index.size(id)
    // Complete names and scoped results compete with quarter-step pack scores.
    const fine = localShort || (!near && (typo || (shortPrefix && !whole)))
    const popularity = kind === "country" ? Math.min(size, 6.8) - 0.6 : kind === "area" ? size - 1.3
      : fine ? size : (rank & 63) / 4
    const short = consumed <= 4 && !near
    const match = whole ? (short ? 2.3 : 4) : 1 + 2 * consumed / key.length
    let score = popularity + match + (word ? (hasTrailingSpace ? 2 : 0.3) : 0)
    // For a short global prefix, completion fraction favours short names.
    // Give population more weight and discount broad regions and translations.
    // A short first word alone carries little information about the rest
    // of a compound name, especially before the user types a separator.
    const firstWord = separator < 0 && (word || key[consumed + 1] === " ")
    if (shortPrefix && !typo && consumed === prefix.length) {
      const primary = kind === "town" && (!alias || (/[aou]e/.test(prefix) && key.replace(/([aou])e/g, "$1") === lists[0].key(id)))
      if (primary && !whole) {
        score = near && !localShort ? popularity + 1.55 + 1.2 * consumed / key.length
          : popularity + 2.2 + 0.1 * consumed / key.length
        if (localShort) {
          if (key.includes(" ")) score -= 0.2
          if (!name(id).toLowerCase().startsWith(prefix)) score -= 0.35
        } else if (firstWord) score -= 0.2
      } else if (!whole && kind !== "sight") score -= 0.9
      else if (localShort && !whole) score -= 0.5
    }
    // A compact match competes with literal prefixes, but a joined fragment
    // of a landmark's alias shouldn't get the full-name bonus.
    if (!typo && consumed > prefix.length) score -= alias && kind === "sight" ? 3 : whole && kind === "town" ? 0.4 : 0.8
    if (alias) {
      if (whole && short) {
        if (kind === "country") score += key === "uk" ? 1.2 : key === "usa" || key === "uae" ? 0.6 : -1.9
        else if (kind === "sight") score += key.length === 3 ? (/airport/i.test(name(id)) ? 1.2 : -0.5) : 0.3
        else if (/^[a-z]{2,3}$/.test(key)) score += 1.2
      } else if (kind === "sight" && !whole) {
        score -= consumed <= 4 && !/[\p{sc=Han}\p{sc=Katakana}\p{sc=Hiragana}\p{sc=Hangul}]/u.test(key) ? 0.8 : 0.25
      }
    }
    // A university alias is useful for discovery, but the town itself wins
    // when the user types its name (Cambridge, Oxford, London).
    if (kind === "sight" && whole && /^University of /i.test(name(id)) && !key.startsWith("university ")) score -= 1.5
    if (whole && kind === "town" && (contextPrefix || (consumed === 4 && !localShort))) score += 0.75
    if (!near && !typo && !alias && marked && name(id).toLowerCase().startsWith(marked)) score += 1
    if (!near && !typo && whole && !alias && kind === "town" && consumed > 4) score += 0.35
    // Country packs also return airports as towns. Prefer the landmark
    // record once the query identifies more than the city alone.
    if (!typo && !alias && kind === "sight" && consumed * 2 >= key.length && /\bairport$/.test(key)) score += 1
    if (near) {
      const km = distance(near, { lat: y, lng: x })
      if (radiusKm !== undefined && km > radiusKm) return
      // Proximity is most useful for distinguishing complete namesakes.
      score += localShort ? 0.3 * (1 - km / radiusKm) : (whole ? 5 : 4) / (1 + km / 30)
      if (alias && kind === "sight") score -= 0.8
    }
    if (edits === 2) {
      score -= phonetic(prefix) === phonetic(key.slice(0, consumed)) ? 3 : 4
    } else if (typo) {
      // A dropped double letter still completes a word (Eifel → Eiffel Tower).
      const doubled = (word || (whole && !alias)) && consumed === prefix.length + 1 && key.slice(0, consumed).replace(/(.)\1/, "$1") === prefix
      if (doubled && !near) score = popularity + (whole ? 3.4 : 3.1)
      else {
        const edit = !near && kind === "town" && consumed === prefix.length && keyboardEdit(prefix, key)
        if (edit) {
          score = keyboardScore(edit, popularity, key, consumed)
          if (alias && !whole) score -= 1
          if (strongPrefix) {
            // A complete first word or a strong literal stem is better
            // evidence than a substitution. Swaps retain every letter.
            if (separator >= 0 || countries || (consumed > 4 && strongTown)) score -= 1.2
            else score -= edit === "swap" ? 0.1 : 0.35
          }
          if (exactWholeTown && bestExact > -Infinity) score = Math.min(score, bestExact - 0.01)
          if (separator >= 0 && name(id)[separator] === query.placeRaw[separator]) score += 0.15
          if (edit === "swap" && firstWord) score -= 0.2
        } else {
          score -= 2.4
          if (bestExact > -Infinity) score = Math.min(score, bestExact - 0.01)
        }
      }
    }
    if (score < floor || (hits.get(id)?.score ?? -Infinity) >= score) return
    const location = homes[home[id]], country = location.slice(0, 2)
    if (countries && !countries.has(country)) return
    const spelling = alias ? "alias" : kind === "sight" && whole && !typo ? "canonical" : undefined
    const hit: SuggestCandidate = { name: name(id), country, region: location.slice(2) || null, kind, lat: y, lng: x, size, score, spelling }
    if (contextPrefix && !contextBonus(hit, contextPrefix)) return
    if (!typo) {
      bestExact = Math.max(bestExact, score)
      strongPrefix ||= whole || popularity >= 5.5 || !!countries
      strongTown ||= kind === "town" && !alias && (whole || popularity >= 5.5)
      exactWholeTown ||= kind === "town" && !alias && whole
    }
    hits.set(id, hit)
    if (!contextPrefix && hits.size === Math.max(64, limit * 4)) {
      const top = dedupeSuggestions([...hits.values()].sort((a, b) => b.score - a.score), limit)
      if (top.length === limit) floor = top[limit - 1].score
    }
  }
  function scan(key: string, match: "literal" | "compact" | "typo") {
    for (const list of lists) {
      const start = match === "literal" ? lowerBound(list, key) : correctionStart(list, key)
      for (let i = start; i < list.length; i++) {
        const value = list.key(i)
        if (!value.startsWith(key)) break
        const end = match === "compact" ? compactEnd(value, prefix) : key.length
        if (end) consider(list.id(i), value, end, match === "typo" ? 1 : 0, list !== lists[0])
      }
    }
  }
  scan(prefix, "literal")
  if (prefix.length >= 4 && prefix.length <= 64 && !prefix.includes(" ")) {
    // Probe the first omitted space and one letter beyond it. All further
    // breaks can be checked in a single pass over this narrow sorted range.
    for (let split = 1; split < prefix.length; split++) {
      scan(prefix.slice(0, split) + " " + prefix[split], "compact")
    }
  }
  if (prefix.length === 4 && strongPrefix && /^[a-z]+$/.test(prefix)) {
    // With a strong short prefix, probe only the three possible swaps.
    for (let i = 0; i < 3; i++) {
      if (prefix[i] !== prefix[i + 1]) scan(prefix.slice(0, i) + prefix[i + 1] + prefix[i] + prefix.slice(i + 2), "typo")
    }
  } else if (hits.size < Math.max(5, limit) && prefix.length >= 4 && prefix.length <= 64 && /^[a-z ]+(?: [0-9]+)?$/.test(prefix)) {
    corrections(prefix, key => scan(key, "typo"))
    const bucket = prefix.slice(0, 2)
    for (let li = 0; li < lists.length; li++) {
      const list = lists[li], alias = li > 0
      for (let i = lowerBound(list, bucket); i < list.length; i++) {
        const key = list.key(i)
        if (!key.startsWith(bucket)) break
        const length = editedLength(prefix, key)
        if (length) consider(list.id(i), key, length, 1, alias)
      }
    }
    if (!hits.size && prefix.length >= 7 && prefix.length <= 40 && !/\d/.test(prefix) && (!kinds || kinds.has("town"))) {
      recoverTowns(index, prefix, (id, key, end) => consider(id, key, end, 2, false))
    }
  }
  const ranked = contextPrefix ? applyContextFilter([...hits.values()], contextPrefix) : [...hits.values()].sort((a, b) => b.score - a.score)
  const kept = dedupeSuggestions(ranked, limit)
  for (const hit of kept) hit.highlights = highlightPrefix(hit.name, placePrefix)
  return kept
}

// IANA tzdb 2026f zone.tab plus links (public domain). Keep territory-specific
// names even when the host ICU canonicalizes them to a neighbouring country.
const zones = new Map<string, string>()
for (const [area, entries] of Object.entries({
  Africa: "CIAbidjan GHAccra ETAddis_Ababa DZAlgiers ERAsmara KEAsmera MLBamako CFBangui GMBanjul GWBissau MWBlantyre CGBrazzaville BIBujumbura EGCairo MACasablanca ESCeuta GNConakry SNDakar TZDar_es_Salaam DJDjibouti CMDouala EHEl_Aaiun SLFreetown BWGaborone ZWHarare ZAJohannesburg SSJuba UGKampala SDKhartoum RWKigali CDKinshasa NGLagos GALibreville TGLome AOLuanda CDLubumbashi ZMLusaka GQMalabo MZMaputo LSMaseru SZMbabane SOMogadishu LRMonrovia KENairobi TDNdjamena NENiamey MRNouakchott BFOuagadougou BJPorto-Novo STSao_Tome CITimbuktu LYTripoli TNTunis NAWindhoek",
  America: "USAdak USAnchorage AIAnguilla AGAntigua BRAraguaina ARArgentina/Buenos_Aires ARArgentina/Catamarca ARArgentina/ComodRivadavia ARArgentina/Cordoba ARArgentina/Jujuy ARArgentina/La_Rioja ARArgentina/Mendoza ARArgentina/Rio_Gallegos ARArgentina/Salta ARArgentina/San_Juan ARArgentina/San_Luis ARArgentina/Tucuman ARArgentina/Ushuaia AWAruba PYAsuncion CAAtikokan USAtka BRBahia MXBahia_Banderas BBBarbados BRBelem BZBelize CABlanc-Sablon BRBoa_Vista COBogota USBoise ARBuenos_Aires CACambridge_Bay BRCampo_Grande MXCancun VECaracas ARCatamarca GFCayenne KYCayman USChicago MXChihuahua MXCiudad_Juarez PACoral_Harbour ARCordoba CRCosta_Rica CLCoyhaique CACreston BRCuiaba CWCuracao GLDanmarkshavn CADawson CADawson_Creek USDenver USDetroit DMDominica CAEdmonton BREirunepe SVEl_Salvador MXEnsenada CAFort_Nelson USFort_Wayne BRFortaleza CAGlace_Bay GLGodthab CAGoose_Bay TCGrand_Turk GDGrenada GPGuadeloupe GTGuatemala ECGuayaquil GYGuyana CAHalifax CUHavana MXHermosillo USIndiana/Indianapolis USIndiana/Knox USIndiana/Marengo USIndiana/Petersburg USIndiana/Tell_City USIndiana/Vevay USIndiana/Vincennes USIndiana/Winamac USIndianapolis CAInuvik CAIqaluit JMJamaica ARJujuy USJuneau USKentucky/Louisville USKentucky/Monticello USKnox_IN BQKralendijk BOLa_Paz PELima USLos_Angeles USLouisville SXLower_Princes BRMaceio NIManagua BRManaus MFMarigot MQMartinique MXMatamoros MXMazatlan ARMendoza USMenominee MXMerida USMetlakatla MXMexico_City PMMiquelon CAMoncton MXMonterrey UYMontevideo CAMontreal MSMontserrat BSNassau USNew_York CANipigon USNome BRNoronha USNorth_Dakota/Beulah USNorth_Dakota/Center USNorth_Dakota/New_Salem GLNuuk MXOjinaga PAPanama CAPangnirtung SRParamaribo USPhoenix HTPort-au-Prince TTPort_of_Spain BRPorto_Acre BRPorto_Velho PRPuerto_Rico CLPunta_Arenas CARainy_River CARankin_Inlet BRRecife CARegina CAResolute BRRio_Branco ARRosario MXSanta_Isabel BRSantarem CLSantiago DOSanto_Domingo BRSao_Paulo GLScoresbysund USShiprock USSitka BLSt_Barthelemy CASt_Johns KNSt_Kitts LCSt_Lucia VISt_Thomas VCSt_Vincent CASwift_Current HNTegucigalpa GLThule CAThunder_Bay MXTijuana CAToronto VGTortola CAVancouver PRVirgin CAWhitehorse CAWinnipeg USYakutat CAYellowknife",
  Antarctica: "AQCasey AQDavis AQDumontDUrville AUMacquarie AQMawson AQMcMurdo AQPalmer AQRothera NZSouth_Pole AQSyowa AQTroll AQVostok",
  Arctic: "SJLongyearbyen",
  Asia: "YEAden KZAlmaty JOAmman RUAnadyr KZAqtau KZAqtobe TMAshgabat TMAshkhabad KZAtyrau IQBaghdad BHBahrain AZBaku THBangkok RUBarnaul LBBeirut KGBishkek BNBrunei INCalcutta RUChita MNChoibalsan CNChongqing CNChungking LKColombo BDDacca SYDamascus BDDhaka TLDili AEDubai TJDushanbe CYFamagusta PSGaza CNHarbin PSHebron VNHo_Chi_Minh HKHong_Kong MNHovd RUIrkutsk TRIstanbul IDJakarta IDJayapura ILJerusalem AFKabul RUKamchatka PKKarachi CNKashgar NPKathmandu NPKatmandu RUKhandyga INKolkata RUKrasnoyarsk MYKuala_Lumpur MYKuching KWKuwait MOMacao MOMacau RUMagadan IDMakassar PHManila OMMuscat CYNicosia RUNovokuznetsk RUNovosibirsk RUOmsk KZOral KHPhnom_Penh IDPontianak KPPyongyang QAQatar KZQostanay KZQyzylorda MMRangoon SARiyadh VNSaigon RUSakhalin UZSamarkand KRSeoul CNShanghai SGSingapore RUSrednekolymsk TWTaipei UZTashkent GETbilisi IRTehran ILTel_Aviv BTThimbu BTThimphu JPTokyo RUTomsk IDUjung_Pandang MNUlaanbaatar MNUlan_Bator CNUrumqi RUUst-Nera LAVientiane RUVladivostok RUYakutsk MMYangon RUYekaterinburg AMYerevan",
  Atlantic: "PTAzores BMBermuda ESCanary CVCape_Verde FOFaeroe FOFaroe DEJan_Mayen PTMadeira ISReykjavik GSSouth_Georgia SHSt_Helena FKStanley",
  Australia: "AUACT AUAdelaide AUBrisbane AUBroken_Hill AUCanberra AUCurrie AUDarwin AUEucla AUHobart AULHI AULindeman AULord_Howe AUMelbourne AUNSW AUNorth AUPerth AUQueensland AUSouth AUSydney AUTasmania AUVictoria AUWest AUYancowinna",
  Brazil: "BRAcre BRDeNoronha BREast BRWest",
  Canada: "CAAtlantic CACentral CAEastern CAMountain CANewfoundland CAPacific CASaskatchewan CAYukon",
  Chile: "CLContinental CLEasterIsland",
  Europe: "NLAmsterdam ADAndorra RUAstrakhan GRAthens GBBelfast RSBelgrade DEBerlin SKBratislava BEBrussels ROBucharest HUBudapest DEBusingen MDChisinau DKCopenhagen IEDublin GIGibraltar GGGuernsey FIHelsinki IMIsle_of_Man TRIstanbul JEJersey RUKaliningrad UAKiev RUKirov UAKyiv PTLisbon SILjubljana GBLondon LULuxembourg ESMadrid MTMalta AXMariehamn BYMinsk MCMonaco RUMoscow CYNicosia NOOslo FRParis MEPodgorica CZPrague LVRiga ITRome RUSamara SMSan_Marino BASarajevo RUSaratov UASimferopol MKSkopje BGSofia SEStockholm EETallinn ALTirane MDTiraspol RUUlyanovsk UAUzhgorod LIVaduz VAVatican ATVienna LTVilnius RUVolgograd PLWarsaw HRZagreb UAZaporozhye CHZurich",
  Indian: "MGAntananarivo IOChagos CXChristmas CCCocos KMComoro TFKerguelen SCMahe MVMaldives MUMauritius YTMayotte REReunion",
  Mexico: "MXBajaNorte MXBajaSur MXGeneral",
  Pacific: "WSApia NZAuckland PGBougainville NZChatham FMChuuk CLEaster VUEfate KIEnderbury TKFakaofo FJFiji TVFunafuti ECGalapagos PFGambier SBGuadalcanal GUGuam USHonolulu USJohnston KIKanton KIKiritimati FMKosrae MHKwajalein MHMajuro PFMarquesas UMMidway NRNauru NUNiue NFNorfolk NCNoumea ASPago_Pago PWPalau PNPitcairn FMPohnpei SBPonape PGPort_Moresby CKRarotonga MPSaipan ASSamoa PFTahiti KITarawa TOTongatapu PGTruk UMWake WFWallis PGYap",
  US: "USAlaska USAleutian USArizona USCentral USEast-Indiana USEastern USHawaii USIndiana-Starke USMichigan USMountain USPacific ASSamoa",
})) for (const entry of entries.split(" ")) zones.set(area + "/" + entry.slice(2), entry.slice(0, 2))

export function guessCountryFromEnvironment(hints?: { timeZone?: string; locale?: string }): string | null {
  const zone = hints?.timeZone ?? (hints ? undefined : Intl.DateTimeFormat().resolvedOptions().timeZone)
  const country = zone && zones.get(zone)
  if (country) return country
  const locale = hints?.locale ?? (hints ? undefined : globalThis.navigator?.language)
  if (!locale) return null
  try {
    const region = new Intl.Locale(locale).region
    return region && /^[A-Z]{2}$/.test(region) ? region : null
  } catch {
    return null
  }
}

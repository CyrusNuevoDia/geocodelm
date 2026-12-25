// node extras/regions/east/build/build.ts <name> [townships] [localities] [other-names] [grid=<degrees>]   ->   extras/regions/east/dist/<name>.bin
//
//   townships     China's 12,000 towns and townships
//   localities    Australian places that aren't in the postcode file
//   other-names   further names in Chinese characters
//   grid          how finely Australian suburbs are placed. 0.1 is up to 8 km off, 0.02 up to 1.6 km
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { brotliCompressSync, constants } from "node:zlib"
import { AREA_STEP, COUNTRIES, ENDING, PARTS, STATES, soundOf, stem } from "../src/data.ts"
import { foldLatin } from "../src/words.ts"

const [name, ...flags] = process.argv.slice(2)
if (!name) throw new Error("usage: build.ts <name> [townships] [localities] [other-names] [grid=0.02]")
const [withTownships, withLocalities, withOthers] = ["townships", "localities", "other-names"].map((f) => flags.includes(f))
const grid = +(flags.find((f) => f.startsWith("grid="))?.slice(5) ?? 0.1)

type Row = { id: string; name: string; also: string[]; lat: number; lng: number; code: string; country: string; a1: string; a2: string; a3: string; people: number }
const rows: Row[] = readFileSync("data/regions/east/rows.tsv", "utf8").split("\n").filter(Boolean).map((line) => {
  const f = line.split("\t")
  return { id: f[0], name: f[1], also: f[3].split(","), lat: +f[4], lng: +f[5], code: f[7], country: f[8], a1: f[10], a2: f[11], a3: f[12], people: +f[14] }
})
const of = (country: string, ...codes: string[]) => rows.filter((r) => r.country === country && codes.includes(r.code))
const HAN = /^\p{Script=Han}+$/u

// Traditional to simplified. The old character sets say which is which: GB2312 has only the simplified form, Big5 only the traditional.
const charsOf = (encoding: string, low: number, high: number, trails: number[]) => {
  const decoder = new TextDecoder(encoding)
  const set = new Set<string>()
  for (let lead = low; lead <= high; lead++) for (const trail of trails) set.add(decoder.decode(new Uint8Array([lead, trail])))
  return set
}
const upTo = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const simplified = charsOf("gbk", 0xb0, 0xf7, upTo(0xa1, 0xfe))
const traditional = charsOf("big5", 0xa4, 0xf9, [...upTo(0x40, 0x7e), ...upTo(0xa1, 0xfe)])
const votes = new Map<string, Map<string, number>>()
function vote(a: string, b: string, weight = 1) {
  if ([...a].length !== [...b].length) return
  const other = [...b]
  const pairs = [...a].flatMap((c, i) => (c !== other[i] ? [[c, other[i]]] : []))
  if (pairs.some(([t, s]) => simplified.has(t) || !traditional.has(t) || !simplified.has(s))) return
  for (const [t, s] of pairs) {
    const seen = votes.get(t) ?? votes.set(t, new Map()).get(t)!
    seen.set(s, (seen.get(s) ?? 0) + weight)
  }
}
for (const { also } of rows) {
  const han = also.filter((n) => HAN.test(n))
  for (const a of han) for (const b of han) if (a !== b) vote(a, b)
}
const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"]
const codes = { region: letters.flatMap((a) => letters.map((b) => a + b)), language: letters.flatMap((a) => letters.flatMap((b) => ["", ...letters].map((c) => (a + b + c).toLowerCase()))), currency: letters.flatMap((a) => letters.flatMap((b) => letters.map((c) => a + b + c))) }
for (const [type, list] of Object.entries(codes)) {
  const [hant, hans] = ["zh-Hant", "zh-Hans"].map((l) => new Intl.DisplayNames(l, { type: type as "region", fallback: "none" }))
  for (const code of list) { const [t, s] = [hant.of(code), hans.of(code)]; if (t && s) vote(t.replace(/[^\p{Script=Han}]/gu, ""), s.replace(/[^\p{Script=Han}]/gu, "")) }
}
const fold = new Map([...votes].map(([t, seen]) => [t, [...seen].sort((a, b) => b[1] - a[1])[0][0]]))
// By hand: words of addresses, and common characters that no pair above gives.
const BY_HAND = "臺台號号樓楼縣县區区鄉乡鎮镇衛卫廈厦門门龍龙灣湾陽阳濱滨東东廣广慶庆寧宁漢汉蘇苏錫锡無无與与專专業业叢丛嚴严豐丰臨临為为麗丽舉举義义烏乌樂乐喬乔習习書书買买亂乱爭争雲云亞亚產产親亲億亿從从侖仑倉仓儀仪價价眾众優优會会傘伞偉伟傳传倫伦側侧僑侨債债傾倾兒儿黨党蘭兰關关興兴養养獸兽內内岡冈冊册寫写軍军農农馮冯沖冲決决況况凍冻淨净涼凉減减鳳凤憑凭凱凯擊击劉刘則则剛刚創创別别劍剑劑剂勸劝辦办務务動动勵励勁劲勞劳勢势勳勋華华協协單单賣卖盧卢卻却廠厂廳厅歷历厲厉壓压縣县雙双發发變变疊叠葉叶嘆叹聽听啟启吳吴員员響响團团園园圍围國国圖图圓圆聖圣場场壞坏塊块堅坚壇坛壩坝塢坞墳坟墜坠壟垄壘垒墊垫塔塔牆墙壯壮聲声殼壳處处備备復复夠够頭头夾夹奪夺奮奋獎奖奧奥妝妆婦妇媽妈嬌娇孫孙學学寶宝實实寵宠審审憲宪宮宫寬宽賓宾對对尋寻導导將将爾尔塵尘嘗尝堯尧屆届層层屬属嶼屿歲岁豈岂崗岗島岛嶺岭嶽岳峽峡崢峥嶠峤巒峦鞏巩幣币帥帅師师帳帐帶带幫帮幹干莊庄廬庐庫库應应廟庙龐庞廢废開开異异棄弃張张彌弥彎弯彈弹強强歸归當当錄录徹彻徑径德德憶忆懷怀態态總总戀恋懇恳惡恶悅悦懸悬驚惊懼惧慘惨慣惯憤愤願愿戲戏戰战戶户撲扑執执擴扩掃扫揚扬擾扰撫抚拋抛搶抢護护報报擔担擬拟攏拢揀拣擁拥攔拦擰拧撥拨擇择掛挂摯挚擋挡擠挤揮挥撈捞損损換换據据擄掳攝摄擺摆搖摇攤摊攪搅攜携斂敛數数齋斋斬斩斷断舊旧時时曠旷曇昙晝昼顯显晉晋曬晒曉晓暈晕暉晖暫暂術术機机殺杀雜杂權权條条來来楊杨極极構构樞枢棗枣槍枪楓枫櫃柜檸柠標标棧栈棟栋欄栏樹树棲栖樣样橋桥檔档樺桦槳桨檢检櫻樱歡欢歐欧殲歼殘残毀毁畢毕氈毡氣气氫氢匯汇湯汤溝沟沒没瀝沥淪沦滄沧滬沪濘泞淚泪瀧泷瀘泸澤泽涇泾潔洁灑洒窪洼淺浅漿浆澆浇濁浊測测濟济瀏浏渾浑濃浓濤涛澇涝漣涟渦涡渙涣滌涤潤润澗涧漲涨澀涩淵渊漁渔滲渗溫温遊游濰潍瀟潇瀾澜灘滩瀨濑瀕濒燈灯靈灵災灾燦灿爐炉煉炼煙烟煩烦燒烧燴烩熱热煥焕愛爱爺爷牽牵犧牺狀状猶犹獨独狹狭獅狮獄狱獵猎豬猪貓猫獻献瑪玛環环現现璽玺瓊琼電电畫画暢畅療疗瘋疯皺皱盞盏鹽盐監监蓋盖盤盘睜睁瞞瞒矚瞩矯矫礦矿碼码磚砖碩硕確确礙碍禮礼禍祸禪禅離离種种積积稱称穩稳窮穷竊窃窯窑豎竖競竞篤笃筆笔籠笼築筑篩筛籌筹簽签簡简籃篮籬篱類类糧粮糾纠紅红級级紀纪約约紋纹納纳紐纽純纯綱纲縱纵紗纱紙纸紛纷線线練练組组細细織织終终紹绍經经結结繞绕繪绘給给絡络絕绝統统絲丝綏绥繼继績绩緒绪續续維维綿绵綠绿緣缘編编緬缅緯纬縉缙縫缝縮缩繁繁繩绳羅罗罰罚罷罢羨羡翹翘聯联聰聪肅肃腸肠膚肤腫肿脹胀脅胁膽胆勝胜膠胶脈脉臟脏腦脑腳脚臉脸膩腻騰腾艦舰艙舱藝艺節节蕪芜蘆芦葦苇蒼苍蘋苹莖茎薦荐莢荚蕩荡榮荣蔭荫藥药蓮莲獲获瑩莹營营蕭萧薩萨蔣蒋藍蓝薊蓟薔蔷蘊蕴虜虏慮虑蟲虫雖虽蝦虾螞蚂蠶蚕蠻蛮補补襯衬襲袭裝装見见觀观規规視视覽览覺觉觸触計计認认討讨讓让訓训議议記记講讲許许論论設设訪访證证評评識识訴诉詞词試试詩诗誠诚話话詹詹語语誤误說说請请諸诸諾诺課课調调談谈謀谋謝谢謠谣譚谭譜谱貝贝負负財财責责賢贤敗败貨货質质販贩貪贪貧贫購购貫贯賀贺貴贵貸贷費费資资賈贾賞赏賜赐賴赖贈赠贊赞贏赢趙赵趕赶躍跃踐践車车軌轨軒轩轉转輪轮軟软軸轴輕轻載载輔辅輛辆輝辉輸输轄辖遼辽達达遷迁過过運运還还這这進进遠远違违連连遲迟適适選选遜逊遞递邏逻遺遗鄧邓鄭郑鄰邻鄆郓鄲郸醫医釀酿釋释裡里裏里釘钉針针鈞钧鈴铃鉛铅銅铜鋁铝銀银鋪铺銷销鎖锁鍋锅鋒锋銳锐鋼钢錦锦錢钱錄录鍾钟鐘钟鎂镁鎮镇鏡镜鐵铁鑫鑫鑄铸長长閃闪閉闭問问閑闲間间聞闻閩闽閣阁閱阅閻阎闊阔隊队陰阴陣阵階阶際际陸陆陳陈陝陕隴陇險险隨随隱隐難难雞鸡霧雾靜静韋韦韓韩頁页頂顶項项順顺須须頓顿預预領领頻频題题顏颜額额風风飛飞飯饭飲饮飽饱館馆餘余馬马馳驰駐驻駕驾駱骆騎骑騮骝驛驿驢驴髮发鬥斗鬧闹魚鱼魯鲁鮮鲜鯉鲤鯨鲸鳥鸟鳴鸣鴨鸭鴻鸿鵝鹅鶴鹤鷹鹰麥麦黃黄點点齊齐齡龄龜龟潁颍鄖郧灤滦溧溧澠渑灄滠瀋沈衚胡衕同梁梁祿禄"
const odd = [...BY_HAND].flatMap((c, i, all) => (i % 2 === 0 && c !== all[i + 1] && (simplified.has(c) || !simplified.has(all[i + 1])) ? [c + all[i + 1]] : []))
if (odd.length) console.log(`by hand, but not a traditional and a simplified character: `)
for (let i = 0, all = [...BY_HAND]; i < all.length; i += 2) if (!fold.has(all[i]) && all[i] !== all[i + 1]) fold.set(all[i], all[i + 1])
const folded = (text: string) => [...text].map((c) => fold.get(c) ?? c).join("")
console.log(`${fold.size} traditional characters, ${votes.size} of them from pairs of names`)

// How each character sounds. GeoNames writes "lai feng xian" beside 来凤县.
const sounds = new Map<string, Map<string, number>>()
const hear = (c: string, sound: string, n: number) => { const seen = sounds.get(c) ?? sounds.set(c, new Map()).get(c)!; seen.set(sound, (seen.get(sound) ?? 0) + n) }
for (const { country, also } of rows) {
  if (country !== "CN") continue
  const han = also.filter((n) => HAN.test(n))
  for (const spaced of also.filter((n) => /^[a-z]+( [a-z]+)+$/.test(n))) {
    const parts = spaced.split(" ")
    for (const h of han) if (h.length === parts.length) [...h].forEach((c, i) => hear(c, parts[i], 1))
  }
}
const pinyin = new Map([...sounds].map(([c, seen]) => [c, [...seen].sort((a, b) => b[1] - a[1])[0][0]]))

const kilometres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111.2
type Made = { local: string; latin: string; level: number; lat: number; lng: number; people: number; also: string[]; below: Made[] }
const regions = new Map(readFileSync("data/geonames/admin1CodesASCII.txt", "utf8").split("\n").map((l) => l.split("\t")).map(([code, name]) => [code, name]))

const TYPES: Record<string, string> = { Shi: "市", City: "市", Qu: "区", District: "区", Xian: "县", County: "县", Qi: "旗", Banner: "旗", Zizhixian: "自治县", Meng: "盟", Diqu: "地区", Prefecture: "地区", Zizhizhou: "自治州", Zhen: "镇", Xiang: "乡", Township: "乡", Jiedao: "街道", Sheng: "省" }
const LATIN_ENDING = /[ -](?:Shi|City|Qu|District|Xian|County|Qi|Banner|Zizhixian|Meng|Diqu|Prefecture|Zizhizhou|Zhen|Xiang|Township|Town|Jiedao|Sheng|Province|Autonomous|Municipality|Subdistrict|\w+zu|Ku|Ken|Fu|To|Gun|Ch[oō]|Machi|Mura|Son)$/i
function latinStem(name: string) {
  let short = name.replace(/^City of /, "")
  while (LATIN_ENDING.test(short)) short = short.replace(LATIN_ENDING, "")
  return short
}
const plain = (text: string) => foldLatin(text).replaceAll(" ", "")

function chinese(row: Row, level: number): Made | undefined {
  const names = [...new Set(row.also.filter((n) => HAN.test(n) && n.length > 1).map(folded))]
  const type = TYPES[row.name.match(/[ -](\w+)$/)?.[1] ?? ""]
  const full = names.filter((n) => stem(n) !== n || (n.length === 2 && ENDING.test(n))).sort((a, b) => a.length - b.length)
  const local = (type && full.find((n) => n.endsWith(type) && (type !== "县" || !n.endsWith("自治县")))) || (type ? undefined : full[0]) || (names.length && type ? stem(names.sort((a, b) => a.length - b.length)[0]) + type : full[0] ?? names[0])
  if (!local) return
  const own = latinStem(row.name)
  const others = names.filter((n) => stem(n) !== stem(local))
  if (level === 1) for (const short of ["内蒙古", "西藏"]) if (local.startsWith(short)) others.push(short)
  return { local, latin: plain(own) === plain(soundOf(stem(local), pinyin)) ? "" : own, level, lat: row.lat, lng: row.lng, people: row.people, also: level < 3 || withOthers ? [...new Set(others)] : [], below: [] }
}
/** An area's middle can be desert or mountains, so it stands where its main town is. */
function seat(area: Made, town?: Row) {
  if (!town || kilometres(area, town) > 120) return
  area.lat = town.lat; area.lng = town.lng; area.people ||= town.people
}

const country = (code: string, local: string, lat: number, lng: number, also: string[]): Made => ({ local, latin: code, level: 0, lat, lng, people: 0, also, below: [] })
const china = country("CN", "中国", 36, 104, ["中华人民共和国"])
{
  const first = new Map<string, Made>()
  for (const r of of("CN", "ADM1")) { const made = chinese(r, 1); if (!made) continue; made.latin = regions.get(`CN.${r.a1}`)!; first.set(r.a1, made); china.below.push(made); seat(made, of("CN", "PPLA", "PPLC").find((p) => p.a1 === r.a1)) }
  const second = new Map<string, Made>()
  const seats2 = Map.groupBy(of("CN", "PPLA2", "PPLA"), (r) => r.a2)
  for (const r of of("CN", "ADM2")) { const made = chinese(r, 2); if (!made) continue; seat(made, seats2.get(r.a2)?.sort((a, b) => b.people - a.people)[0]); second.set(r.a2, made); first.get(r.a1)?.below.push(made) }
  const seats3 = new Map(of("CN", "PPLA3", "PPLA2").map((r) => [r.a3, r]))
  let lost = 0
  for (const r of of("CN", "ADM3")) { const made = chinese(r, 3); if (!made) { lost++; continue } if (r.a3) seat(made, seats3.get(r.a3)); (second.get(r.a2) ?? first.get(r.a1))?.below.push(made) }
  let towns = 0
  if (withTownships) for (const r of of("CN", "PPLA4")) { const made = chinese(r, 4); const above = second.get(r.a2) ?? first.get(r.a1); if (made && above && ENDING.test(made.local) && !above.below.some((b) => b.local === made.local)) { made.also = []; above.below.push(made); towns++ } }
  console.log(`China: ${first.size} provinces, ${second.size} prefectures, ${of("CN", "ADM3").length - lost} counties (${lost} without characters), ${towns} townships`)
}

const japan = country("JP", "日本", 36, 138, ["日本国"])
{
  const KINDS: [RegExp, RegExp][] = [[/[ -]Shi$/i, /市$/], [/[ -]Ku$/i, /区$/], [/[ -]Gun$/i, /郡$/], [/[ -](?:Ch[oō]|Machi)$/i, /町$/], [/[ -](?:Mura|Son)$/i, /村$/], [/./, /[市区郡町村]$/]]
  const japanese = (r: Row, level: number): Made | undefined => {
    const names = r.also.filter((n) => /^[\p{Script=Han}ヶケノツァ-ヺ々ぁ-ゖ]+$/u.test(n))
    const local = names.filter((n) => KINDS.find(([latin]) => latin.test(r.name))![1].test(n)).sort((a, b) => a.length - b.length)[0]
    return local ? { local, latin: latinStem(r.name), level, lat: r.lat, lng: r.lng, people: r.people, also: [], below: [] } : undefined
  }
  const first = new Map<string, Made>(), second = new Map<string, Made>()
  for (const r of of("JP", "ADM1")) {
    const local = r.also.filter((n) => /^\p{Script=Han}+[都道府県]$/u.test(n)).sort((a, b) => a.length - b.length)[0]
    const made: Made = { local, latin: regions.get(`JP.${r.a1}`)!, level: 1, lat: r.lat, lng: r.lng, people: r.people, also: [], below: [] }
    if (!local) console.log(`no characters for ${r.name}`)
    seat(made, of("JP", "PPLA", "PPLC").find((p) => p.a1 === r.a1)); first.set(r.a1, made); japan.below.push(made)
  }
  const seats = new Map(of("JP", "PPLA2", "PPLA").sort((a, b) => a.people - b.people).map((r) => [r.a2, r]))
  let lost = 0
  for (const r of of("JP", "ADM2")) { const made = japanese(r, 2); if (!made) { lost++; continue } seat(made, seats.get(r.a2)); second.set(r.a2, made); first.get(r.a1)?.below.push(made) }
  for (const r of of("JP", "ADM3")) { const made = japanese(r, 3); if (!made) { lost++; continue } (second.get(r.a2) ?? first.get(r.a1))?.below.push(made) }
  console.log(`Japan: ${first.size} prefectures, ${second.size} cities and counties, ${lost} without characters`)
}

const taiwan = country("TW", "台灣", 23.7, 121, ["臺灣"])
{
  const written = (r: Row) => r.also.filter((n) => HAN.test(n) && /[縣市區鄉鎮县区乡镇]$/.test(n)).sort((a, b) => [...b].filter((c) => fold.has(c)).length - [...a].filter((c) => fold.has(c)).length)
  const make = (r: Row, level: number): Made | undefined => {
    const type = { District: /[區区]$/, Township: /[鄉鎮乡镇]$/, City: /市$/ }[r.name.split(" ").at(-1)!] ?? /./
    const local = written(r).filter((n) => type.test(n))[0] ?? written(r)[0]
    return local ? { local, latin: latinStem(r.name), level, lat: r.lat, lng: r.lng, people: r.people, also: [], below: [] } : undefined
  }
  const first = new Map<string, Made>()
  for (const r of of("TW", "ADM2")) { const made = make(r, 1); if (made) { first.set(r.a2, made); taiwan.below.push(made) } }
  for (const r of of("TW", "ADM3")) { const made = make(r, 3); if (made) first.get(r.a2)?.below.push(made) }
  console.log(`Taiwan: ${first.size} and ${taiwan.below.flatMap((b) => b.below).length}`)
}
const hongKong = country("HK", "香港", 22.3, 114.17, ["香港特別行政區"]), macau = country("MO", "澳門", 22.19, 113.54, ["澳門特別行政區"])
for (const [root, least] of [[hongKong, 1000], [macau, 0]] as const) {
  const seen = new Set<string>()
  for (const r of of(root.latin, "PPL", "PPLA", "PPLA2", "PPLX").sort((a, b) => b.people - a.people)) {
    const names = r.also.filter((n) => HAN.test(n) && n.length > 1).sort((a, b) => [...b].filter((c) => fold.has(c)).length - [...a].filter((c) => fold.has(c)).length)
    if (!names.length || (r.people < least && r.code === "PPL") || seen.has(folded(names[0]))) continue
    seen.add(folded(names[0]))
    root.below.push({ local: names[0], latin: r.name, level: 3, lat: r.lat, lng: r.lng, people: r.people, also: [...new Set(names.slice(1).filter((n) => folded(n) !== folded(names[0])))], below: [] })
  }
  console.log(`${root.latin}: ${root.below.length}`)
}

const out = { names: [] as string[], latin: [] as string[], also: [] as string[], levels: [] as number[], lat: [] as number[], lng: [] as number[] }
function put(area: Made, above?: { lat: number; lng: number }) {
  const lat = Math.round((area.lat - (above?.lat ?? 0)) / AREA_STEP), lng = Math.round((area.lng - (above?.lng ?? 0)) / AREA_STEP)
  out.names.push(area.local); out.latin.push(area.latin); out.also.push(area.also.join(","))
  out.levels.push(area.level | (area.level < 4 && area.people ? Math.min(31, Math.round(Math.log2(area.people))) << 3 : 0))
  out.lat.push(lat); out.lng.push(lng)
  const at = { lat: (above?.lat ?? 0) + lat * AREA_STEP, lng: (above?.lng ?? 0) + lng * AREA_STEP }
  for (const below of area.below.sort((a, b) => a.level - b.level || (folded(a.local) < folded(b.local) ? -1 : 1))) put(below, at)
}
for (const root of [china, japan, taiwan, hongKong, macau]) put(root)
if (COUNTRIES.join() !== "CN,JP,TW,HK,MO") throw new Error("the order of the countries changed")

// Australia
const GEONAMES_STATE: Record<string, string> = { "02": "NSW", "07": "VIC", "04": "QLD", "05": "SA", "08": "WA", "06": "TAS", "03": "NT", "01": "ACT" }
type Spot = { name: string; lat: number; lng: number; clash: boolean }
const suburbs = STATES.map(() => new Map<string, Spot>()), councils = STATES.map(() => new Map<string, Spot>())
const abroad = new Set<string>()
for (const line of readFileSync("data/geonames/cities500.txt", "utf8").split("\n")) {
  const f = line.split("\t")
  if ((f[8] === "US" && f[10] === "WA") || f[8] === "ZA" || (f[8] === "CA" && f[10] === "13")) abroad.add(`${f[8]} ${foldLatin(f[1])}`)
}
const ELSEWHERE: Record<string, string> = { WA: "US", SA: "ZA", NT: "CA" }
const add = (into: Map<string, Spot>[], state: string, name: string, lat: number, lng: number) => {
  const words = foldLatin(name)
  const list = into[STATES.findIndex((s) => s.code === state)]
  if (list && words.length > 1 && !list.has(words)) list.set(words, { name: words, lat, lng, clash: abroad.has(`${ELSEWHERE[state]} ${words}`) })
}
for (const line of readFileSync("data/geonames-postcodes/allCountries.txt", "utf8").split("\n")) {
  if (!line.startsWith("AU\t")) continue
  const f = line.split("\t")
  // Post office boxes have codes of their own, and those stand where the post office is.
  if (!/^(?:1|8|9|02)\d\d/.test(f[1]) && f[9]) add(suburbs, f[4], f[2], +f[9], +f[10])
}
const posted = suburbs.reduce((n, s) => n + s.size, 0)
if (withLocalities) for (const r of of("AU", "PPL", "PPLL", "PPLX", "PPLA2", "STLMT", "PPLF", "PPLS").sort((a, b) => b.people - a.people)) for (const n of [r.name, ...(withOthers ? r.also.filter((n) => /^[\x20-\x7e]+$/.test(n) && n.length > 3) : [])]) add(suburbs, GEONAMES_STATE[r.a1], n, r.lat, r.lng)
for (const r of of("AU", "ADM2")) add(councils, GEONAMES_STATE[r.a1], r.name.replace(/^(?:City|Shire|Town|District|Municipality|Rural City|Regional Council) of /, "").replace(/ (?:Council|Shire|City|Region|Regional|Regional Council|Shire Council|City Council|Aboriginal Shire)$/, ""), r.lat, r.lng)
console.log(`Australia: ${posted} suburbs in the postcode file, ${suburbs.reduce((n, s) => n + s.size, 0) - posted} more, ${councils.reduce((n, s) => n + s.size, 0)} councils`)

function list(states: Map<string, Spot>[], degrees: number) {
  const all: Spot[] = []
  const text = states.map((state) => {
    let last = ""
    return [...state.values()].sort((a, b) => (a.name < b.name ? -1 : 1)).map((spot) => {
      let same = 0
      while (same < last.length && last[same] === spot.name[same]) same++
      last = spot.name
      all.push(spot)
      return String.fromCharCode(48 + same) + spot.name.slice(same) + (spot.clash ? "!" : "")
    }).join(",")
  }).join("\n")
  const steps = (value: number) => Math.round(value / degrees) * Math.round(degrees / 0.02)
  return { text, spots: [...all.map((s) => steps(s.lat)), ...all.map((s) => steps(s.lng - 130))] }
}
const [sub, council] = [list(suburbs, grid), list(councils, 0.1)]

const numbers = (values: number[]) => Buffer.from([...values.map((v) => (v >> 8) & 255), ...values.map((v) => v & 255)])
const used = new Set(out.names.join("") + out.also.join(""))
// A character that no stored name has can still be in the text, but then it doesn't matter how it's read. Endings and address words always matter.
const ALWAYS = new Set("省县区乡镇号楼东门广华大道")
const latinOf = [...used].map((c) => folded(c))
const kept = [...fold].filter(([t, s]) => latinOf.includes(s) || used.has(t) || ALWAYS.has(s))
const heard = [...pinyin].filter(([c]) => used.has(c)).sort((a, b) => (a[1] < b[1] ? -1 : 1))
const parts: Record<(typeof PARTS)[number], Buffer> = {
  fold: Buffer.from(kept.flat().join("")),
  pinyin: Buffer.from(`${heard.map(([c]) => c).join("")}\n${heard.map(([, s]) => s).join(" ")}`),
  names: Buffer.from(out.names.join("\n")), latin: Buffer.from(out.latin.join("\n")), also: Buffer.from(out.also.join("\n")),
  levels: Buffer.from(out.levels), places: numbers([...out.lat, ...out.lng]),
  suburbs: Buffer.from(sub.text), suburbPlaces: numbers(sub.spots), councils: Buffer.from(council.text), councilPlaces: numbers(council.spots),
}
const file = Buffer.concat(PARTS.flatMap((p) => [Buffer.from(new Uint32Array([parts[p].length]).buffer), parts[p]]))
const packed = (b: Buffer) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }).length
const dist = new URL("../dist/", import.meta.url)
mkdirSync(dist, { recursive: true })
writeFileSync(new URL(`${name}.bin`, dist), file)
console.log(`${out.names.length} areas. ${name}.bin: ${file.length} bytes, ${packed(file)} after brotli. By part: ${PARTS.map((p) => `${p} ${packed(parts[p])}`).join(", ")}`)

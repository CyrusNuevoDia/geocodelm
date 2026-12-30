"""Which characters are the same one, written the Taiwanese, Japanese or Chinese way. Writes datasets/packs/asia/characters.txt: pairs, variant then simplified.

GeoNames often gives a place in two of these (廣島, 広島, 广岛). Names of the same length that differ in a few places vote.
GB2312 holds simplified characters only, so it says which way round a pair goes."""
import io, re, zipfile
from collections import Counter, defaultdict
from multiprocessing import Pool
HAN = re.compile(r"^[\u3400-\u9fff々]+$")
def simplified(c):
    try: b = c.encode("gb2312")
    except UnicodeEncodeError: return False
    return len(b) == 2
def votes(way):
    pairs = Counter()
    z = zipfile.ZipFile("datasets/geonames-all/allCountries.zip")
    for i, line in enumerate(z.open("allCountries.txt")):
        if i % 8 != way: continue
        c = line.decode("utf8").split("\t")
        han = {n for n in c[3].split(",") if len(n) > 1 and HAN.match(n)}
        if len(han) < 2: continue
        for a in han:
            for b in han:
                if a == b or len(a) != len(b): continue
                off = [(x, y) for x, y in zip(a, b) if x != y]
                if len(off) > max(1, len(a) - 1) or any(simplified(x) or not simplified(y) for x, y in off): continue
                for p in off: pairs[p] += 1 / len(off) * (2 if len(off) < len(a) else 1)
    return pairs
if __name__ == "__main__":
    total = Counter()
    with Pool(8) as pool:
        for part in pool.imap_unordered(votes, range(8)): total += part
    by = defaultdict(list)
    for (a, b), n in total.items(): by[a].append((n, b))
    # Characters of the Japanese and Taiwanese standards that the names never pair up. Order: variant, simplified.
    hand = "後后裏里麵面" + open("models/countries/rules/asia/build/by-hand.txt", encoding="utf8").read().strip() + "県县沢泽滝泷広广浜滨桜樱塩盐辺边斉齐斎斋関关駅驿円圆駒驹鉄铁黒黑満满亀龟竜龙龍龙条条弁辨栄荣徳德恵惠桟栈検检横横歩步浅浅渋涩渓溪湾湾瀬濑焼烧畑田畠田砕碎稲稻穂穗竈灶糸丝経经継继続续総总縄绳繋系聡聪脇胁蔵藏薬药覇霸観观訳译証证誉誉読读諌谏豊丰賛赞転转軽轻辻十逓递遅迟鉱矿銭钱録录鎌镰関关闘斗陥陷険险隠隐雑杂霊灵頼赖顕显飯饭駄驮騒骚験验髄髓鶏鸡麹曲麺面黙默歯齿齢龄仏佛仮假伝传価价倹俭児儿両两剣剑剤剂労劳勧劝単单厳严収收叙叙囲围図图団团圧压売卖変变奨奖姫姬嬢娘学学実实宝宝対对専专尽尽届届属属岳岳峠卡巣巢帯带庁厅広广廃废弐二弾弹当当従从悪恶応应懐怀戦战戻戾払拂抜拔択择拝拜拠据拡扩挙举挿插掲揭揺摇摂摄撃击斎斋旧旧昼昼暁晓曽曾査查栃枥柵栅楽乐様样槇槙欧欧歓欢歳岁残残殻壳毎每気气沖冲況况涙泪涼凉淵渊済济渇渴温温湿湿漢汉潟潟瀧泷為为焔焰犠牺独独狭狭獣兽瑶瑶瓶瓶畳叠発发県县眞真砺砺礼礼祢祢禅禅秘秘称称穏稳竪竖粋粹絵绘緑绿緒绪縁缘縦纵聴听舎舍荘庄華华萬万葛葛蒋蒋蔭荫薗园薮薮虚虚虫虫蛍萤蛮蛮衛卫装装覚觉触触謡谣豫预貫贯賀贺贈赠躍跃軍军輿舆込入逸逸遙遥郷乡鄉乡酔醉醸酿釈释鋭锐錦锦鍋锅鎖锁鏡镜門门間间閣阁関关陽阳隆隆隣邻隷隶鞆柄頃顷須须頬颊顔颜類类飛飞養养館馆駿骏髙高鯖鲭鯛鲷鳥鸟鳴鸣鴨鸭鵜鹈鶴鹤鷲鹫鷹鹰鹿鹿麓麓黄黄﨑崎埼埼嶋岛嶌岛島岛峯峰冨富栁柳邉边邊边圀国國国澤泽濱滨櫻樱齋斋齊齐瀨濑增增藪薮礪砺檜桧桧桧舘馆苅刈鈴铃針针鋸锯錫锡鍛锻鐘钟長长鰐鳄鯵鲹鮎鲇鱒鳟鵠鹄鶯莺鷺鹭鷗鸥鴎鸥賤贱"
    # Some lists have a character too many somewhere, so step on by one where a pair makes no sense.
    i = 0
    while i < len(hand) - 1:
        a, b = hand[i], hand[i + 1]
        if a == b or (simplified(b) and not simplified(a)):
            if a != b: by[a].append((1000, b))
            i += 2
        else: i += 1
    kept = {}
    for a, options in by.items():
        sums = Counter()
        for n, b in options: sums[b] += n
        (b, n), rest = sums.most_common(1)[0], sum(sums.values())
        if n >= 2 and n > 0.5 * rest: kept[a] = (b, n)
    kept = {a: v for a, v in kept.items()}
    open("datasets/packs/asia/characters.txt", "w", encoding="utf8").write("".join(a + b for a, (b, _) in sorted(kept.items())))
    print(len(total), "pairs seen,", len(kept), "kept")
    order = sorted(kept.items(), key=lambda x: x[1][1])
    print("weakest", " ".join(f"{a}{b}{n:.0f}" for a, (b, n) in order[:150]))
    print("strongest", " ".join(f"{a}{b}{n:.0f}" for a, (b, n) in order[-60:]))

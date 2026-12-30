// The rules of models/countries/engine/defaults.ts for countries that no regional file covers, and what ten large ones need besides.
import { existsSync, readFileSync } from "node:fs"
import { defaults as plain } from "../../engine/defaults.ts"
import { fold } from "../../engine/fold.ts"
import type { Rewrite, Rules, Source } from "../../engine/rules.ts"

const SOURCE = "datasets/packs/engine/source"
const list = (text = "") => text.split("|").map(fold).filter(Boolean)

/** Words that say what a place is, in the country's own scripts and as people shorten them. */
const GENERIC: Record<string, string> = {
  IN: "distt|teh|vill|जिला|ज़िला|जनपद|तहसील|जिल्हा|जेला|জেলা|மாவட்டம்|జిల్లా|ಜಿಲ್ಲೆ|ജില്ല|જિલ્લો|જિલ્લા|ਜ਼ਿਲ੍ਹਾ|ଜିଲ୍ଲା",
  PK: "distt|teh|vill|صوبہ|ڈویژن|گاؤں",
  BD: "sadar|জেলা|জিলা|উপজেলা|বিভাগ|থানা|সদর|শহর|গ্রাম|ইউনিয়ন|পৌরসভা",
}
const SHORT: Record<string, string> = {
  ID: "South Jakarta=Jaksel;North Jakarta=Jakut;West Jakarta=Jakbar;East Jakarta=Jaktim;Central Jakarta=Jakpus;South Tangerang=Tangsel;Surabaya=Sby;Bandung=Bdg;Semarang=Smg;Makassar=Mks",
  VN: "Buon Ma Thuot=BMT",
  BD: "Dhaka=Dacca;Barisal=Barishal;Comilla=Cumilla;Bogra=Bogura;Jessore=Jashore",
  PK: "Peshawar=Psh;Faisalabad=Fsd|Lyallpur;Multan=Mux",
}
/** Large towns that GeoNames has no name for in their own script. */
const LOCAL: Record<string, string> = {
  PK: "Bahawalpur=بہاولپور;Arifwala=عارف والا;Dera Ismail Khan=ڈیرہ اسماعیل خان;Battagram=بٹگرام;Okara=اوکاڑہ;Kasur=قصور;Tando Allahyar=ٹنڈو الہ یار;Chak Jhumra=چک جھمرہ;Larkana=لاڑکانہ;Nawabshah=نواب شاہ;Burewala=بورے والا;Hafizabad=حافظ آباد;Kamoke=کامونکی;Abbottabad=ایبٹ آباد;Saddiqabad=صادق آباد;Shahkot=شاہ کوٹ;Bahawalnagar=بہاولنگر;Kunri=کنری;Sahiwal=ساہیوال;Digri=ڈگری;Shikarpur=شکارپور;Hub=حب;Khairpur Mir’s=خیرپور|خیرپور میرس;Tando Adam=ٹنڈو آدم;Arif Wala=عارف والا;Jampur=جام پور;Kohat=کوہاٹ;Layyah=لیہ;Shujaabad=شجاع آباد;Eminabad=ایمن آباد;Harunabad=ہارون آباد;Jalalpur Jattan=جلالپور جٹاں;Lodhran=لودھراں;Moro=مورو;Khanpur=خان پور;Attock City=اٹک;Mian Channun=میاں چنوں;Bhakkar=بھکر;Narowal=نارووال;Mandi Bahauddin=منڈی بہاؤالدین;Mianwali=میانوالی;Daska=ڈسکہ;Shakargarh=شکر گڑھ;Pakpattan=پاکپتن;Toba Tek Singh=ٹوبہ ٹیک سنگھ;Haveli Lakha=حویلی لکھا;Shahdad Kot=شہداد کوٹ;Charsadda=چارسدہ;Ghotki=گھوٹکی;Taunsa=تونسہ;Phool Nagar=پھول نگر;Tando Muhammad Khan=ٹنڈو محمد خان;Jauharabad=جوہر آباد;Vihari=وہاڑی;Chichawatni=چیچہ وطنی;Kuchlagh=کچلاک;Dera Murad Jamali=ڈیرہ مراد جمالی;Kot Addu=کوٹ ادو;Sangla Hill=سانگلہ ہل;Khushab=خوشاب;Pano Aqil=پنو عاقل;Shabqadar=شبقدر;Chakwal=چکوال",
  BD: "Mohammadpur=মোহাম্মদপুর;Hathazari=হাটহাজারী;Shibganj=শিবগঞ্জ;Natore=নাটোর;Kafrul=কাফরুল;Bhatara=ভাটারা;Narsingdi=নরসিংদী;Brahmanbaria=ব্রাহ্মণবাড়িয়া;Sripur=শ্রীপুর;Cox’s Bazar=কক্সবাজার;Kaliakair=কালিয়াকৈর;Jessore=যশোর;Nagarpur=নাগরপুর;Narayanganj=নারায়ণগঞ্জ;Chandpur=চাঁদপুর;Ashuganj City=আশুগঞ্জ;Karnaphuli=কর্ণফুলী;Motijheel=মতিঝিল;Nawabganj=নবাবগঞ্জ|চাঁপাইনবাবগঞ্জ;Par Naogaon=নওগাঁ;Pabna=পাবনা;Paltan=পল্টন;Tangail=টাঙ্গাইল;Puthia=পুঠিয়া;Kushtia=কুষ্টিয়া;Maijdi=মাইজদী;Sonargaon=সোনারগাঁও;Satkhira=সাতক্ষীরা;Tungipara=টুঙ্গিপাড়া;Faridpur=ফরিদপুর;Gulshan=গুলশান;Sherpur=শেরপুর;Rangamati=রাঙ্গামাটি;Shahzadpur=শাহজাদপুর;Thakurgaon=ঠাকুরগাঁও;Azimpur=আজিমপুর;Kishorganj=কিশোরগঞ্জ;Madaripur=মাদারীপুর;Laksham=লাকসাম;Sarishabari=সরিষাবাড়ী;Sunamganj=সুনামগঞ্জ;Joypur Hat=জয়পুরহাট;Manikganj=মানিকগঞ্জ;Lalmonirhat=লালমনিরহাট;Patuakhali=পটুয়াখালী;Raipur=রায়পুর",
  EG: "Al Khusus=الخصوص;Kom Ombo=كوم أمبو;6th of October City=السادس من أكتوبر|مدينة 6 أكتوبر|٦ أكتوبر;Al Hawamidiyah=الحوامدية;Sinnuris=سنورس;Al Badrashayn=البدرشين;Abu an Numrus=أبو النمرس;Al-Kharijah=الخارجة;Hawsh ‘Isa=حوش عيسى;Al Khankah=الخانكة;Mashtul as Suq=مشتول السوق;Basyun=بسيون;Tamiyah=طامية;Madinat as Sadat=مدينة السادات|السادات;Ihnasya al Madinah=إهناسيا المدينة|إهناسيا;Abu al Matamir=أبو المطامير;Daraw=دراو",
  IN: "Kallakurichi=கள்ளக்குறிச்சி;Kalyan=कल्याण;Virar=विरार;Nowrangapur=ନବରଙ୍ଗପୁର;Moradabad=मुरादाबाद;Sangli=सांगली;Bokaro=बोकारो;Kolhapur=कोल्हापूर|कोल्हापुर;Loni=लोनी;Bilimora=બીલીમોરા;Saharanpur=सहारनपुर;Bhatpara=ভাটপাড়া;Malegaon=मालेगाव|मालेगांव;Modinagar=मोदीनगर;Gaya=गया;Ambattur=அம்பத்தூர்;Maheshtala=মহেশতলা;Patiala=ਪਟਿਆਲਾ|पटियाला;Davangere=ದಾವಣಗೆರೆ;Rajpur Sonarpur=রাজপুর সোনারপুর;Jhansi=झांसी|झाँसी;Panihati=পানিহাটি;Bilaspur=बिलासपुर;Bhilwara=भीलवाड़ा;Avadi=ஆவடி;Kamarhati=কামারহাটি;Shahjanpur=शाहजहांपुर|शाहजहाँपुर;Junagadh=જૂનાગઢ;Firozabad=फ़िरोज़ाबाद;Kulti=কুলটি;Karnal=करनाल;Barasat=বারাসাত;Mulugu=ములుగు;Bihar Sharif=बिहार शरीफ;Bali=বালি;Rampur=रामपुर;Panipat=पानीपत;Sonipat=सोनीपत;Jalna=जालना;Satna=सतना;Kushinagar=कुशीनगर;Ratlam=रतलाम;Ranipet=ராணிப்பேட்டை;Etawah=इटावा;Ambarnath=अंबरनाथ;Naihati=নৈহাটি",
  TH: "Phra Nakhon Si Ayutthaya=พระนครศรีอยุธยา|อยุธยา;Nakhon Ratchasima=นครราชสีมา|โคราช",
}
const pairs = (text = "") => new Map(text.split(";").filter(Boolean).map((p) => p.split("=")).map(([name, forms]) => [fold(name), forms.split("|")] as const))

type Point = { lat: number; lng: number }
type Town = Point & { people: number }
const km = (a: Point, b: Point) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111.2
const rows = (file: string) => (existsSync(`${SOURCE}/${file}`) ? readFileSync(`${SOURCE}/${file}`, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")) : [])
/** The town in the name of a subdistrict or a regency: "Bangalore North", "Kabupaten Malang". */
const townIn = (name: string) => fold(name.replace(/\(.*/, "").replace(/^(?:Kabupaten|Kota|Province of) /, "")).replace(/ (?:north|south|east|west|central|rural|urban|city|h o|s o|b o|taluk|tehsil|corporation)\b/g, "").replaceAll(" ", "")

function openTowns(country: string) {
  const named = new Map<string, Town[]>()
  for (const r of rows(`${country}.tsv`)) {
    if (r[6] !== "P") continue
    const town = { lat: +r[4], lng: +r[5], people: +r[14] || 0 }
    for (const n of new Set([r[1], r[2], ...r[3].split(",")].map(townIn))) named.get(n)?.push(town) ?? named.set(n, [town])
  }
  return {
    /** The largest town of this name around, if it's a real one. */
    seat: (name: string, at: Point, least = 20_000, within = 80) => (townIn(name) ? named.get(townIn(name)) : undefined)?.filter((t) => t.people >= least && km(t, at) < within).sort((a, b) => b.people - a.people)[0],
    nearest: (name: string, at: Point, within: number) => named.get(townIn(name))?.filter((t) => km(t, at) < within).sort((a, b) => km(a, at) - km(b, at))[0],
  }
}

/**
 * Points for the postcode file's guesses. Where it doesn't know a post office (accuracy 1 to 3, or one point for many names), it gives the middle of the district,
 * which is over 25 km off for four in ten in India and half in Indonesia. The town its subdistrict is named after is nearer.
 */
function openPosts(country: string, towns: ReturnType<typeof openTowns>) {
  const post = rows(`${country}.post.tsv`)
  const sharing = new Map<string, Set<string>>()
  for (const r of post) { const at = `${r[9]},${r[10]}`; sharing.get(at)?.add(r[2]) ?? sharing.set(at, new Set([r[2]])) }
  const codes = new Map<string, Point[]>()
  const places = new Map<string, Point & { known: boolean }>()
  for (const r of post) {
    const at = { lat: +r[9], lng: +r[10] }
    const guessed = (r[11] && +r[11] < 4) || sharing.get(`${r[9]},${r[10]}`)!.size > 4
    const anchor = guessed ? towns.seat(r[7] || r[5], at) : undefined
    const same = anchor && towns.nearest(r[2], anchor, 25)
    const point = same ?? anchor ?? at
    const code = fold(r[1]).replaceAll(" ", "")
    codes.get(code)?.push(point) ?? codes.set(code, [point])
    if (anchor) places.set(`${r[9]},${r[10]}`.concat("|", fold(r[2])), { lat: point.lat, lng: point.lng, known: !!same })
  }
  const middle = (of: number[]) => of.sort((a, b) => a - b)[of.length >> 1]
  return {
    code: (code: string) => { const points = codes.get(fold(code).replaceAll(" ", "")); return points && { lat: middle(points.map((p) => p.lat)), lng: middle(points.map((p) => p.lng)) } },
    place: (p: Source) => places.get(`${p.lat},${p.lng}`.concat("|", fold(p.name))),
  }
}

const BOTH: Record<string, Rewrite[]> = {
  // "Zamboanga City" is one name in the Philippines: without its second word it is a province.
  PH: [["\\b([a-z]+) city\\b", "$1city"]],
  // The reader looks up 14 signs at most in scripts without spaces. Only these two provinces have longer names, and people shorten them so.
  TH: [["พระนครศรีอยุธยา", "อยุธยา"], ["ประจวบคีรีขันธ์", "ประจวบ"]],
}

export function defaults(country: string): Rules {
  const rules = plain(country)
  const [short, local] = [pairs(SHORT[country]), pairs(LOCAL[country])]
  let towns: ReturnType<typeof openTowns> | undefined
  let posts: ReturnType<typeof openPosts> | undefined
  const known = () => (towns ??= openTowns(country))
  const change = (place: Source): boolean | void => {
    if (["IN", "ID", "BD", "PH"].includes(country)) {
      if (place.kind === "postcode") Object.assign(place, (posts ??= openPosts(country, known())).code(place.code))
      if (place.code === "POST") {
        const at = (posts ??= openPosts(country, known())).place(place)
        if (at?.known) return false
        if (at) [place.lat, place.lng] = [at.lat, at.lng]
      }
    }
    const large = place.kind === "area" ? place.level === 1 : place.kind === "town" && place.population >= 50_000
    if (large) for (const n of new Set([place.name, ...place.names, ...place.others].map(fold))) place.names.push(...(short.get(n) ?? []))
    if (large) place.names.push(...(local.get(fold(place.name)) ?? []))
    // A city and the regency around it have one name, and people mean the town.
    if (country === "ID" && place.kind === "area" && place.level === 2) {
      const seat = known().seat(place.name, place, 50_000, 60)
      if (seat) [place.lat, place.lng] = [seat.lat, seat.lng]
    }
    if (country === "PH" && place.kind !== "postcode") {
      const names = [place.name, ...place.names, ...place.others]
      const isCity = (place.kind === "town" && place.population >= 100_000) || ((place.kind === "town" || place.level === 3) && names.some((n) => /^(?:City of|Ciudad|Lungsod|Dakbayan|Syudad) | City$/.test(n)))
      const bare = place.name.replace(/^City of | City$/g, "")
      if (isCity) place.names.push(`${bare} City`, bare)
      // "City" in the other names of a province is a mistake there.
      else if (place.kind === "area" && place.level < 3) place.others = place.others.filter((n) => !/ City$/.test(n))
    }
    return rules.change?.(place)
  }
  return { ...rules, generic: [...new Set([...(rules.generic ?? []), ...list(GENERIC[country])])], both: [...(rules.both ?? []), ...(BOTH[country] ?? [])], change }
}

// Rules for the countries that no regional file covers, by the languages people write addresses in there.
import { fold } from "./fold.ts"
import type { Rewrite, Rules, Source } from "./rules.ts"

type Language = { countries: string; generic?: string; before?: string; after?: string; noise?: string; both?: Rewrite[] }

const LANGUAGES: Language[] = [
  {
    countries: "*",
    generic: "city|city of|town|town of|village|village of|district|district of|province|province of|state|state of|region|county|municipality|municipality of|governorate|prefecture|division|subdivision|department|territory|capital territory|island",
    after: "street|st|road|rd|avenue|ave|lane|ln|drive|dr|highway|hwy|boulevard|blvd|crescent|expressway",
    noise: "no|floor|flat|building|bldg|block|unit|suite|apartment|apt|near|opposite|opp|behind|next to|house|plot|post office|airport|international airport|hotel|hospital|university|station",
  },
  { countries: "IN PK BD NP LK BT", generic: "dist|zila|zilla|jila|tehsil|taluk|taluka|taluq|mandal|tahsil|upazila|thana|nagar palika|pradesh|gram panchayat|nct|nct of", after: "marg|salai|sarani|path", noise: "po|ps|vpo|h no|s o|c o|sector|phase" },
  { countries: "ID TL", generic: "kota|kabupaten|kab|kecamatan|kec|kelurahan|kel|desa|provinsi|prov|kotamadya|propinsi", before: "jalan|jl|jln|gang|gg", noise: "rt|rw|blok|komplek|perumahan" },
  { countries: "MY BN SG", generic: "daerah|negeri|mukim|bandaraya|wilayah persekutuan", before: "jalan|jl|jln|lorong|lebuh|persiaran", noise: "taman" },
  { countries: "VN", generic: "thanh pho|tp|tinh|quan|huyen|thi xa|thi tran|phuong|xa", before: "duong|ngo|hem", noise: "so nha" },
  { countries: "PH", generic: "lungsod ng|lalawigan ng|bayan ng|barangay|brgy|bgy" },
  { countries: "TH LA", generic: "changwat|amphoe|amphur|tambon|tambol|khet|khwaeng|mueang|muang|khoueng", before: "thanon|soi", noise: "moo|mu", both: [["จังหวัด|อําเภอ|ตําบล|กิ่งอําเภอ|เทศบาลนคร|เทศบาลเมือง|เทศบาลตําบล|แขวง(?=.{3})|ແຂວງ|ເມືອງ", " "]] },
  { countries: "MM KH", generic: "khaet|srok|khan|krong|sangkat|khum|township", noise: "phum" },
  {
    countries: "DZ BH TD KM DJ EG IQ JO KW LB LY MR MA OM PS QA SA SO SD SY TN AE YE EH IL",
    generic: "محافظة|مدينة|قرية|منطقة|ولاية|إمارة|قضاء|ناحية|مديرية|بلدية|عمالة|إقليم|جهة|muhafazat|madinat|mintaqat|wilayat|emirate|emirate of|markaz|baladiyat", before: "شارع|طريق|نهج|زنقة|sharia|shari|tariq", noise: "ص ب|حي|بناية|po box",
  },
  { countries: "IR AF PK", generic: "استان|شهرستان|شهر|بخش|روستای|ولایت|ولسوالی|ضلع|تحصیل|ostan|ostan e|shahrestan|shahrestan e|shahr e|bakhsh|velayat|wilayat|woluswali", before: "خیابان|کوچه|بلوار|میدان|khiaban|khiyaban|kucheh", noise: "پلاک|واحد" },
  { countries: "IL PS", generic: "עיר|מחוז|נפת|מועצה אזורית|מועצה מקומית|קיבוץ|מושב|kibbutz|moshav", before: "רחוב|רח|שדרות|שד|דרך|rehov|sderot" },
  {
    countries: "DZ MA TN MR SN ML BF NE TD CM GA CG CD CF CI GN TG BJ DJ KM MG BI RW SC MU RE YT HT LB VU NC PF WF",
    generic: "ville|ville de|commune|commune de|commune urbaine de|commune rurale de|region|region de|region du|province|province de|province du|departement|departement de|wilaya|wilaya de|prefecture|prefecture de|gouvernorat|gouvernorat de|cercle|cercle de|arrondissement|district de|sous prefecture", before: "rue|avenue|av|boulevard|bd|route|route de|quartier|place|allee", noise: "bp|villa|immeuble|lot|cite",
  },
  { countries: "AO MZ CV GW ST TL GQ", generic: "cidade|cidade de|cidade da|provincia|provincia de|provincia do|distrito|distrito de|municipio|municipio de|ilha|ilha de|ciudad|ciudad de|distrito urbano", before: "rua|avenida|av|travessa|largo|bairro|calle", noise: "caixa postal|cp" },
  { countries: "KE TZ UG RW BI CD", generic: "mkoa|mkoa wa|wilaya|wilaya ya|jiji|jiji la|kata ya|mji|mji wa|kaunti|kaunti ya", noise: "p o box|sanduku" },
  { countries: "ZA NA BW LS SZ ZW", generic: "stad|dorp|provinsie|metropolitan municipality|local municipality", after: "straat|weg|laan|rylaan" },
  { countries: "NG GH SL LR GM", generic: "lga|local government area|fct|metropolitan", after: "close|crescent|way" },
  { countries: "ET ER", generic: "kifle ketema|woreda|kebele|zone|killil", noise: "sub city" },
  {
    countries: "KZ KG TJ UZ TM MN GE AM AZ",
    generic: "область|обл|облысы|район|р н|ауданы|город|г|қаласы|село|с|аул|ауылы|пос|поселок|аймаг|сум|хот|oblast|oblasty|oblysy|audany|rayon|raion|qalasy|aimag|aymag|sum|soum|viloyati|tumani|shahri|welayaty|etraby|raioni|marz|rayonu|seheri|sehri", before: "ул|улица|просп|проспект|пр|пр т|микрорайон|мкр|көшесі|kucha|kochasi", noise: "дом|д|кв",
  },
]

/** Short forms people write, by a name the region or city has: "Uttar Pradesh": UP. */
const SHORT: Record<string, string> = {
  IN: "Uttar Pradesh=UP|U.P.;Madhya Pradesh=MP|M.P.;Andhra Pradesh=AP|A.P.;Tamil Nadu=TN;West Bengal=WB|W.B.;Himachal Pradesh=HP|H.P.;Arunachal Pradesh=AR;Jammu and Kashmir=JK|J&K|J and K;Maharashtra=MH;Karnataka=KA;Kerala=KL;Telangana=TS|TG;Gujarat=GJ;Rajasthan=RJ;Punjab=PB;Haryana=HR;Bihar=BR;Jharkhand=JH;Odisha=OR|OD|Orissa;Chhattisgarh=CG;Uttarakhand=UK|Uttaranchal;Assam=AS;Goa=GA;Delhi=DL|New Delhi NCT|NCR;Puducherry=PY|Pondicherry;Bengaluru=Blr;Mumbai=Bombay;Hyderabad=Hyd;Thiruvananthapuram=Trivandrum|TVM",
  ID: "Jakarta=DKI Jakarta|DKI|Jkt;Special Region of Yogyakarta=DIY|DI Yogyakarta|Jogja;Yogyakarta=Jogja|Yogya;West Java=Jawa Barat|Jabar;Central Java=Jawa Tengah|Jateng;East Java=Jawa Timur|Jatim;North Sumatra=Sumatera Utara|Sumut;West Sumatra=Sumatera Barat|Sumbar;South Sumatra=Sumatera Selatan|Sumsel;South Sulawesi=Sulawesi Selatan|Sulsel;North Sulawesi=Sulawesi Utara|Sulut;Central Sulawesi=Sulawesi Tengah|Sulteng;Southeast Sulawesi=Sulawesi Tenggara|Sultra;East Kalimantan=Kalimantan Timur|Kaltim;West Kalimantan=Kalimantan Barat|Kalbar;South Kalimantan=Kalimantan Selatan|Kalsel;Central Kalimantan=Kalimantan Tengah|Kalteng;North Kalimantan=Kalimantan Utara|Kaltara;West Nusa Tenggara=Nusa Tenggara Barat|NTB;East Nusa Tenggara=Nusa Tenggara Timur|NTT",
  MY: "Kuala Lumpur=KL|K.L.;Johor Bahru=JB|J.B.;Kota Kinabalu=KK;Petaling Jaya=PJ;Negeri Sembilan=N9|N. Sembilan;Penang=Pulau Pinang;Malacca=Melaka",
  VN: "Ho Chi Minh City=HCMC|TPHCM|TP HCM|HCM|Saigon|Sài Gòn|SG;Hanoi=HN;Da Nang=ĐN;Bà Rịa-Vũng Tàu Province=BRVT",
  PH: "Metro Manila=NCR|National Capital Region|MM;Quezon City=QC;Cagayan de Oro=CDO;General Santos=GenSan",
  TH: "Bangkok=BKK|Krung Thep|กทม|กรุงเทพ|กรุงเทพฯ|กรุงเทพมหานคร",
  PK: "Khyber Pakhtunkhwa=KPK|KP|NWFP;Islamabad=ICT|Isb;Karachi=Khi;Lahore=Lhr;Rawalpindi=Pindi",
  ZA: "Gauteng=GP;KwaZulu-Natal=KZN;Western Cape=WC;Eastern Cape=EC;Northern Cape=NC;Free State=FS;Mpumalanga=MP;Limpopo=LP;North West=NW;Johannesburg=Joburg|Jozi|JHB|Jo'burg;Cape Town=CPT;Pretoria=Tshwane|PTA;Durban=eThekwini|DBN;Gqeberha=Port Elizabeth|PE;Port Elizabeth=Gqeberha|PE",
  NG: "Abuja=FCT|FCT Abuja;Port Harcourt=PH|PHC", AE: "Abu Dhabi=AD;Dubai=DXB;Ras al-Khaimah=RAK|Ras Al Khaimah;Umm al-Quwain=UAQ|Umm Al Quwain", KE: "Nairobi=NBO|Nrb", EG: "Cairo=El Cairo|Masr", SA: "Jeddah=Jiddah|Jedda;Mecca=Makkah;Medina=Madinah",
  IL: "Tel Aviv=TLV|Tel-Aviv-Yafo|ת\"א;Jerusalem=ירושלם|י-ם", KZ: "Almaty=Alma-Ata|Алма-Ата;Astana=Nur-Sultan|Нур-Султан", UZ: "Tashkent=Toshkent", BD: "Chittagong=Chattogram|Ctg", MM: "Yangon=Rangoon;Mandalay=Mdy", KH: "Phnom Penh=PP",
}
const COUNTRIES: Record<string, string> = { AE: "UAE|Emirates|الامارات", SA: "KSA|Saudi", ZA: "RSA|SA", VN: "Viet Nam|VN", IN: "Bharat|Hindustan", CD: "DRC|DR Congo|RDC|Congo Kinshasa", CG: "Congo Brazzaville|Republic of the Congo", CI: "Cote d'Ivoire|Ivory Coast", CZ: "Czechia", IR: "Iran", SY: "Syria", LA: "Laos", TZ: "Tanzania", KP: "North Korea", MM: "Burma", SZ: "Swaziland", TL: "East Timor", CV: "Cape Verde", LK: "Ceylon", PH: "Pilipinas|Philippines", BN: "Brunei" }

const words = (list: (string | undefined)[]) => [...new Set(list.flatMap((l) => (l ? l.split("|") : [])).map(fold))].filter(Boolean)

export function defaults(country: string): Rules {
  const spoken = LANGUAGES.filter((l) => l.countries === "*" || l.countries.split(" ").includes(country))
  const short = new Map((SHORT[country] ?? "").split(";").filter(Boolean).map((pair) => pair.split("=")).map(([name, forms]) => [fold(name), forms.split("|")] as const))
  return {
    generic: words(spoken.map((l) => l.generic)),
    noise: words(spoken.map((l) => l.noise)),
    streets: { before: words(spoken.map((l) => l.before)), after: words(spoken.map((l) => l.after)) },
    both: [["\\bsaint\\b", "st"], ...spoken.flatMap((l) => l.both ?? [])],
    search: [["\\b(?:p ?o ?box|bp|b p|private bag) \\d+\\b", " "]],
    change(place: Source) {
      if (place.kind === "country") place.names.push(...(COUNTRIES[country]?.split("|") ?? []))
      const known = place.kind === "area" ? place.level === 1 : place.kind === "town" && place.population >= 50_000
      if (known) for (const n of new Set([place.name, ...place.names, ...place.others].map(fold))) place.names.push(...(short.get(n) ?? []))
    },
  }
}

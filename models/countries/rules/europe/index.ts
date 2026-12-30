// The rules of the European countries except Britain, Ireland, Spain and Portugal. See models/countries/engine/NOTES.md for what each field does.
import { folder } from "../../engine/fold.ts"
import type { Rewrite, Rules, RulesByCountry, Source } from "../../engine/rules.ts"
import { lands, mender } from "./mend.ts"
import { AFTER_STREET, afterNumber, CYRILLIC, GREEK, home, plates, same, type Script, sight, sounds, streetFirst, streetLast, streetOfTwo } from "./patterns.ts"
import { AREAS, HOME, KINDS, SIGHTS, PAIRS_FR } from "./words.ts"

type Written = {
  script?: Script
  /** Spellings that become one, in names and searches. */
  both?: Rewrite[]
  search?: Rewrite[]
  /** The same, before streets are taken out. */
  early?: Rewrite[]
  sights?: (keyof typeof SIGHTS)[]
  /** Streets that start with their word, and streets that end with it. */
  first?: { words: string; shy?: string; links?: string; but?: string }
  last?: { endings: string; sure?: string; words: string }
  /** A postcode, and the letters people put in front of it. */
  code: string
  plates?: string
  /** Short forms of words in names, stored for towns of some size: "wielkopolski=wlkp". Left of "=" is a pattern. */
  short?: string
  /** Other names of areas and large towns, by a name they have: "Niederösterreich": ["NÖ"]. */
  also?: Record<string, string[]>
  /** Articles that names go without: "Mans" for "Le Mans". */
  articles?: string
  /** Words left out in front of a name: "grad Zagreb". */
  leading?: string
  /** Other GeoNames countries that people write as part of this one. */
  lands?: string
  /** The level of the areas whose code people write: 2 for "Roma (RM)" and "Lyon (69)". The latter is stored as "dep 69", as a bare number could be anything. */
  coded?: number
}

/** Towns above this get short forms of their names, and towns above ten times this also single initials. */
const KNOWN = 3000

function rulesOf(country: string, w: Written): Rules {
  const both = [...(w.script?.both ?? []), ...(w.both ?? []), ...(w.plates ? [plates(w.plates, w.code)] : [])]
  const letters = w.script?.letters
  const { name } = folder({ letters, both })
  const clean = (words: string[]) => [...new Set(words.map((t) => name(t.trim())))].filter(Boolean)
  const listed = (text = "") => clean(text.split(",")).join(", ")
  const eitherEnd = listed(w.last?.words).split(", ")
  const apart = (words: string, front: boolean) => listed(words).split(", ").filter((t) => t !== "" && eitherEnd.includes(t) === front).join(", ")
  const single = (text: string) => text.split(", ").filter((t) => t && !t.includes(" "))
  const generic = clean([...KINDS, ...(AREAS[country] ?? [])])
  const sights = clean((["en", ...(w.sights ?? [])] as (keyof typeof SIGHTS)[]).flatMap((k) => SIGHTS[k])).filter((s) => !generic.includes(s))
  const [first, last] = [w.first && { words: apart(w.first.words, false), front: apart(w.first.words, true), shy: listed(w.first.shy), links: listed(w.first.links), but: listed(w.first.but), code: w.code }, w.last && { endings: listed(w.last.endings), sure: listed(w.last.sure), words: listed(w.last.words) }]
  const also = new Map(Object.entries(w.also ?? {}).map(([n, more]) => [name(n), more]))
  const short = (w.short ?? "").split(/\s*;\s*/).filter(Boolean).map((pair) => pair.split("=")).map(([from, to]) => [new RegExp(`\\b(?:${from})\\b`, "gu"), to.split("|")] as const)

  const articles = clean((w.articles ?? "").split(","))
  const fits = new RegExp(`^(?:${w.code})$`, "u")
  let mend: ReturnType<typeof mender> | undefined // read only when a pack is built
  const codesSeen = new Set<string>()

  /** "Gorzów Wielkopolski" is also "gorzow wlkp", and "Reggio Calabria" is "reggio c". */
  function shortened(p: Source) {
    const key = name(p.name)
    const words = key.split(" ")
    if (articles.includes(words[0]) && words.length > 1) return [words.slice(1).join(" ")]
    if (words.length < 2 || words.length > 5 || p.population < KNOWN) return []
    const forms = short.flatMap(([from, to]) => to.map((t) => key.replace(from, t))).filter((k) => k !== key)
    if (forms.length > 1) forms.push(short.reduce((k, [from, [to]]) => k.replace(from, to), key))
    if (p.population >= 10 * KNOWN) for (const [i, word] of words.entries()) if (word.length > 3) forms.push(words.with(i, word[0]).join(" "))
    return forms
  }

  /** The largest town of each name in each area, and the larger ones of each region. The builder hands over towns first. */
  const seats = new Map<string, Source>()
  const cities = new Map<string, Source[]>()
  const bare = (text: string) => name(text).split(" ").filter((w) => !generic.includes(w)).join(" ")
  function remember(town: Source) {
    for (const n of new Set([town.name, ...town.names, ...town.others].map(bare)))
      for (let level = 1; level <= 4 && town.codes[level - 1]; level++) {
        const key = `${town.codes.slice(0, level).join(".")}|${n}`
        if (n && (seats.get(key)?.population ?? -1) < town.population) seats.set(key, town)
        if (n && level === 1 && town.population >= 5000) cities.get(key)?.push(town) ?? cities.set(key, [town])
      }
  }
  /** Whoever writes "Palermo" means the city and not the middle of its province, so an area named after a town in it is put there. */
  function toItsTown(area: Source) {
    const inside = area.codes.slice(0, area.level).join(".")
    const names = [area.name, ...area.names, ...area.others].map(bare)
    // Białystok isn't in the district that's called after it.
    const seat = names.map((n) => seats.get(`${inside}|${n}`)).find(Boolean) ?? names.flatMap((n) => cities.get(`${area.codes[0]}|${n}`) ?? []).find((c) => Math.hypot(c.lat - area.lat, (c.lng - area.lng) * 0.6) < 0.4)
    if (!seat) return
    ;[area.lat, area.lng] = [seat.lat, seat.lng]
    area.population = Math.max(area.population, seat.population)
  }

  return {
    ...(letters && { letters }),
    both,
    search: [
      ...home(listed(HOME[country]), name(country)),
      ...(w.early ?? []),
      ...(first ? streetFirst(first) : []),
      ...(last ? streetLast(last.endings, last.sure, last.words, w.code) : []),
      ["(?<=\\p{L}{3}) \\d{1,2}(?= (?:airport|air base|airbase|airfield)\\b)", ""], // "Minsk 1 Airport", where a house number would end a street
      // A French number comes first, so what stands before it there is a building.
      ...(country === "FR" || country === "MC" ? [] : afterNumber(w.code, fits.test("1234") ? 3 : 4)),
      ...(w.leading ? [[`(?:^|(?<=,))(?:${listed(w.leading).replaceAll(", ", "|")}) (?=\\p{L}{3})`, ""] as Rewrite] : []),
      ...sight(sights),
      ...(w.search ?? []),
    ],
    generic,
    noise: sights,
    streets: { before: first && single(first.words), after: last && single(last.words) },
    ...(w.lands && { extra: () => lands(w.lands!) }),
    change(place: Source) {
      mend ??= mender(country, bare)
      if (!mend.place(place)) return false
      if (place.kind === "postcode") {
        // "33080 CEDEX" is for large customers, and one such code would keep all of them from being stored as numbers.
        place.code = place.code.replace(/ ?cedex.*/i, "")
        return !codesSeen.has(place.code) && !!codesSeen.add(place.code)
      }
      place.name = place.name.replace(/(?<=\p{L})[’ʼ'”"]+(?=\p{Ll}|$|[ -])/gu, w.script ? "" : "$&")
      // GeoNames has French communes under their INSEE number, which looks like a postcode, and "Du" for Doubs.
      place.others = place.others.filter((n) => /\p{L}/u.test(n) && name(n).length > 2)
      // Serbia's villages have no population there. The one of a name that more languages have a word for is the larger one.
      if (place.kind === "town" && !place.population && place.code === "PPL" && place.others.length >= 4 && country !== "RU") place.population = Math.min(500, 20 * place.others.length)
      if (country === "RU" && !place.population) place.name = place.name.replaceAll("ë", "e").replaceAll("Ë", "E")
      const code = place.kind === "area" && place.level === w.coded && place.codes[place.level - 1]
      if (country === "LT") place.name = place.name.replace(/ (?:k|mstl|vs|glžst|gyv)\.?$/, "")
      if (code) place.names.push(/\d/.test(code) ? `dep ${code}` : code)
      if (place.kind === "town") mend.district(place), place.names.push(...shortened(place)), remember(place)
      else if (place.kind === "area") {
        if (country === "SE" && place.level === 3) return false // parishes, which nobody writes but which share their names with towns elsewhere
        toItsTown(place)
      }
      if (!also.size || (place.kind === "town" && place.population < 50_000)) return
      const known = place.kind === "area" && place.level > 1 ? [] : place.others // "Dnipro" is also a district of Kyiv
      for (const n of new Set([place.name, ...place.names, ...known].map(name))) place.names.push(...(also.get(n) ?? []))
    },
  }
}

const UMLAUTS = sounds("ae=a oe=o ue=u")
const NORDIC = sounds("ae=a oe=o aa=a")
/** Little words between a name and its river or region. "Frankfurt/Main", "Frankfurt am Main" and "Frankfurt a. Main" are one. */
const without = (words: string): Rewrite => [`(?<=\\p{L}{2} )(?:${words})[ ,](?=\\p{L})`, ""]

const RIVERS = "main|oder|saale|donau|neckar|ruhr|rhein|elbe|inn|spree|weser|havel|lahn|mosel|isar|lech|ilm|taunus|westerwald|odenwald|schwarzwald|bodensee|eifel|allgau|march|raab|mur|thaya|traun|enns|ybbs|trattnach|wallersee|attersee|rosental|leitha|krems|kamp|drau|gail|salzach|lafnitz|see|gebirge"
const GERMAN = {
  // The wine road is part of a dozen towns' names, and "Weiden/March" is one name.
  both: [...UMLAUTS, ["(?:a|an) (?:d|der) (wein|berg)str(?:asse)?\\b", "$1s"], [`,(?=(?:${RIVERS})\\b)`, " "], without("(?:an|auf|in|ob|vor|unter|bei|a|i|b|o|v)(?: (?:der|dem|den|d))?|am|im"), ...same("sankt|st=s; strasze=strasse")],
  last: { sure: "strasse, str, gasse, allee, platz", endings: "strasse, str, gasse, weg, allee, platz, damm, ufer, ring, stieg, steig, chaussee, graben, pfad, zeile", words: "strasse, str, gasse, weg, allee, platz, damm, ufer, ring, chaussee, promenade, den linden, markt" },
  short: "thuringen=thur|th; wurttemberg=wurtt; westfalen=westf; holstein=holst; oberbayern=obb; niederbayern=ndb; oberpfalz=opf; schwaben=schw; sachsen=sachs|sa; brandenburg=brbg; bodensee=bod; main=m; oder=o; neckar=n; rhein=rh|r; donau=d; saale=s; ruhr=r; lahn=l; mosel=m; schwabisch=schwab|schw; tauber=t; taunus=ts; odenwald=odw; westerwald=ww; elbe=e; spree=s; inn=i; weser=w; havel=h; werra=w",
}
const FRENCH = {
  words: "rue, r, avenue, av, ave, boulevard, bd, bld, blvd, chemin, chem, che, route, rte, impasse, imp, ruelle, allee, allees, venelle, sentier, chaussee, faubourg, fbg, esplanade, rond point, lotissement, square, passage, quai, montee",
  shy: "place, pl, cours, crs, cite, residence, res, parc, villa, clos, hameau, lieu dit, promenade, lot, all, ch, pass, sq, traverse, galerie, mail, parvis, domaine, zone, za, zi, zac, quartier, cour, port, pont, porte, espace, jardin, jardins, cale, carrefour, centre, voie, sente",
  links: "de, du, des, d, la, le, les, l, a, au, aux, et, en, saint, sainte, s, general, marechal, mal, docteur, dr, president, colonel, capitaine, commandant, abbe",
}
const FRENCH_BOTH = [...same("saint|sainte|ste|st=st"), without("sur|s"), ...same("lez=les")]
const SLAVIC_STREETS = "ul, ulica, bulevar, bul, trg, put, obala, cesta"
const RUSSIAN_STREETS = "ул, улица, просп, проспект, пр т, пр кт, пр, пер, переулок, б р, бульвар, бул, пл, площадь, наб, набережная, ш, шоссе, проезд, аллея, тракт, мкр, микрорайон, ulitsa, ul, prospekt, pr, per, pereulok, bulvar, nab, shosse, ploshchad, pl"
const NUMBERED = "им, имени, ім, імені, 1, 2, 3, 8, 9, 40, 50, марта, мая, січня, травня, лет, років"
const POLISH = "[iae]"

const written: Record<string, Written> = {
  DE: {
    ...GERMAN, sights: ["de"], code: "\\d{5}", plates: "d, de",
    also: { "Nordrhein-Westfalen": ["NRW", "NW"], "Rheinland-Pfalz": ["RLP", "RP"], "Baden-Württemberg": ["BW", "BaWü"], Niedersachsen: ["NDS", "NI"], "Schleswig-Holstein": ["SH"], "Mecklenburg-Vorpommern": ["MV", "Meck-Pomm", "Meckl.-Vorp."], "Sachsen-Anhalt": ["LSA", "ST", "S-A"], Bayern: ["BY"], Hessen: ["HE"], Brandenburg: ["BB"], Thüringen: ["TH"], Saarland: ["SL"], Sachsen: ["SN"], Hamburg: ["HH"], "Frankfurt am Main": ["FFM", "Frankfurt"] },
  },
  AT: { ...GERMAN, sights: ["de"], code: "\\d{4}", plates: "a, at", also: { Niederösterreich: ["NÖ", "N.Ö.", "NOe"], Oberösterreich: ["OÖ", "O.Ö."], Steiermark: ["Stmk"], Kärnten: ["Ktn"], Salzburg: ["Sbg"], Vorarlberg: ["Vbg", "Vlbg"], Burgenland: ["Bgld"], Tirol: ["T"], Wien: ["W"] } },
  CH: { articles: "la, le, les, l", both: [...UMLAUTS, without("(?:an|bei|b|a)(?: (?:der|dem|den|d))?|am|im|sur|s"), ...same("saint|sainte|sankt|san|santa|ste|st=st")], last: GERMAN.last, first: { ...FRENCH, words: `${FRENCH.words}, via, viale, piazza, strada, vicolo` }, sights: ["de", "fr", "it"], code: "\\d{4}", plates: "ch", coded: 1 },
  LI: { ...GERMAN, sights: ["de"], code: "\\d{4}", plates: "fl, li" },
  LU: { ...GERMAN, first: FRENCH, sights: ["fr", "de"], code: "\\d{4}", plates: "l, lu" },
  FR: {
    both: FRENCH_BOTH, articles: "le, la, les, l", lands: "GP MQ GF RE YT PM BL MF", first: FRENCH, sights: ["fr"], code: "\\d{5}", plates: "f, fr", coded: 2,
    // The town follows the postcode in France, so between a house number and a postcode at the end there's only a street, however it's spelt.
    early: [["^\\d{1,4}(?: ?(?:bis|ter|quater|[a-h]))? [^,]*\\p{L}[^,]* (?=\\d{5}$)", ""], ["^plan (?!de |d )(?=\\p{L}{3})", ""], streetOfTwo({ ...FRENCH, code: "\\d{5}" }, PAIRS_FR), ["(?:\\b\\d{1,4}(?: ?(?:bis|ter|quater|[a-h]))? |^)(?:rue )?(?:(?:grande?|basse|haute|petite|vieille) rue|(?:rue|route) (?:nationale|principale|basse|haute)|route departementale(?: \\d{1,3})?|(?:d|rd|n|rn) \\d{1,3})\\b", `${AFTER_STREET} `]],
    search: [[",(\\d\\d|2[ab]|97\\d)(?=,|$)", ",dep $1"], ["\\b(paris|lyon|marseille) (?:0?\\d|1\\d|20) ?(?:e|er|eme|ieme|em|ar|arr|arrondissement)?\\b(?! ?\\d)", "$1"], ["\\bcedex(?: \\d{1,2})?\\b", ""]],
    also: { "Provence-Alpes-Côte d'Azur": ["PACA"], "Île-de-France": ["IDF"], "Hauts-de-France": ["Nord-Pas-de-Calais", "Picardie"], "Grand Est": ["Alsace", "Lorraine", "Champagne-Ardenne"], Occitanie: ["Midi-Pyrénées", "Languedoc-Roussillon"], "Nouvelle-Aquitaine": ["Aquitaine", "Limousin", "Poitou-Charentes"], "Auvergne-Rhône-Alpes": ["Auvergne", "Rhône-Alpes"], "Bourgogne-Franche-Comté": ["Bourgogne", "Franche-Comté"], Normandie: ["Basse-Normandie", "Haute-Normandie"] },
  },
  MC: { both: FRENCH_BOTH, first: FRENCH, sights: ["fr"], code: "\\d{5}", plates: "mc" },
  BE: {
    articles: "la, le, de, het, les, l",
    both: [...same("saint|sainte|sint|sankt|st|ste=st"), without("(?:aan|op|a|o)(?: (?:den|de|het|t|d))?|bij|sur|s"), ...sounds("ij=y ae=a")],
    first: FRENCH, last: { sure: "straat, str, laan, plein, steenweg", endings: "straat, str, laan, weg, plein, lei, dreef, steenweg, stwg, baan, kaai, vest", words: "straat, laan, weg, plein, lei, steenweg, dreef, baan" }, sights: ["nl", "fr"], code: "\\d{4}", plates: "b, be",
    also: { "Oost-Vlaanderen": ["OVL", "O-Vl."], "West-Vlaanderen": ["WVL", "W-Vl."], "Vlaams-Brabant": ["Vl.-Brabant"], Bruxelles: ["BXL"] },
  },
  NL: {
    articles: "de, den, het, s, t",
    both: [...same("sint|st=s"), without("(?:aan|op|in|a|o|i)(?: (?:den|de|het|t|d))?|bij|b"), ...sounds("ij=y")],
    last: { sure: "straat, str, laan, plein, gracht", endings: "straat, str, laan, weg, plein, gracht, kade, singel, dreef, steeg, pad, dijk, hof, plantsoen, baan, burgwal", words: "straat, laan, weg, plein, gracht, kade, singel, pad, dijk" }, sights: ["nl"], code: "\\d{4}", plates: "nl",
    search: [["\\b(\\d{4}) ?[a-z]{2}\\b(?=$|,| \\p{L}{2})", "$1 "]], short: "nieuw(?:e|er)?=nw; noord=n; zuid=z; oost=o; west=w",
    also: { "Noord-Brabant": ["NB", "N.Br.", "N-Br"], "Noord-Holland": ["NH", "N.H."], "Zuid-Holland": ["ZH", "Z.H."], Gelderland: ["Gld", "Gelre"], Overijssel: ["Ov", "OV."], Limburg: ["L", "Lb"], Friesland: ["Fr", "Frl"], Groningen: ["Gr", "Gn"], Drenthe: ["Dr"], Flevoland: ["Fl"], Zeeland: ["Zld", "Zl"], Utrecht: ["Utr", "Ut"] },
  },
  IT: {
    articles: "l, la, il, lo",
    both: [...same("santa|santo|sant|san|ss|sta|sto=s"), without("sul|sulla|sullo|sull|sui|in|nel|nella|al|allo|alla|all|di|del|della|dello|dell|dei|degli|delle|d|a|da")],
    first: { words: "via, viale, v le, vle, corso, c so, cso, piazza, p za, p zza, pza, piazzale, p le, piazzetta, largo, l go, vicolo, vico, strada, str, stradone, lungomare, lungotevere, salita, traversa, circonvallazione, contrada, c da, autostrada", but: "piazza armerina, piazza brembana, piazza al serchio, strada in chianti, strada san zeno, largo argentina", shy: "calle, fondamenta, campo, borgo, v", links: "di, del, della, dello, dell, dei, degli, delle, d, da, dal, dalla, s, a, la, il, l, i, le, gli, ai, al, alla, generale, gen, dott, don, papa" },
    sights: ["it"], code: "\\d{5}", plates: "i, it, v", coded: 2, short: "calabria=cal|c; emilia=em|e; terme=t; marittima=mma; monferrato=monf; superiore=sup; inferiore=inf",
    also: { "Friuli Venezia Giulia": ["FVG"], "Trentino-Alto Adige": ["TAA", "Südtirol", "Alto Adige", "Trentino"], "Valle d'Aosta": ["VDA"], "Emilia-Romagna": ["ER"], "Pesaro e Urbino": ["PS", "Pesaro"], "Forlì-Cesena": ["FO", "Forlì"], "Monza e della Brianza": ["Monza e Brianza"], "Massa-Carrara": ["Massa e Carrara"], "Reggio nell'Emilia": ["Reggio Emilia"] },
  },
  SM: { both: same("santo|san|santa=s"), first: { words: "via, piazza, strada, viale" }, sights: ["it"], code: "\\d{5}" }, VA: { first: { words: "via, piazza" }, sights: ["it"], code: "\\d{5}" },
  MT: { both: same("san|santa|sant|saint|st=s"), first: { words: "triq, misrah, sqaq, pjazza", links: "il, l, is, ir, in, it, ix, iz" }, last: { endings: "", words: "street, str, st, road, rd, avenue, square" }, code: "[a-z]{3} ?\\d{4}", sights: ["it"] },
  PL: {
    both: [without("nad|n|kolo|k|przy|pod|w")], short: `wielkopolsk${POLISH}=wlkp|wielkop; mazowieck${POLISH}=maz; slask${POLISH}=sl; pomorsk${POLISH}=pom; podlask${POLISH}=podl; kujawsk${POLISH}=kuj; malopolsk${POLISH}=mlp; lubelsk${POLISH}=lub; opolsk${POLISH}=opol; trybunalsk${POLISH}=tryb|trib; gdansk${POLISH}=gd; zdroj=zdr; nowy|nowa|nowe=n; stary|stara|stare=st; dolny|dolna|dolne=dln; gorny|gorna|gorne=grn; ostrow=ostr; wielk(?:a|i|ie)=wlk`,
    first: { words: "ul, ulica, al, aleja, aleje, os, osiedle, pl, plac, rondo, skwer, bulwar, szosa, rynek", links: "sw, ks, gen, dr, jana, 3, 11, 1, mjr, plk, marsz, prof, bp" }, sights: ["slavic"], code: "\\d{2} ?\\d{3}", plates: "pl",
    also: { Warszawa: ["W-wa"], "Kujawsko-Pomorskie": ["Kuj.-Pom."], "Warmińsko-Mazurskie": ["Warm.-Maz."], Zachodniopomorskie: ["Zach.-Pom."], Mazowieckie: ["Maz."], Wielkopolskie: ["Wlkp."], Małopolskie: ["Małop."], Dolnośląskie: ["Dolnośl."] },
  },
  CZ: {
    both: [without("nad|n|na|pod|p|u|v|ve")], short: "labem=l; vltavou=vlt|v; morave|moravou=mor|m; orlici=orl|o; nisou=n; sazavou=saz|s; radhostem=r; ohri=o; kralove=kr|kral; hradec=hr; boleslav=bol; ceske|cesky|ceska=c|ces; velke|velky|velka=vel; nove|novy|nova=n; stare|stary|stara=st; lazne=l|laz; brod=br; budejovice=bud; krumlov=kruml; mlada=ml",
    first: { words: "ul, ulice, nam, namesti, trida, tr, nabrezi, nabr, sidliste", links: "sv, dr, gen, miru, t, g" }, last: { endings: "", words: "ulice, namesti, nam, trida" }, sights: ["slavic"], code: "\\d{3} ?\\d{2}", plates: "cz, cs",
  },
  SK: {
    both: [without("nad|n|na|pod|p|pri|v")], short: "vahom=v; toplou=t; bystrica=b|byst; banska=b|ban; nove|novy|nova=n; stare|stara|stary=st; spisska=sp|spis; dunajska=dun|d; liptovsky=lipt|l; ziar=z; hronom=hr|h; stiavnica=st; topolcany=top; bebravou=bebr|b",
    first: { words: "ul, ulica, nam, namestie, trieda, tr, sidlisko, nabrezie" }, last: { endings: "", words: "ulica, namestie, trieda" }, sights: ["slavic"], code: "\\d{3} ?\\d{2}", plates: "sk",
    also: { "Banskobystrický kraj": ["BBSK"] },
  },
  HU: {
    last: { endings: "", words: "utca, u, ut, utja, ter, tere, korut, krt, koz, setany, sor, fasor, lepcso, rakpart, dulo, sugarut" }, sights: ["hungarian"], code: "\\d{4}", plates: "h, hu",
    also: { Budapest: ["Bp"], Székesfehérvár: ["Fehérvár", "Szfvár"], Hódmezővásárhely: ["Vásárhely"], "Borsod-Abaúj-Zemplén": ["BAZ"], "Győr-Moson-Sopron": ["GYMS", "Győr-Sopron"], "Jász-Nagykun-Szolnok": ["JNSZ"], "Szabolcs-Szatmár-Bereg": ["SZSZB"], "Hajdú-Bihar": ["HB"], "Bács-Kiskun": ["BKK"] },
  },
  RO: {
    both: same("t[ai]rgu|tg=tirgu; r[ai]mnicu|rm=rimnicu; sf[ai]ntul?|s[ai]nt|sf=sf"), short: "drobeta=dr; turnu=tr; gheorghe=gh; piatra=p; bistrita=bist; campulung=c lung; tirgu=t",
    first: { words: "str, strada, bd, bdul, bulevardul, b dul, blv, blvd, calea, aleea, al, piata, p ta, pta, sos, soseaua, splaiul, intrarea, intr, drumul, dn, dj, cartier, fundatura", links: "sf, sfantul, dr, gen, col, mr, prof, 1, 22" }, sights: ["romanian"], code: "\\d{6}", plates: "ro",
    also: { Alba: ["AB"], Arad: ["AR"], Argeş: ["AG"], Bacău: ["BC"], Bihor: ["BH"], "Bistriţa-Năsăud": ["BN"], Botoşani: ["BT"], Brăila: ["BR"], Braşov: ["BV"], Buzău: ["BZ"], Călăraşi: ["CL"], "Caraş-Severin": ["CS"], Cluj: ["CJ"], Constanţa: ["CT"], Covasna: ["CV"], Dâmboviţa: ["DB"], Dolj: ["DJ"], Galaţi: ["GL"], Giurgiu: ["GR"], Gorj: ["GJ"], Harghita: ["HR"], Hunedoara: ["HD"], Ialomiţa: ["IL"], Iaşi: ["IS"], Ilfov: ["IF"], Maramureş: ["MM"], Mehedinţi: ["MH"], Mureş: ["MS"], Neamţ: ["NT"], Olt: ["OT"], Prahova: ["PH"], Sălaj: ["SJ"], "Satu Mare": ["SM"], Sibiu: ["SB"], Suceava: ["SV"], Teleorman: ["TR"], Timiş: ["TM"], Tulcea: ["TL"], Vâlcea: ["VL"], Vaslui: ["VS"], Vrancea: ["VN"], Bucureşti: ["Buc"] },
  },
  MD: { both: same("s[ai]ngerei=singerei; r[ai]bnita=ribnita; h[ai]ncesti=hincesti"), first: { words: "str, strada, bd, bulevardul, sos, soseaua, ul, bulevard, stradela" }, sights: ["romanian"], code: "(?:md ?)?\\d{4}", also: { "Găgăuzia": ["Gagauz Yeri"], "Unitatea Teritorială din Stînga Nistrului": ["Transnistria", "Pridnestrovie"] } },
  HR: { leading: "grad, selo, naselje, град, село, насеље", both: [without("na|nad|kod|pod|pri|u"), ...same("sveti|sveta|svetog|sv=sv")], short: "slavonski=sl|slav; slavonska=sl; velika=v|vel; veliki=v; mali|mala=m; donja|donji|donje=d; gornja|gornji|gornje=g; nova|novi|novo=n; stari|stara=st; grad=g",
    first: { words: `${SLAVIC_STREETS}, av, avenija, setaliste, prilaz, odvojak` }, last: { endings: "", words: "ulica, ul, cesta, put, trg, obala" }, sights: ["slavic"], code: "\\d{5}", plates: "hr, h r",
    also: { "Primorsko-goranska županija": ["PGŽ"], "Splitsko-dalmatinska županija": ["SDŽ"], Zagreb: ["Zg"] },
  },
  SI: { leading: "mesto, naselje, vas", both: [without("ob|pri|v|na|nad|pod|p"), ...same("sveti|sveta|svet|sv=sv")], short: "velika|veliki|veliko|velike=v|vel; mala|mali|malo|male=m; zgornja|zgornji|zgornje=zg; spodnja|spodnji|spodnje=sp; slovenska|slovenske=sl|slov; gorica|gorici=g; gradec=g", last: { endings: "", words: "ulica, ul, cesta, c, trg, pot" }, sights: ["slavic"], code: "\\d{4}", plates: "si, slo" },
  BA: { leading: "grad, selo, naselje, град, село, насеље", script: CYRILLIC.serbian, short: "bosanska|bosanski|bosansko=bos|b; gornji|gornja|gornje=g; donji|donja|donje=d; veliki|velika=v; novi|nova=n; hercegovina=herc; istocno|istocni=ist|i", first: { words: SLAVIC_STREETS }, sights: ["slavic", "cyrillic"], code: "\\d{5}", plates: "ba, bih", also: { "Republika Srpska": ["RS", "Republic of Srpska"], "Federacija Bosne i Hercegovine": ["FBiH", "Federacija BiH"], "Federation of B&H": ["FBiH", "Federacija BiH"] } },
  RS: { leading: "grad, selo, naselje, град, село, насеље", script: CYRILLIC.serbian, both: [...same("sveti|sv=sv")], short: "gornji|gornja|gornje=g; donji|donja|donje=d; veliki|velika|veliko=v|vel; novi|nova|novo=n; stari|stara=st; backa=b; sremska=s|sr; palanka=pal|p", first: { words: SLAVIC_STREETS }, last: { endings: "", words: "ulica, bulevar, put, cesta, trg" }, sights: ["slavic", "cyrillic"], code: "\\d{5,6}", plates: "rs, yu, srb" },
  ME: { leading: "grad, selo, naselje, град, село, насеље", script: CYRILLIC.serbian, first: { words: SLAVIC_STREETS }, sights: ["slavic", "cyrillic"], code: "\\d{5}", plates: "me, mne" },
  MK: { leading: "grad, selo, naselje, град, село, насеље", script: CYRILLIC.serbian, both: [...sounds("gj=g kj=k q=k")], short: "sveti=sv; dolno|dolna=d; gorno|gorna=g; novo|nova=n", first: { words: `${SLAVIC_STREETS}, rruga, rr` }, sights: ["slavic", "cyrillic"], code: "\\d{4}", plates: "mk, nmk" },
  AL: { both: [["\\b(\\p{L}{3,}?)[aeiu]\\b", "$1"]], first: { words: "rr, rruga, bul, bulevardi, bulevard, sheshi, lagjja, lagja, njesia, pallati", links: "e, i, te, se" }, code: "\\d{4}", plates: "al" },
  XK: { leading: "grad, selo, naselje, град, село, насеље", script: CYRILLIC.serbian, first: { words: `rr, rruga, sheshi, bulevardi, lagjja, ${SLAVIC_STREETS}`, links: "e, i, te, se" }, sights: ["slavic"], code: "\\d{5}", plates: "xk, ks, rks" },
  SE: {
    both: [...NORDIC, ...same("sankt|st=s"), without("i|pa|vid")], short: "ostra=o; vastra=v; norra=n; sodra=s; stora=st; lilla=l; nya=n",
    last: { sure: "gatan, vagen", endings: "gatan, gata, vagen, vag, torget, torg, grand, allen, stigen, backen, leden, plan, kajen", words: "gatan, gata, vagen, vag, torget, plats, alle, grand" }, sights: ["nordic"], code: "\\d{3} ?\\d{2}", plates: "s, se",
    also: { Stockholm: ["Sthlm"], Göteborg: ["Gbg"], "Västra Götaland": ["VGR"], Skåne: ["Skåne län"] },
  },
  NO: {
    both: [...NORDIC, ...same("sankt|st=s"), without("i|pa|ved")], short: "nord|nordre=n; sor|sondre=s; ost|ostre|aust=o; vest|vestre=v; ovre=o; nedre=n",
    last: { sure: "gata, gate, gaten, veien, vegen", endings: "gata, gate, gaten, veien, vei, veg, vegen, plass, plassen, torg, torget, bakken, brygge, brygga, svingen, stien", words: "gata, gate, vei, veien, veg, vegen, plass, alle, terrasse" }, sights: ["nordic"], code: "\\d{4}", plates: "n, no",
  },
  DK: {
    both: [...NORDIC, ...same("sankt|sct|st=s"), without("i|pa|ved")], short: "norre|nr=nr|n; sonder|sondre=sdr; oster|ostre=o; vester|vestre=v|vestre; store=st; lille=ll; gammel|gamle=gl; kobenhavn=kbh|kbhvn; frederiksberg=frb; mors=m; ny=n",
    last: { sure: "gade, gaden, vej, vejen", endings: "gade, gaden, vej, vejen, alle, plads, torv, strade, boulevard, brygge, stien", words: "gade, vej, alle, plads, torv, boulevard, brygge, strade" }, sights: ["nordic"], code: "\\d{4}", plates: "dk",
    also: { København: ["Kbh", "Kbhvn", "Cph"], "Region Hovedstaden": ["Hovedstaden"], "Region Midtjylland": ["Midtjylland"], "Region Nordjylland": ["Nordjylland"], "Region Sjælland": ["Sjælland"], "Region Syddanmark": ["Syddanmark"] },
  },
  FO: { both: NORDIC, last: { endings: "gota, vegur, veg", words: "gota, vegur" }, sights: ["nordic"], code: "\\d{3}", plates: "fo" },
  GL: { both: NORDIC, search: [["\\b\\d{4} (?=\\p{L}{4})", ""]] /* a code is for a whole coast there */, sights: ["nordic"], code: "\\d{4}", plates: "gl, dk" }, SJ: { both: NORDIC, sights: ["nordic"], code: "\\d{4}", plates: "sj, no" },
  IS: { both: sounds("th=t ae=a oe=o"), last: { endings: "gata, vegur, braut, stigur, torg, strati", words: "gata, vegur" }, sights: ["nordic"], code: "\\d{3}", plates: "is", also: { Reykjavík: ["Rvk", "Rvík"], "Höfuðborgarsvæðið": ["Capital Region"] } },
  FI: { both: NORDIC, lands: "AX", short: "pohjois=p|pohj; etela=e|et; ita=i; lansi=l", last: { sure: "katu, gatan", endings: "katu, tie, kuja, polku, tori, aukio, ranta, rinne, raitti, kaari, portti, gatan, vagen", words: "katu, tie, kuja, aukio" }, sights: ["nordic"], code: "\\d{5}", plates: "fi, fin, sf", also: { Helsinki: ["Hki", "Hfors"], Tampere: ["Tre"], Turku: ["Tku"], Jyväskylä: ["Jkl"], "Pohjois-Pohjanmaa": ["P-Pohjanmaa"] } },
  AX: { both: NORDIC, last: { endings: "gatan, vagen", words: "gatan, vagen" }, sights: ["nordic"], code: "\\d{5}", plates: "ax, fi" },
  EE: {
    short: "jarve=j; vaike=v; suure=s", last: { endings: "", words: "tanav, tn, maantee, mnt, puiestee, pst, tee, talu, plats" }, sights: ["baltic"], code: "\\d{5}", plates: "ee, est",
    also: { "Ida-Viru maakond": ["Ida-Virumaa"], "Lääne-Viru maakond": ["Lääne-Virumaa"], Harjumaa: ["Harju maakond"] },
  },
  LV: { last: { endings: "", words: "iela, cels, laukums, gatve, bulvaris, prospekts, aleja" }, sights: ["baltic"], code: "(?:lv ?)?\\d{4}" },
  LT: {
    both: [["\\blt ?(?=\\d{5}\\b)", ""]], short: "naujoji|naujasis=n; senoji|senasis=s; didysis|didzioji=d; mazoji=m; kudirkos=k",
    last: { endings: "", words: "gatve, g, prospektas, pr, aikste, plentas, pl, kelias, aleja, al, takas, skersgatvis" }, sights: ["baltic"], code: "\\d{5}",
    // "Kauno r. sav." is the genitive of Kaunas.
    also: { Vilnius: ["Vilniaus"], Kaunas: ["Kauno"], Klaipėda: ["Klaipėdos"], Šiauliai: ["Šiaulių"], Panevėžys: ["Panevėžio"], Alytus: ["Alytaus"], Marijampolė: ["Marijampolės"] },
  },
  RU: {
    script: CYRILLIC.russian, both: [without("na")], short: "nizhni=n; veliki=v; verkhni|verkhnyaya=v; nov(?:i|aya|oye)=n; star(?:i|aya|oye)=st; krasn(?:i|aya|oye)=kr; mal(?:i|aya|oye)=m; bolsh(?:oi|aya|oye)=b; sankt=s; peterburg=pb; amure=am; donu=d|dony; shakhti=sh; sergev=serg",
    first: { words: RUSSIAN_STREETS, shy: "дом", links: NUMBERED }, sights: ["cyrillic"], code: "\\d{6}", plates: "ru",
    also: {
      "Санкт-Петербург": ["СПб", "Питер", "Ленинград"], Екатеринбург: ["Екб", "Свердловск"], Москва: ["Мск"], Новосибирск: ["Нск", "Новосиб"], "Ростов-на-Дону": ["РнД", "Ростов"], "Московская область": ["МО", "Подмосковье", "Моск. обл."], "Ленинградская область": ["ЛО", "Лен. обл.", "Ленобласть"], "Ханты-Мансийский автономный округ": ["ХМАО", "Югра", "ХМАО-Югра"], "Ямало-Ненецкий автономный округ": ["ЯНАО"],
      "Республика Саха": ["Якутия"], "Республика Татарстан": ["Татария"], "Республика Башкортостан": ["Башкирия"], "Приморский край": ["Приморье"], "Краснодарский край": ["Кубань"], "Нижегородская область": ["Нижегородск. обл."],
    },
  },
  BY: {
    script: CYRILLIC.russian, both: [...sounds("dz(?=[iey])=d")], short: "nov(?:i|aya|oye)=n; star(?:i|aya|oye)=st",
    first: { words: `${RUSSIAN_STREETS}, вул, вулiца, вуліца, праспект, праспект, завулак, плошча, vul, vulica`, shy: "дом", links: NUMBERED }, sights: ["cyrillic"], code: "\\d{6}", plates: "by, blr",
  },
  UA: {
    script: CYRILLIC.ukrainian, both: [without("na")], short: "novi|nova|nove=n; stari|stara|stare=st; veliki|velika|veliko=v; mala|mali|male=m; bila=b; frankivsk=fr; ivano=iv; dnistrovski=dn; podilski=pod",
    first: { words: `${RUSSIAN_STREETS}, вул, вулиця, вулиця, пров, провулок, площа, бульв, набережна, шосе, проїзд, узвіз, майдан, алея, vul, vulytsia, prosp, prov`, shy: "дом, буд", links: NUMBERED }, sights: ["cyrillic"], code: "\\d{5}", plates: "ua",
    also: { Київ: ["Kiev", "Киев"], Дніпро: ["Дніпропетровськ", "Днепропетровск", "Dnipropetrovsk"], Кропивницький: ["Кіровоград", "Кировоград"], "Автономна Республіка Крим": ["Крим", "Крым", "АРК"], "Дніпропетровська область": ["Дніпроп. обл."] },
  },
  BG: {
    script: CYRILLIC.bulgarian, both: [...same("sveti|sveta|sv=sv")], short: "veliko=v; nov(?:o|a|i)=n; star(?:o|a)=st; gorn(?:o|a|i)=g; doln(?:o|a|i)=d; golem(?:o|a|i)=gol; mal(?:o|ka|ak)=m; zagora=z; tarnovo=t; dimitrov=d",
    first: { words: "ул, улица, бул, булевард, пл, площад, ul, ulitsa, bul, bulevard, blvd, pl, ploshtad", shy: "", links: "васил, христо, цар, св, хан, княз, генерал, ген, проф, д р" }, search: [["\\b(?:zhk|zh k|kv|kvartal|bl|blok|vh|et|ap) (?:\\p{L}+ )?\\d+\\p{L}?\\b", " "]], sights: ["cyrillic"], code: "\\d{4}", plates: "bg",
  },
  GR: {
    script: GREEK, both: [...same("agios|agia|agii|aghios|agion|ai=ag"), without("tu|tis|ton|sto|stin|tou")], short: "nea|neo|neos=n; palaia|palio|paleo|palea=p|pal; ano=an; kato=k; mikro|mikra=m; megalo|megali|megala=m|meg",
    first: { words: "οδοσ, οδ, λεωφοροσ, λεωφ, πλατεια, πλ, παροδοσ, odos, od, leoforos, leof, plateia, pl", links: "αγιου, αγιασ, αγ, ag" }, last: { endings: "", words: "street, str, st, avenue, ave" }, sights: ["greek"], code: "\\d{3} ?\\d{2}", plates: "gr, el",
  },
  CY: {
    script: GREEK, both: [...same("agios|agia|agii|aios|aia|agion=ag")], short: "ano|pano=p; kato=k; nea|neo=n", first: { words: "οδοσ, οδ, λεωφοροσ, λεωφ, odos, leoforos" }, last: { endings: "", words: "street, str, st, avenue, ave, road, rd, sokak, sokagi, caddesi, cad" }, sights: ["greek", "turkish"], code: "\\d{4}", plates: "cy",
  },
  TR: {
    last: { endings: "", words: "sok, sokak, sokagi, sk, cad, caddesi, cd, bulvari, blv, bulv, blvd, meydani, yolu, yokusu, apt, apartmani, sitesi, cikmazi, mahallesi, mah, mh, mahalle" }, sights: ["turkish"], code: "\\d{5}", plates: "tr", search: [["\\bmerkez\\b", ""]], short: "buyuk=b; kucuk=k; yeni=y; asagi=as; yukari=yuk",
    also: { İstanbul: ["İst"], Ankara: ["Ank"], Şanlıurfa: ["Ş.Urfa"], Kahramanmaraş: ["K.Maraş"], Gaziantep: ["G.Antep"], Afyonkarahisar: ["Afyon"], Kocaeli: ["İzmit"], Mersin: ["İçel"], Sakarya: ["Adapazarı"], Hatay: ["Antakya"] },
  },
}

export const rules: RulesByCountry = Object.fromEntries(Object.entries(written).map(([country, w]) => [country, rulesOf(country, w)]))

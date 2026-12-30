/** What people in these countries write around a place's name. Folded: lower case, no accents. General knowledge and the usual abbreviations of each country's post and maps, not taken from test rows. */
const list = (text: string) => text.trim().split(/\s*,\s*/)

/** Words for kinds of place that any language's writers use. */
export const KINDS = list("region, province, district, county, municipality, city, town, village, commune, city of, town of, municipality of, province of, region of")

/** Sights, stations and airports: part of many searches, and also the names of a few hamlets that nobody means. */
export const SIGHTS = {
  en: list("airport, international airport, international, airfield, army airfield, air base, airbase, afb, aaf, heliport, base, railway station, train station, central station, museum, cathedral, university, stadium, downtown, city centre, old town, terminal, metro, hospital, near, hotel, hostel"),
  de: list("flughafen, flugplatz, hauptbahnhof, hbf, bahnhof, bhf, busbahnhof, museum, rathaus, universitat, stadion, krankenhaus, innenstadt, altstadt, nahe, zentrum, postfach, deutschland, pfarrkirche, stadtkirche, johanniskirche, christuskirche, marienkirche, nikolaikirche, martinskirche, dom, stadtmuseum, stadttheater, stadthalle, altmark, uckermark, westfalen"),
  fr: list("aeroport, aerodrome, gare sncf, gare tgv, gare, sncf, tgv, musee, eglise, cathedrale, basilique, abbatiale, collegiale, prieure, mairie, hotel de ville, prefecture, theatre, bibliotheque, mediatheque, stade, piscine, universite, faculte, lycee, college, ecole, hopital, clinique, centre commercial, centre ville, cimetiere, camping, restaurant, metro, monument, cedex, bp, cs, tsa, pres de, proche de, cinema, opera, batiment, bat, appartement, appt, apt, etage, escalier, zone artisanale, zone industrielle, zone d activite, google map"),
  it: list("aeroporto, stazione centrale, stazione fs, stazione, museo, duomo, cattedrale, basilica, teatro, stadio, universita, ospedale, municipio, interno, int, scala, snc, mappa, hotel, vicino a"),
  nl: list("vliegveld, luchthaven, centraal station, station, museum, stadhuis, universiteit, stadion, ziekenhuis, centrum, postbus, bus"),
  nordic: list("lufthavn, flygplats, lentoasema, lentokentta, flyplass, sentralstasjon, centralstation, stasjon, station, banegard, rautatieasema, museum, museo, radhus, sykehus, sjukhus, centrum, sentrum, keskusta, postboks, box, flugvollur"),
  slavic: list("lotnisko, dworzec glowny, dworzec, muzeum, ratusz, centrum, letiste, letisko, hlavni nadrazi, nadrazi, zeleznicna stanica, stanica, radnica, zracna luka, letalisce, zeljeznicki kolodvor, kolodvor, zeljeznicka stanica, muzej, centar, center, skrytka pocztowa, skr poczt, bb"),
  baltic: list("lennujaam, lidosta, oro uostas, jaam, stacija, stotis, muuseum, muzejs, muziejus, kesklinn, centrs, centras"),
  hungarian: list("repuloter, palyaudvar, vasutallomas, muzeum, belvaros, kozpont, pf, postafiok"),
  romanian: list("aeroportul, aeroport, gara, muzeul, primaria, spitalul, bl, bloc, scara, sc, ap, etaj, et"),
  turkish: list("havalimani, havaalani, gari, istasyonu, otogari, otogar, muzesi, camii, universitesi, hastanesi, stadyumu, no, kat, daire, pk"),
  greek: list("aerodromio, stathmos, mouseio, dimarcheio, panepistimio, nosokomeio, αεροδρομιο, σταθμοσ, μουσειο, t k, tk, τ κ, τκ"),
  cyrillic: list("аэропорт, аеропорт, летище, аэродром, железнодорожный вокзал, вокзал, гара, музей, церковь, церква, собор, университет, университет, больница, стадион, почтовый индекс, индекс, дом, кв, корпус, корп, строение, офис, оф, этаж, подъезд, будинок, буд, блок, вход, ап, а я"),
}

/** What a French street's name of two words or more often starts with: given names, and adjectives and numbers before a noun. Usual ones, not taken from test rows. */
export const PAIRS_FR = "adolphe, adrien, albert, alexandre, alfred, alphonse, ambroise, anatole, andre, anne, antoine, aristide, arthur, auguste, benjamin, benoit, bernard, blaise, camille, celestin, charles, christian, christophe, claude, clement, daniel, danielle, david, denis, diane, didier, dominique, edith, edmond, edouard, elsa, emile, emma, ernest, etienne, eugene, felix, ferdinand, fernand, francis, francois, francoise, frederic, gabriel, gaston, george, georges, gerard, germaine, gilbert, gilles, guillaume, gustave, guy, helene, henri, hector, honore, hubert, irene, jacques, jean, jeanne, jerome, jose, joseph, jules, laurent, leo, leon, leonard, leopold, louis, louise, lucie, lucien, marc, marcel, marguerite, marie, maryse, mathieu, maurice, max, maximilien, michel, nelson, nicolas, odilon, olympe, pablo, paul, philippe, pierre, primo, prosper, raoul, raymond, rene, robert, roger, romain, rosa, sadi, salvador, simon, simone, sophie, suzanne, theodore, theophile, thomas, victor, vincent, william, winston, xavier, yves, yvonne, petit, petite, petits, grand, grande, grands, gros, vieux, vieille, haut, haute, bas, basse, bon, bonne, beau, belle, deux, trois, quatre, sept"

/** The kinds of area, and of settlement, of each country. A name matches with or without them. */
export const AREAS: Record<string, string[]> = {
  DE: list("landkreis, lkr, lk, kreis, krs, kr, kreisfreie stadt, stadtkreis, regierungsbezirk, reg bez, bezirk, bez, freistaat, bundesland, gemeinde, gem, gde, markt, stadt, hansestadt, universitatsstadt, kurort, bad, ortsteil, ot, stadtteil, verbandsgemeinde, vg, samtgemeinde"),
  AT: list("bezirk, bez, politischer bezirk, pol bez, bundesland, gemeinde, gem, marktgemeinde, stadtgemeinde, statutarstadt, stadt, markt, katastralgemeinde, kg"),
  CH: list("kanton, kt, canton, ct, cantone, cant, bezirk, bez, district, distretto, gemeinde, commune, comune, einwohnergemeinde, stadt, ville de, citta di, wahlkreis, verwaltungskreis, region"),
  LI: list("gemeinde, furstentum, oberland, unterland"),
  LU: list("canton, canton de, district, district de, commune, commune de, gemeng, gemeinde, kanton, ville de"),
  FR: list("departement, departement de, departement du, departement des, dept, dep, dpt, region, arrondissement, arrondissement de, canton de, commune, commune de, ville de, mairie de, communaute de communes, metropole, agglomeration"),
  MC: list("principaute de, quartier"),
  BE: list("provincie, province, province de, province du, provincie, prov, arrondissement, arr, gemeente, commune, commune de, ville de, deelgemeente, region, gewest, vlaams gewest, region wallonne"),
  NL: list("provincie, prov, gemeente, gem, municipality"),
  IT: list("provincia, provincia di, provincia autonoma di, provincia autonoma, provincia del, provincia della, provincia dell, prov, prov di, citta metropolitana di, citta metropolitana, metropolitan city of, libero consorzio comunale di, libero consorzio comunale, regione, reg, regione autonoma, comune di, comune, citta di, citta, frazione, fraz, localita, loc, frazione di"),
  SM: list("castello, castello di"), VA: list("citta del"),
  MT: list("hal, il, l, is, in, ir, iz, ix, ta, ghawdex, malta"),
  PL: list("powiat, pow, gmina, gm, wojewodztwo, woj, voivodeship, miasto, m st, m, miasto stoleczne, solectwo, gmina miejska"),
  CZ: list("okres, okr, okres, kraj, obec, mestys, statutarni mesto, hlavni mesto, hl m, mestska cast, cast obce, spravni obvod, region"),
  SK: list("okres, okr, kraj, samospravny kraj, obec, mestska cast, hlavne mesto"),
  HU: list("megye, varmegye, m, jaras, jarasa, varos, kozseg, falu, nagykozseg, megyei jogu varos, mjv, county, kerulet, ker"),
  RO: list("judetul, judet, jud, comuna, com, orasul, oras, or, municipiul, municipiu, mun, satul, sat, localitatea, loc, sectorul, sector, county"),
  MD: list("raionul, raion, r nul, r, nul, r n, orasul, oras, or, satul, s, comuna, com, municipiul, mun, unitatea teritoriala autonoma, uta"),
  HR: list("zupanija, zupanije, opcina, county, op, g"),
  SI: list("obcina, mestna obcina, obc, municipality"),
  BA: list("opstina, opcina, kanton, zupanija, entitet, republika, federacija, canton"),
  RS: list("opstina, opstine, okrug, upravni okrug, varosica, autonomna pokrajina, ap, gradska opstina, општина, округ"),
  ME: list("opstina, glavni grad, prijestonica, општина"), MK: list("opstina, s, g, општина, с, г, municipality of"),
  AL: list("bashkia, komuna, njesia administrative, qarku, qarku i, qark, rrethi, rrethi i, rreth, fshati, fshat, qyteti, qyteti i"), XK: list("komuna, komuna e, opstina, rajoni, qyteti, fshati"),
  SE: list("lan, kommun, kommunen, landskap, landskapet, socken, tatort, lans, county, municipality"),
  NO: list("fylke, kommune, tettsted, sogn, county"), DK: list("kommune, region, sogn, amt, landsby, municipality"),
  FO: list("kommuna, kommunu, bygd"), GL: list("kommunia, kommune, kommuneqarfik"), IS: list("hreppur, kaupstadur, baer, sveitarfelag, sveitarfelagid, sysla, byggd"),
  FI: list("kunta, kaupunki, maakunta, kunnan, kommun, landskap, laani, kyla, seutukunta"), AX: list("kommun, landskap"),
  EE: list("maakond, mk, vald, v, linn, kula, k, alevik, alev, linnaosa, m k, parish, county"), LV: list("novads, nov, pagasts, pag, pilseta, ciems, rajons, raj, c, p, parish, municipality"),
  LT: list("rajonas, raj, r, rajono savivaldybe, r sav, sav, savivaldybe, apskritis, apskr, apsk, miestas, m, miesto, kaimas, k, seniunija, sen, seniunijos, miestelis, mstl, vs, gyvenviete, county, district municipality"),
  RU: list("область, обл, край, республика, респ, район, р н, рн, автономный округ, ао, аобл, автономная область, федеральный округ, город, гор, г, поселок, поселок городского типа, посёлок, пос, п, пгт, рп, р п, рабочий поселок, дп, село, с, деревня, дер, д, станица, ст ца, станция, хутор, х, аул, слобода, городской округ, г о, го, муниципальный район, муниципальный округ, м о, мо, сельское поселение, с п, сп, сельсовет, с с, oblast, oblasts, obl, krai, kray, respublika, republic, republic of, rayon, raion, r n, autonomous okrug, okrug, gorod, g, selo, derevnya, der, poselok, pos, posyolok, pgt, stanitsa, khutor"),
  BY: list("область, обл, вобласць, вобл, вобласць, район, р н, раен, город, гор, г, горад, деревня, дер, д, веска, в, вёска, агрогородок, аг, аграгарадок, поселок, пос, п, пасёлак, гп, г п, хутор, х, село, с, сельсовет, с с, oblast, voblast, voblasc, obl, raion, rayon, r n, g, d, der"),
  UA: list("область, обл, области, район, р н, рн, мiсто, місто, м, г, город, село, с, селище, с ще, сще, смт, селище мiського типу, селище міського типу, хутiр, хутір, х, громада, отг, тг, територiальна громада, територіальна громада, автономна республiка, автономна республіка, автономная республика, ар, республика, oblast, oblasts, obl, raion, rayon, r n, misto, m, selo, s, smt, urban hromada, hromada, republic"),
  BG: list("област, обл, община, общ, град, гр, село, с, ман, к к, курорт, област, квартал, кв, жк, ж к, район, oblast, obl, obstina, obshtina, obsht, grad, gr, selo, s, province, municipality"),
  GR: list("nomos, nom, dimos, d, periferia, perifereia, perifereiaki enotita, p e, koinotita, chorio, poli, νομοσ, νομου, ν, δημοσ, δ, δημου, περιφερεια, περιφερειακη ενοτητα, π ε, πε, κοινοτητα, χωριο, πολη, αγιοσ, municipality of, regional unit, prefecture, unit"),
  CY: list("eparchia, epαρχια, επαρχια, δημοσ, κοινοτητα, municipality, community, district, koyu, belediyesi, ilcesi"),
  TR: list("ili, il, ilcesi, ilce, belediyesi, buyuksehir belediyesi, mahallesi, mah, mh, mahalle, koyu, koy, beldesi, bucagi, merkez, bolgesi, province, district, sehri"),
}

/** What people call the country itself. Not for those that share their name with a town. */
export const HOME: Record<string, string> = {
  DE: "germany, deutschland, allemagne, germania, duitsland, niemcy, brd", AT: "austria, osterreich, autriche, oostenrijk", CH: "switzerland, schweiz, suisse, svizzera, zwitserland, svizra", LI: "liechtenstein, furstentum liechtenstein",
  FR: "france, frankreich, francia, frankrijk", BE: "belgium, belgique, belgie, belgien, belgio", NL: "netherlands, the netherlands, nederland, holland, niederlande, pays bas, paesi bassi", IT: "italy, italia, italien, italie", MT: "malta",
  PL: "poland, polska, polen, pologne", CZ: "czech republic, czechia, ceska republika, cesko, tschechien, cr", SK: "slovakia, slovensko, slovenska republika, slowakei, sr", HU: "hungary, magyarorszag, ungarn, hongrie",
  RO: "romania, rumanien, roumanie", MD: "moldova, republica moldova, republic of moldova, moldavia", BG: "bulgaria, българия, bulgarien", HR: "croatia, hrvatska, kroatien, croatie", SI: "slovenia, slovenija, slowenien",
  RS: "serbia, srbija, србија, serbien, republika srbija", BA: "bosnia and herzegovina, bosna i hercegovina, bosnia, bosna, bih, босна и херцеговина", ME: "montenegro, crna gora, црна гора", MK: "north macedonia, macedonia, severna makedonija, makedonija, северна македонија, македонија",
  AL: "albania, shqiperi, shqiperia", XK: "kosovo, kosova, косово", SE: "sweden, sverige, schweden, suede", NO: "norway, norge, noreg, norwegen", DK: "denmark, danmark, danemark", FI: "finland, suomi, finnland", IS: "iceland, island",
  FO: "faroe islands, foroyar, faeroe islands, denmark", GL: "greenland, kalaallit nunaat, gronland, denmark", AX: "aland, aland islands, finland, suomi", SJ: "norway, norge",
  EE: "estonia, eesti, estland", LV: "latvia, latvija, lettland", LT: "lithuania, lietuva, litauen, litwa", GR: "greece, hellas, ellada, ελλαδα, ελλασ, griechenland, grece", CY: "cyprus, κυπροσ, kypros, kibris, kktc, zypern", TR: "turkey, turkiye, turkei",
  RU: "russia, russian federation, россия, российская федерация, рф, russland", UA: "ukraine, украiна, україна, украина, ukraina", BY: "belarus, беларусь, белоруссия, республика беларусь, рэспубліка беларусь, рб, weissrussland",
}

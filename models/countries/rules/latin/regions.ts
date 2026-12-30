/**
 * Codes, short forms and everyday names of the first-level regions, by GeoNames' own code (admin1, or admin1.admin2 for Spain's provinces).
 * Written without accents, full stops or spaces: "Q. Roo", "B.C.S." and "Edo. de Méx." are "qroo", "bcs" and "edodemex".
 * Forms before the semicolon are official codes (ISO 3166-2, postal or car plates) and count as a region only in capitals, or where a region stands:
 * after the name, a comma, a dash or a slash. Forms behind it are names or short names, and count anywhere.
 */
type Region = { codes: string[]; names: string[] }
const read = (text: string): Record<string, Region> =>
  Object.fromEntries(text.trim().split("\n").map((line) => {
    const [code, rest] = line.trim().split(":")
    const [codes, names] = rest.split(";").map((part) => part.trim().split(" ").filter(Boolean))
    return [code, { codes, names: names ?? [] }]
  }))

export const REGIONS: Record<string, Record<string, Region>> = {
  MX: read(`
    01: AG AGS AGU; ags aguasc
    02: BC BCN; bcnorte bajacalif bajacalifornianorte
    03: BCS BS; bajacalifsur bajasur
    04: CM CAMP CAM; camp
    05: CS CHIS CHP; chis
    06: CH CHIH CHH; chih
    07: CO COAH COA; coah coahuiladezaragoza
    08: CL COL; colima
    09: DF CDMX CMX MXC; cdmx ciudaddemexico cddemexico cdmexico mexicocity mexicodf distritofederal mexicocdmx df dfmexico ciudadmexico cddemex
    10: DG DGO DUR; dgo dur
    11: GT GTO GUA; gto guanaj
    12: GR GRO; gro
    13: HG HGO HID; hgo
    14: JA JAL; jal
    15: EM MEX EDOMEX; edomex edodemex edodemexico estadodemexico edomexico edomex edomx estdemexico estadodemex mexicostate estadomexico estadomex
    16: MI MICH MIC MN; mich michoacandeocampo
    17: MO MOR; mor
    18: NA NAY; nay
    19: NL; nvoleon nuevoleon nleon
    20: OA OAX; oax
    21: PU PUE; pue
    22: QT QRO QUE QE; qro queretarodearteaga
    23: QR QROO ROO; qroo quintroo quintanaroo
    24: SL SLP; slp sanluispotosi sluispotosi sluispot
    25: SI SIN; sin
    26: SO SON; son
    27: TB TAB; tab
    28: TM TAMPS TAM; tamps tamp
    29: TL TLAX TLA; tlax
    30: VE VER; ver veracruzdeignaciodelallave
    31: YU YUC; yuc
    32: ZA ZAC; zac`),
  BR: read(`
    01: AC; acre
    02: AL; alagoas
    03: AP; amapa
    04: AM; amazonas
    05: BA; bahia
    06: CE; ceara
    07: DF; distritofederal brasiliadf
    08: ES; espiritosanto espsanto
    29: GO; goias
    13: MA; maranhao
    14: MT; matogrosso
    11: MS; matogrossodosul matogrossosul
    15: MG; minasgerais minas
    16: PA; para
    17: PB; paraiba
    18: PR; parana
    30: PE; pernambuco
    20: PI; piaui
    21: RJ; riodejaneiro
    22: RN; riograndedonorte
    23: RS; riograndedosul
    24: RO; rondonia
    25: RR; roraima
    26: SC; santacatarina stacatarina
    27: SP; saopaulo spaulo
    28: SE; sergipe
    31: TO; tocantins`),
  AR: read(`
    01: B BA BSAS PBA; bsas bsaires pciabsas buenosaires provinciadebuenosaires provbsas gba granbuenosaires gbanorte gbasur gbaoeste conurbano
    02: K CT CAT; catamarca
    03: H CC CHA; chaco
    04: U CH CHU; chubut
    05: X CB CBA COR; cba cordoba
    06: W CN CTES COR; ctes corrientes
    07: C CABA CF; caba capitalfederal capfederal capfed ciudadautonomadebuenosaires ciudaddebuenosaires ciudadautonomabuenosaires ciudadautonomadebsas ciudaddebsas capitalfederalbuenosaires cdadautonomadebuenosaires
    08: E ER; entrerios eerrios erios
    09: P FM FSA FOR; formosa fsa
    10: Y JY JUJ; jujuy
    11: L LP LPA; lapampa
    12: F LR LRJ; larioja
    13: M MZ MZA MDZ; mendoza mza
    14: N MN MIS; misiones mnes
    15: Q NQ NQN; neuquen nqn
    16: R RN RNG; rionegro
    17: A SA SAL; salta
    18: J SJ; sanjuan
    19: D SL; sanluis
    20: Z SC; santacruz
    21: S SF STAFE SFE; santafe stafe
    22: G SE SGO SDE; santiagodelestero sgodelestero stgodelestero sgoestero
    23: V TF TDF; tierradelfuego tierradelfuegoantartidaeislasdelatlanticosur
    24: T TM TUC; tucuman tuc`),
  CO: read(`
    01: AMA AM; amazonas
    02: ANT AN; antioquia ant
    03: ARA AR; arauca
    04: ATL AT ATLCO; atlantico atlco
    35: BOL BL; bolivar
    36: BOY BY; boyaca boy
    37: CAL CL; caldas
    08: CAQ CQ; caqueta
    32: CAS CS; casanare
    09: CAU CA; cauca
    10: CES CE; cesar
    11: CHO CH; choco
    12: COR CO; cordoba
    33: CUN CUND CU; cundinamarca cund cmarca
    34: DC BOG; bogota bogotadc santafedebogota distritocapital bogotadistritocapital santafedebogotadc
    15: GUA GN; guainia
    14: GUV GV; guaviare
    16: HUI HU; huila
    17: LAG LG; laguajira guajira
    38: MAG MA; magdalena
    19: MET ME; meta
    20: NAR NA; narino
    21: NSA NS NDS; nortedesantander nsantander ntedesantander nsder nortesantander
    22: PUT PU; putumayo
    23: QUI QD; quindio
    24: RIS RI; risaralda
    25: SAP SA; sanandresyprovidencia sanandres archipielagodesanandres
    26: SAN ST STDER; santander stder
    27: SUC SU; sucre
    28: TOL TO; tolima
    29: VAC VC VALLE; valledelcauca valle elvalle
    30: VAU VP; vaupes
    31: VID VD; vichada`),
  CL: read(`
    16: AP XV; aricayparinacota arica
    15: TA I; tarapaca
    03: AN II; antofagasta
    05: AT III; atacama
    07: CO IV; coquimbo
    01: VS V; valparaiso quintaregion
    12: RM XIII; regionmetropolitana metropolitana santiagometropolitan metropolitanadesantiago rmsantiago regionmetropolitanadesantiago regmetropolitana
    08: LI VI; ohiggins libertador libertadorgeneralbernardoohiggins libertadorbernardoohiggins libertadorgralbernardoohiggins
    11: ML VII; maule
    18: NB XVI; nuble
    06: BI VIII; biobio
    04: AR IX; araucania laaraucania
    17: LR XIV; losrios
    14: LL X; loslagos
    02: AI XI; aysen aisen aysendelgeneralcarlosibanezdelcampo
    10: MA XII; magallanes magallanesyantarticachilena magallanesydelaantarticachilena`),
  PE: read(`
    01: AMA; amazonas
    02: ANC; ancash
    03: APU; apurimac
    04: ARE AQP; arequipa
    05: AYA; ayacucho
    06: CAJ; cajamarca
    07: CAL; callao elcallao provinciaconstitucionaldelcallao
    08: CUS CUZ; cusco cuzco
    09: HUV; huancavelica
    10: HUC; huanuco
    11: ICA; ica
    12: JUN; junin
    13: LAL; lalibertad
    14: LAM; lambayeque
    15: LIM; lima
    LMA: LMA; limametropolitana
    16: LOR; loreto
    17: MDD; madrededios
    18: MOQ; moquegua
    19: PAS; pasco
    20: PIU; piura
    21: PUN; puno
    22: SAM; sanmartin
    23: TAC; tacna
    24: TUM; tumbes
    25: UCA; ucayali`),
  VE: read(`
    01: Z AMA; amazonas
    02: B ANZ; anzoategui
    03: C APU; apure
    04: D ARA; aragua
    05: E BAR; barinas
    06: F BOL; bolivar
    07: G CAR; carabobo
    08: H COJ; cojedes
    09: Y DAM; deltaamacuro
    25: A DC DF CCS; distritocapital distritofederal dttocapital dttofederal
    11: I FAL; falcon
    12: J GUA; guarico
    13: K LAR; lara
    14: L MER; merida
    15: M MIR; miranda bolivarianodemiranda
    16: N MON; monagas
    17: O NES; nuevaesparta nvaesparta margarita islademargarita
    18: P POR; portuguesa
    19: R SUC; sucre
    20: S TAC; tachira
    21: T TRU; trujillo
    22: U YAR; yaracuy
    23: V ZUL; zulia
    26: X VAR LG; vargas laguaira`),
  EC: read(`
    01: W; galapagos islasgalapagos
    02: A; azuay
    03: B; bolivar
    04: F; canar
    05: C; carchi
    06: H; chimborazo
    07: X; cotopaxi
    08: O; eloro
    09: E; esmeraldas
    10: G; guayas
    11: I; imbabura
    12: L; loja
    13: R; losrios
    14: M; manabi
    15: S; moronasantiago
    17: Y; pastaza
    18: P; pichincha
    19: T; tungurahua
    20: Z; zamorachinchipe
    22: U; sucumbios
    23: N; napo
    24: D; orellana
    25: SE; santaelena
    26: SD; santodomingodelostsachilas santodomingo tsachilas`),
  BO: read(`
    01: CH; chuquisaca
    02: CB CBBA; cochabamba cbba
    03: BE; beni elbeni
    04: LP LPZ; lapaz
    05: OR; oruro
    06: PD PA; pando
    07: PT PO; potosi
    08: SC SCZ; santacruz scz
    09: TJ TA; tarija`),
  NI: read(`
    17: RAAN RACCN AN; raan raccn atlanticonorte costacaribenorte regionautonomadelatlanticonorte ran regionautonomadelacostacaribenorte
    18: RAAS RACCS AS; raas raccs atlanticosur costacaribesur regionautonomadelatlanticosur ras regionautonomadelacostacaribesur`),
  CR: read(`
    01: A; alajuela
    02: C; cartago
    03: G GTE; guanacaste gte
    04: H; heredia
    06: L; limon
    07: P; puntarenas
    08: SJ; sanjose`),
  PA: read(`
    08: PMA; panama
    13: PO; panamaoeste
    12: NB; ngobebugle comarcangobebugle ngabebugle
    09: KY; gunayala kunayala sanblas comarcadesanblas
    11: EM; embera emberawounaan`),
  DO: read(`
    34: DN; distritonacional nacional
    19: ; hermanasmirabal salcedo
    37: SD; santodomingo`),
  CU: read(`
    02: LH HAB; lahabana habana ciudaddelahabana ciudadhabana havana
    AR: ART; artemisa
    MA: MAY; mayabeque
    03: ; isladelajuventud isladepinos`),
  ES: read(`
    51: AN; andalucia andalusia
    52: AR; aragon
    34: AS O; asturias principadodeasturias asturies oviedo
    07: IB PM BA; illesbalears islasbaleares baleares balears balearicislands
    53: CN; canarias islascanarias canaryislands
    39: CB S; cantabria santander
    55: CL CYL; castillayleon castillaleon castilleandleon cyl castileandleon
    54: CM CLM; castillalamancha clm castilelamancha
    56: CT CAT; cataluna catalunya catalonia catalogne
    57: EX; extremadura
    58: GA; galicia galiza
    27: ; lariojacomunidad
    29: MD M; madrid comunidaddemadrid
    31: MC MU; murcia regiondemurcia
    32: NC NA; navarra navarre nafarroa
    59: PV EUS; paisvasco euskadi basquecountry euskalherria
    60: VC CV; comunidadvalenciana comunitatvalenciana valenciana valenciancommunity paisvalencia paisvalenciano
    CE: CE; ceuta
    ML: ML; melilla`),
  PT: read(`
    02: ; aveiro
    03: ; beja
    04: ; braga
    05: ; braganca
    06: CB; castelobranco
    07: ; coimbra
    08: ; evora
    09: ; faro algarve
    10: ; madeira ilhadamadeira regiaoautonomadamadeira
    11: ; guarda
    13: ; leiria
    14: LX; lisboa lisbon
    16: ; portalegre
    17: ; porto oporto
    18: ; santarem
    19: ; setubal
    20: ; vianadocastelo
    21: ; vilareal
    22: ; viseu
    23: ; acores azores regiaoautonomadosacores`),
}

/** Spain's provinces as people write them, with their letters on old car plates and in the postal lists, by GeoNames' admin2 code and first two digits of the postcode. */
export const SPANISH_PROVINCES = `
VI 01 alava araba arabaalava|AB 02 albacete|A 03 alicante alacant|AL 04 almeria|AV 05 avila|BA 06 badajoz|PM 07 baleares|B 08 barcelona bcn|BU 09 burgos|CC 10 caceres|CA 11 cadiz|CS 12 castellon castello castellondelaplana|
CR 13 ciudadreal cdadreal|CO 14 cordoba|C 15 lacoruna acoruna coruna|CU 16 cuenca|GI 17 gerona girona|GR 18 granada|GU 19 guadalajara|SS 20 guipuzcoa gipuzkoa|H 21 huelva|HU 22 huesca|J 23 jaen|LE 24 leon|L 25 lerida lleida|
LO 26 larioja logrono|LU 27 lugo|M 28 madrid|MA 29 malaga|MU 30 murcia|NA 31 navarra nafarroa|OR 32 orense ourense|O 33 asturias|P 34 palencia|GC 35 laspalmas laspalmasdegrancanaria grancanaria|PO 36 pontevedra|SA 37 salamanca|
TF 38 santacruzdetenerife stacruzdetenerife tenerife sctenerife|S 39 cantabria|SG 40 segovia|SE 41 sevilla seville|SO 42 soria|T 43 tarragona|TE 44 teruel|TO 45 toledo|V 46 valencia|VA 47 valladolid|BI 48 vizcaya bizkaia biscay|
ZA 49 zamora|Z 50 zaragoza saragossa|CE 51 ceuta|ML 52 melilla`

/** Names of the country itself, so that "México" behind a comma is read as the country unless something says it's the state. */
export const COUNTRY_NAMES: Record<string, string> = {
  MX: "mexico mejico mex mx mexique estadosunidosmexicanos republicamexicana", BR: "brasil brazil bra br bresil brasilien", AR: "argentina arg ar republicaargentina", CO: "colombia col republicadecolombia", CL: "chile chl republicadechile", PE: "peru per republicadelperu",
  VE: "venezuela ven ve republicabolivarianadevenezuela", EC: "ecuador ecu ec", BO: "bolivia bol bo", PY: "paraguay par py paraguai", UY: "uruguay uru uy uruguai rou", GT: "guatemala gua gt guate guatemalaca", HN: "honduras hn hon honduras ca", SV: "elsalvador es sv salvador", NI: "nicaragua nic ni",
  CR: "costarica cr crc", PA: "panama pan pa pty", BZ: "belize belice bz", CU: "cuba cub cu", DO: "republicadominicana repdominicana dominicanrepublic repdom rd do", HT: "haiti ayiti ht", PR: "puertorico pr usa", JM: "jamaica jm ja jamaicawi", TT: "trinidadandtobago trinidadtobago trinidad tt trinidadytobago",
  BB: "barbados bb bds", BS: "bahamas thebahamas bs", LC: "saintlucia stlucia santalucia lc", VC: "saintvincentandthegrenadines stvincentandthegrenadines svg stvincent vc saintvincent", GD: "grenada gd granada", DM: "dominica dm commonwealthofdominica", KN: "saintkittsandnevis stkittsandnevis stkittsnevis stkitts kn skn", AG: "antiguaandbarbuda antiguabarbuda antigua ag",
  GY: "guyana gy", SR: "suriname surinam sr", GF: "frenchguiana guyane guyanefrancaise guayanafrancesa gf france", GP: "guadeloupe guadalupe gp gwada france", MQ: "martinique martinica mq france", AW: "aruba aw", CW: "curacao cw", ES: "espana spain es esp espanya espagne espainia spanien", PT: "portugal pt prt por",
  VG: "britishvirginislands bvi", VI: "usvirginislands usvi virginislands usa", AI: "anguilla", MS: "montserrat", TC: "turksandcaicosislands turksandcaicos tci", KY: "caymanislands cayman", BM: "bermuda", SX: "sintmaarten stmaarten", BL: "saintbarthelemy stbarth stbarts", MF: "saintmartin stmartin", BQ: "bonaire caribbeannetherlands", FK: "falklandislands falklands islasmalvinas malvinas",
}

/**
 * Short names, nicknames and airport codes that people write for large cities, which GeoNames lacks or the builder leaves out as too short.
 * One city a line: ISO code, GeoNames' name, then the other names.
 */
const TEXT = `
MX|Mexico City|Ciudad de México, CDMX, México DF, México D.F., Mexico DF, D.F., Cd. de México
MX|Guadalajara|GDL, Guanatos
MX|Monterrey|MTY, Mty NL
MX|Puebla|Puebla de los Ángeles, Heroica Puebla de Zaragoza, PBC
MX|Tijuana|TIJ, TJ
MX|Ciudad Juárez|CDJ, CJS, Cd. Juárez, Juaritos
MX|León de los Aldama|León, BJX, León Gto
MX|Santiago de Querétaro|Querétaro, QRO
MX|San Luis Potosí|SLP
MX|Cancún|CUN
MX|Puerto Vallarta|PVR, Vallarta
MX|San José del Cabo|Los Cabos, SJD
MX|Cabo San Lucas|Los Cabos, Cabo
MX|Oaxaca|OAX, Oaxaca de Juárez
MX|Ecatepec de Morelos|Ecatepec
MX|Ciudad Nezahualcoyotl|Neza, Nezahualcóyotl, Nezayork
MX|Naucalpan de Juárez|Naucalpan
MX|Tlaquepaque|San Pedro Tlaquepaque
MX|Tuxtla|Tuxtla Gutiérrez, TGZ
MX|San Cristóbal de las Casas|San Cristóbal, Sancris, SCLC
MX|Heroica Matamoros|Matamoros
MX|Xalapa de Enríquez|Xalapa, Jalapa
MX|Villahermosa|VSA
MX|Culiacán|CUL
MX|Hermosillo|HMO
MX|Mazatlán|MZT
MX|Aguascalientes|AGS
MX|Torreón|TRC, La Laguna
MX|Pachuca de Soto|Pachuca
MX|Cuernavaca|Cuerna
MX|Ciudad Obregón|Obregón
MX|Isla Holbox|Holbox
BR|São Paulo|Sampa, São Paulo capital, S. Paulo
BR|Rio de Janeiro|Rio, RIO
BR|Belo Horizonte|BH, Belô, BHZ, B. Horizonte, Beagá
BR|Brasília|BSB, Brasília DF
BR|Porto Alegre|POA, P. Alegre
BR|Curitiba|CWB, CTBA
BR|Florianópolis|Floripa, FLN
BR|Salvador|SSA, Salvador da Bahia
BR|Fortaleza|Fortal
BR|Belém|Belém do Pará
BR|Goiânia|GYN
BR|Vitória|VIX
BR|Cuiabá|CGB
BR|Campo Grande|CGR
BR|João Pessoa|JPA, Jampa
BR|Maceió|MCZ
BR|Aracaju|AJU
BR|São Luís|SLZ, São Luís do Maranhão, São Luiz
BR|Campinas|CPS
BR|São José dos Campos|SJC, S. J. dos Campos, SJCampos, São José
BR|São José do Rio Preto|SJRP, Rio Preto, S. J. do Rio Preto
BR|São Bernardo do Campo|SBC, S. Bernardo, São Bernardo
BR|São Caetano do Sul|SCS, São Caetano
BR|Santo André|S. André
BR|Ribeirão Preto|Ribeirão
BR|Juiz de Fora|JF
BR|Foz do Iguaçu|Foz, IGU
BR|Balneário Camboriú|BC, Balneário
BR|Uberlândia|UDI
AR|Buenos Aires|CABA, Capital Federal, Cap. Fed., Bs. As., Bs As, BsAs, BUE, Baires, Ciudad Autónoma de Buenos Aires, Ciudad de Buenos Aires
AR|Córdoba|CBA, Cba. Capital, Córdoba Capital
AR|Rosario|ROS
AR|Mendoza|Mza, Mza., Mendoza Capital, MDZ
AR|San Miguel de Tucumán|Tucumán, S. M. de Tucumán, SMT
AR|Mar del Plata|MDQ, Mardel, MdP
AR|San Carlos de Bariloche|Bariloche, S. C. de Bariloche, BRC, San Carlos de Bche
AR|San Salvador de Jujuy|S. S. de Jujuy, Jujuy, JUJ
AR|Catamarca|San Fernando del Valle de Catamarca, S. F. del V. de Catamarca, SFVC
AR|Santiago del Estero|Sgo. del Estero, SDE
AR|Santa Fe|Santa Fe Capital, Santa Fe de la Vera Cruz, SFN
AR|Neuquén|NQN
AR|Comodoro Rivadavia|Comodoro, CRD
AR|Bahía Blanca|BHI, B. Blanca
AR|Presidencia Roque Sáenz Peña|Sáenz Peña
AR|Concepción del Uruguay|C. del Uruguay
AR|San Nicolás de los Arroyos|San Nicolás
AR|Ushuaia|USH
AR|El Calafate|Calafate, FTE
AR|San Martín de los Andes|SMA, SMAndes
CO|Bogotá|Bogotá D.C., Bogotá DC, Santafé de Bogotá, Santa Fe de Bogotá, BOG, Btá
CO|Medellín|MDE, Medallo
CO|Cali|CLO, Santiago de Cali
CO|Barranquilla|BAQ, Quilla, B/quilla
CO|Cartagena|CTG, Cartagena de Indias
CO|Bucaramanga|BGA, B/manga
CO|Cúcuta|San José de Cúcuta, CUC
CO|Villavicencio|Villavo, V/cio
CO|Santa Marta|SMR
CO|Pasto|San Juan de Pasto
CL|Santiago|Santiago de Chile, Stgo, Stgo., SCL
CL|Viña del Mar|Viña, V. del Mar
CL|Valparaíso|Valpo
CL|Concepción|Conce, CCP
CL|Antofagasta|Antofa, ANF
CL|Puerto Montt|PMC, Pto Montt
CL|Punta Arenas|PUQ, Pta. Arenas
CL|San Pedro de Atacama|San Pedro, SPA
PE|Lima|LIM, Lima Metropolitana, Cercado de Lima
PE|Arequipa|AQP
PE|Cusco|CUZ, Cuzco, Qosqo
PE|San Juan de Lurigancho|SJL
PE|San Juan de Miraflores|SJM
PE|San Martín de Porres|SMP
PE|Villa María del Triunfo|VMT
PE|Villa El Salvador|VES
PE|Machupicchu|Machu Picchu, Aguas Calientes, Machu Picchu Pueblo
VE|Caracas|CCS, Santiago de León de Caracas
VE|Maracaibo|Mcbo, Mcbo.
VE|Valencia|VLN
VE|Barquisimeto|BRM, Bqto
VE|Ciudad Guayana|Puerto Ordaz, Pto Ordaz, PZO, San Félix
VE|Puerto La Cruz|Pto La Cruz
EC|Quito|UIO, San Francisco de Quito
EC|Guayaquil|GYE, Santiago de Guayaquil
EC|Santo Domingo de los Colorados|Santo Domingo, Sto. Domingo, Santo Domingo de los Tsáchilas
EC|Portoviejo|San Gregorio de Portoviejo
BO|La Paz|LPB, Nuestra Señora de La Paz, Chuquiago
BO|Santa Cruz de la Sierra|Santa Cruz, SCZ, SRZ, Santa Cruz Bolivia
BO|Cochabamba|CBBA, CBB, Cocha
BO|Sucre|SRE
PY|Asunción|ASU, Nuestra Señora de la Asunción
PY|Ciudad del Este|CDE, C. del Este
PY|Pedro Juan Caballero|PJC
PY|San Lorenzo|S. Lorenzo
UY|Montevideo|MVD, Mvdeo, Mdeo, Mdeo.
UY|Punta del Este|PDP
UY|Colonia del Sacramento|Colonia
GT|Guatemala City|Ciudad de Guatemala, Guate, Guatemala, Nueva Guatemala de la Asunción, Guatemala Ciudad
GT|Quetzaltenango|Xela, Xelajú
GT|Antigua Guatemala|Antigua, La Antigua
HN|Tegucigalpa|TGU, Tegus, Distrito Central, Comayagüela
HN|San Pedro Sula|SPS, SAP
SV|Santa Tecla|Nueva San Salvador
NI|Managua|MGA
CR|San José|SJO, San José CR, Chepe
PA|Panama City|Ciudad de Panamá, Panama City, PTY, Panamá City
CU|Havana|La Habana, HAV, Habana, Ciudad de La Habana
CU|Santiago de Cuba|Stgo de Cuba, SCU
DO|Santo Domingo|Santo Domingo de Guzmán, SDQ, Sto. Dgo., Santo Domingo D.N.
DO|Santiago de los Caballeros|Santiago, Stgo, STI
DO|Punta Cana|PUJ, Bávaro
HT|Port-au-Prince|Pòtoprens, Potoprens, PAP, P-au-P
HT|Cap-Haïtien|Le Cap, Okap, Kap Ayisyen, Cap-Haitien
PR|San Juan|SJU, San Juan PR, Viejo San Juan
JM|Montego Bay|MoBay, MBJ, Mo Bay
JM|Ocho Rios|Ochi
JM|Spanish Town|Spain Town
TT|Port of Spain|Port-of-Spain, P.O.S.
BB|Bridgetown|B'town, BGI
BS|Nassau|NAS
AW|Oranjestad|AUA
SR|Paramaribo|PBM, Par'bo
GY|Georgetown|G/town
BZ|Belize City|BZE
BZ|San Ignacio|Cayo, San Ignacio Cayo
GP|Pointe-à-Pitre|PTP, P-à-P
MQ|Fort-de-France|FDF
ES|Madrid|Madrid capital
ES|Barcelona|BCN, Barna
ES|Valencia|València, VLC
ES|Sevilla|SVQ, Seville
ES|Zaragoza|ZGZ, ZAZ, Saragossa
ES|Las Palmas de Gran Canaria|Las Palmas, Las Palmas de G.C., Las Palmas G.C., LPGC, LPA
ES|Santa Cruz de Tenerife|S/C de Tenerife, SC de Tenerife, S.C. Tenerife, Sta. Cruz de Tfe
ES|Palma|Palma de Mallorca, Palma de Mca., PMI
ES|Donostia / San Sebastián|San Sebastián, Donostia, Donosti, San Sebastián-Donostia, Donostia-San Sebastián
ES|Gasteiz / Vitoria|Vitoria-Gasteiz, Vitoria, Gasteiz
ES|A Coruña|La Coruña, Coruña
ES|Santiago de Compostela|Santiago, SCQ
ES|L'Hospitalet de Llobregat|Hospitalet, L'Hospitalet
ES|Jerez de la Frontera|Jerez, XRY
ES|Alcalá de Henares|Alcalá
ES|Castelló de la Plana|Castellón de la Plana, Castellón, Castelló
ES|Málaga|AGP
PT|Lisbon|Lisboa, LX, Lx
PT|Porto|OPO, Oporto
PT|Vila Nova de Gaia|V. N. de Gaia, Gaia, VN Gaia, V.N. Gaia
PT|Vila Nova de Famalicão|V. N. de Famalicão, Famalicão, VN Famalicão
PT|Ponta Delgada|PDL
PT|Funchal|FNC
PT|Viana do Castelo|Viana
PT|Caldas da Rainha|Caldas
`
export const ALSO = new Map(TEXT.trim().split("\n").map((line) => { const [country, name, others] = line.split("|"); return [`${country}|${name}`, others.split(", ")] as const }))

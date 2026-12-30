// Postal abbreviations disappear in datasets that store numeric admin IDs.
// Scope them to their country, since e.g. WA and PA have multiple meanings.
export const adminCodes = {
  BR: "acre ac alagoas al amapa ap amazonas am bahia ba ceara ce federaldistrict df espiritosanto es goias go maranhao ma matogrosso mt matogrossodosul ms minasgerais mg para pa paraiba pb parana pr pernambuco pe piaui pi riodejaneiro rj riograndedonorte rn riograndedosul rs rondonia ro roraima rr santacatarina sc saopaulo sp sergipe se tocantins to",
  IN: "andhrapradesh ap assam as bihar br chhattisgarh cg delhi dl goa ga gujarat gj haryana hr himachalpradesh hp jammuandkashmir jk jharkhand jh karnataka ka kerala kl madhyapradesh mp maharashtra mh manipur mn meghalaya ml mizoram mz nagaland nl odisha od punjab pb rajasthan rj sikkim sk tamilnadu tn telangana ts tripura tr uttarpradesh up uttarakhand uk westbengal wb",
  MX: "mexicocity cdmx bajacalifornia bc chihuahua chih guanajuato gto jalisco jal mexico mex nuevoleon nl puebla pue queretaro qro sinaloa sin sonora son tabasco tab veracruz ver yucatan yuc zacatecas zac",
}
for (const cc in adminCodes) {
  const pairs = adminCodes[cc].split(" ")
  const codes = new Map()
  for (let i = 0; i < pairs.length; i += 2) codes.set(pairs[i], pairs[i + 1])
  adminCodes[cc] = codes
}

// Local administrative names absent from the English region labels.
export const localRegions = {
  DE: {
    bavaria: "bayern",
    northrhinewestphalia: "nordrheinwestfalen",
    hesse: "hessen",
    saxony: "sachsen",
    lowersaxony: "niedersachsen",
    saxonyanhalt: "sachsenanhalt",
    thuringia: "thuringen",
  },
  CL: { loslagosregion: "lagos", santiagometropolitan: "santiago" },
  IT: { piedmont: "piemonte", tuscany: "toscana", lombardy: "lombardia", sicily: "sicilia" },
}

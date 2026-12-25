import { fold } from "../../table/src/text.ts"
import { STREET } from "../../table/src/words.ts"

/** The main town for each pair of leading digits, from 00. The training data has no postcodes, so these are written from general knowledge. */
const TOWNS = {
  FR: ",Bourg-en-Bresse,Laon,Moulins,Digne-les-Bains,Gap,Nice,Privas,Charleville-Mézières,Foix,Troyes,Carcassonne,Rodez,Marseille,Caen,Aurillac,Angoulême,La Rochelle,Bourges,Tulle,Ajaccio,Dijon,Saint-Brieuc,Guéret,Périgueux,Besançon,Valence,Évreux,Chartres,Quimper,Nîmes,Toulouse,Auch,Bordeaux,Montpellier,Rennes,Châteauroux,Tours,Grenoble,Lons-le-Saunier,Mont-de-Marsan,Blois,Saint-Étienne,Le Puy-en-Velay,Nantes,Orléans,Cahors,Agen,Mende,Angers,Saint-Lô,Châlons-en-Champagne,Chaumont,Laval,Nancy,Bar-le-Duc,Vannes,Metz,Nevers,Lille,Beauvais,Alençon,Arras,Clermont-Ferrand,Pau,Tarbes,Perpignan,Strasbourg,Colmar,Lyon,Vesoul,Mâcon,Le Mans,Chambéry,Annecy,Paris,Rouen,Melun,Versailles,Niort,Amiens,Albi,Montauban,Toulon,Avignon,La Roche-sur-Yon,Poitiers,Limoges,Épinal,Auxerre,Belfort,Évry,Nanterre,Bobigny,Créteil,Cergy",
  IT: "Roma,Viterbo,Rieti,Frosinone,Latina,Terni,Perugia,Sassari,Nuoro,Cagliari,Torino,Aosta,Cuneo,Vercelli,Asti,Alessandria,Genova,Savona,Imperia,La Spezia,Milano,Varese,Como,Lecco,Bergamo,Brescia,Cremona,Pavia,Novara,Piacenza,Venezia,Treviso,Belluno,Udine,Trieste,Padova,Vicenza,Verona,Trento,Bolzano,Bologna,Modena,Reggio Emilia,Parma,Ferrara,Rovigo,Mantova,Rimini,Ravenna,,Firenze,Pistoia,Arezzo,Siena,Massa,Lucca,Pisa,Livorno,Grosseto,Prato,Ancona,Pesaro,Macerata,Ascoli Piceno,Teramo,Pescara,Chieti,L'Aquila,,,Bari,Foggia,Brindisi,Lecce,Taranto,Matera,Barletta,,,,Napoli,Caserta,Benevento,Avellino,Salerno,Potenza,Campobasso,Cosenza,Catanzaro,Reggio Calabria,Palermo,Trapani,Agrigento,Caltanissetta,Enna,Catania,Siracusa,Ragusa,Messina",
}

/** What a street address with a postcode is near, when its street word is French or Italian: "28 rue de Lille, 75007" is in Paris. */
export function postalTown(text: string): { country: string; town: string } | undefined {
  const code = text.match(/(?<!\d)\d{5}(?!\d)/)?.[0]
  if (!code) return
  const words = fold(text).split(/[^a-z]+/)
  for (const [country, towns] of Object.entries(TOWNS)) {
    const town = towns.split(",")[+code.slice(0, 2)]
    if (town && words.some((word) => STREET.get(word)?.has(country))) return { country, town: `${town}, ${country === "FR" ? "France" : "Italia"}` }
  }
}

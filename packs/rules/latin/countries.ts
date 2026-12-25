/** The countries of this group. */
export const OWN = "MX BR AR CO CL PE VE EC BO PY UY GT HN SV NI CR PA BZ CU DO HT PR JM TT BB BS LC VC GD DM KN AG GY SR GF GP MQ AW CW ES PT VG VI AI MS TC KY BM SX BL MF BQ FK".split(" ")
/** Where Portuguese is written. Spanish is, or was, everywhere else except in ENGLISH, FRENCH and DUTCH. */
export const PORTUGUESE = new Set(["BR", "PT"])
export const ENGLISH = new Set("BZ JM TT BB BS LC VC GD DM KN AG GY VG VI AI MS TC KY BM FK".split(" "))
export const FRENCH = new Set(["HT", "GF", "GP", "MQ", "BL", "MF"])
export const DUTCH = new Set(["SR", "AW", "CW", "SX", "BQ"])

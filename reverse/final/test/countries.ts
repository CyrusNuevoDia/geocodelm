// The regions the owner asked for, and which of GeoNames' admin levels is the municipality there, deepest first.
export const GROUPS: Record<string, string[]> = {
  China: ["CN"],
  Japan: ["JP"],
  Australia: ["AU"],
  Canada: ["CA"],
  "Latin America": "MX BR AR CO PE CL VE EC GT CU BO DO HN PY NI SV CR PA UY HT PR".split(" "),
  Europe: "DE FR GB IT ES PL UA RO NL BE CZ GR PT SE HU AT CH BY BG RS DK FI SK NO IE HR MD BA AL LT SI MK LV EE CY LU MT IS XK ME".split(" "),
}
export const COUNTRIES = Object.values(GROUPS).flat()
/** These get more points. */
export const FOCUS = new Set("CN JP AU CA MX BR AR CO PE DE FR GB IT ES PL".split(" "))

/**
 * Countries missing here have no municipality in the files, or it's their region, or (Ukraine) it's written as an
 * adjective that no answer would match. There only country and region are scored by the lists.
 */
export const LEVELS: Record<string, number[]> = {
  CN: [3], JP: [3, 2], AU: [2], CA: [3, 2],
  MX: [2], BR: [2], AR: [2], CO: [2], PE: [3], CL: [3], VE: [2], EC: [2], GT: [2], CU: [2], DO: [2], HN: [2], PY: [2], NI: [2], CR: [2], PA: [2], UY: [2],
  DE: [4], FR: [4], GB: [3, 2], IT: [3], ES: [3], PL: [3], RO: [2], NL: [2], BE: [4], CZ: [3], GR: [3], PT: [2], SE: [2], AT: [3], CH: [3], BG: [2],
  RS: [3], DK: [2], FI: [3], SK: [3], NO: [2], HR: [2], AL: [2], LT: [2], LV: [2], EE: [2], LU: [2], XK: [2], CY: [2],
}

/** Countries whose big cities are made of several municipalities, none of them the whole city. */
export const METROPOLIS = new Set("AU GB CL PE GR BE".split(" "))

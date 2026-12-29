import { timezoneOf } from "./timezone.ts"

export type NearbyLandmark = {
  name: string
  kind: "sight" | "stop" | "nature" | "town" | "area"
  lat: number
  lng: number
  distanceKm: number
}

export type ReverseOptions = {
  /** BCP-47 language tag for the country name. Defaults to English. */
  language?: string
  /** Use already-loaded sights, load them on demand, or omit landmarks (default). */
  landmarks?: "none" | "loaded" | "load"
  /** Search radius in meters. Defaults to 2000. */
  radiusMeters?: number
  /** Maximum number of landmarks. Defaults to 3. */
  landmarkLimit?: number
  /** Cancels this caller's wait while the shared map keeps loading. */
  signal?: AbortSignal
}

export type Nearby = {
  name: string
  formatted: string
  region: string | null
  country: string
  timezone: string | null
  lat: number
  lng: number
  match: "inside" | "near" | "region"
  /** Great-circle distance to the centre in km, or null for regions and missing centres. */
  distanceKm: number | null
  landmarks?: NearbyLandmark[]
}

type Point = { lat: number; lng: number }
type Columns = { lats: ArrayLike<number>; lngs: ArrayLike<number> }
type Interleaved = Float64Array | Float32Array
type Hit = Point & { name: string; region: string; country: string; match: Nearby["match"] }
type ReverseMap = {
  reverse(lat: number, lng: number): Hit | null
  reverseBatch(lats: ArrayLike<number>, lngs?: ArrayLike<number>, shareInside?: boolean): (Hit | null)[]
}
type Hooks = {
  landmarks?: (country: string, lat: number, lng: number, opts: { mode: "loaded" | "load"; radiusMeters: number; limit: number }) => Promise<NearbyLandmark[] | undefined>
}

const languages = new Map<string, Intl.DisplayNames | null>()
function countryName(code: string, language = "en") {
  try {
    if (!languages.has(language)) {
      if (languages.size >= 32) languages.clear()
      const supported = Intl.DisplayNames?.supportedLocalesOf(language).length
      languages.set(language, supported ? new Intl.DisplayNames(language, { type: "region", fallback: "none" }) : null)
    }
    return languages.get(language)?.of(code) ?? code
  } catch {
    return code
  }
}

function formatter(language: string) {
  const countries = new Map<string, string>()
  const names = new Map<string, string>()
  let lastCountry: string, lastRegion: string, lastName: string
  let formatted = ""
  return (hit: Hit) => {
    const { country, region, name } = hit
    if (lastCountry === country && lastRegion === region && lastName === name) return formatted
    lastCountry = country
    lastRegion = region
    lastName = name
    const key = country + "\0" + region + "\0" + name
    const known = names.get(key)
    if (known !== undefined) {
      formatted = known
      return formatted
    }
    let land = countries.get(country)
    if (land === undefined) {
      land = countryName(country, language)
      countries.set(country, land)
    }
    formatted = [name, region !== name && region, land.toLowerCase() !== name.toLowerCase() && land].filter(Boolean).join(", ")
    if (names.size >= 4096) names.clear()
    names.set(key, formatted)
    return formatted
  }
}

const round = (x: number) => Math.round(x * 1e4) / 1e4
const radians = Math.PI / 180
function distance(lat: number, lng: number, hit: Point) {
  const dy = Math.sin(((hit.lat - lat) * radians) / 2)
  const dx = Math.sin(((hit.lng - lng) * radians) / 2)
  const a = dy * dy + Math.cos(lat * radians) * Math.cos(hit.lat * radians) * dx * dx
  return Math.round(100 * 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)))) / 100
}

const decodedCoasts = new Map<string, (Point & { name: string })[]>()
function coastalTown(hit: Hit, lat: number, lng: number) {
  const key = hit.country + "|" + hit.region
  let towns = decodedCoasts.get(key)
  if (!towns) {
    const rows = coastalTowns[key]
    if (!rows) return
    towns = rows.split("|").map(row => {
      const [lat, lng, ...name] = row.split(" ")
      return { lat: +lat, lng: +lng, name: name.join(" ") }
    })
    decodedCoasts.set(key, towns)
  }
  // Match the map's roughly 2 km allowance for a simplified shoreline.
  let best = 2
  let nearest
  for (const town of towns) {
    if (Math.abs(town.lat - lat) > 0.02) continue
    const km = distance(lat, lng, town)
    if (km < best) {
      best = km
      nearest = town
    }
  }
  if (nearest) return { ...nearest, country: hit.country, region: hit.region, match: "near" as const, distanceKm: best }
}

function validate(lat: number, lng: number) {
  if (!(typeof lat === "number" && Math.abs(lat) <= 90 && typeof lng === "number" && Math.abs(lng) <= 180))
    throw new TypeError(`reverseGeocode takes a latitude and a longitude in degrees, got ${String(lat)}, ${String(lng)}`)
}

function coordinates(points: readonly Point[] | Columns | Interleaved) {
  if (points instanceof Float64Array || points instanceof Float32Array) {
    if (points.length % 2) throw new TypeError("Expected interleaved latitude/longitude pairs")
    for (let i = 0; i < points.length; i += 2) validate(points[i], points[i + 1])
    return { lats: points, lngs: undefined, length: points.length / 2 }
  }
  if ("lats" in points) {
    const { lats, lngs } = points
    if (!lats || !lngs || !Number.isSafeInteger(lats.length) || lats.length < 0 || lats.length !== lngs.length)
      throw new TypeError("Expected equal numbers of latitudes and longitudes")
    for (let i = 0; i < lats.length; i++) validate(lats[i], lngs[i])
    return { lats, lngs, length: lats.length }
  }
  if (!Array.isArray(points)) throw new TypeError("Expected points or coordinate columns")
  const lats = new Float64Array(points.length)
  const lngs = new Float64Array(points.length)
  for (let i = 0; i < points.length; i++) {
    const { lat, lng } = points[i]
    validate(lat, lng)
    lats[i] = lat
    lngs[i] = lng
  }
  return { lats, lngs, length: points.length }
}

const abortError = () => new DOMException("Reverse geocoding aborted", "AbortError")
function check(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError()
}

function wait<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(abortError())
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}

export function connectReverse(open: () => Promise<ReverseMap>, hooks?: Hooks) {
  let loading: Promise<ReverseMap> | undefined
  function load(signal?: AbortSignal) {
    check(signal)
    loading ??= open().catch((error) => {
      loading = undefined
      throw error
    })
    return wait(loading, signal)
  }

  async function preload({ signal }: ReverseOptions = {}): Promise<void> {
    await load(signal)
  }

  let locale: string | undefined
  let format: ReturnType<typeof formatter>
  function formatFor(language = "en") {
    if (locale !== language) {
      locale = language
      format = formatter(language)
    }
    return format
  }

  function nearby(hit: Hit, lat: number, lng: number, format: ReturnType<typeof formatter>): Nearby {
    // Missing centres are stored at 0,0 or the South Pole.
    const lost = (!hit.lat && !hit.lng) || hit.lat <= -90
    const distanceKm = lost || hit.match === "region" ? null : distance(lat, lng, hit)
    const town = distanceKm === null || distanceKm > 10 ? coastalTown(hit, lat, lng) : undefined
    const place = town ?? hit
    const { region, country } = place
    const centre = !town && lost ? { lat, lng } : place
    return {
      name: place.name,
      formatted: format(place),
      region: region || null,
      country,
      // Even points in the same region can straddle a timezone boundary.
      timezone: timezoneOf(country, lat, lng, region),
      match: place.match,
      distanceKm: town?.distanceKm ?? distanceKm,
      lat: round(centre.lat),
      lng: round(centre.lng),
    }
  }

  function addLandmarks(result: Nearby, lat: number, lng: number, options: ReverseOptions) {
    const { landmarks: mode, radiusMeters = 2000, landmarkLimit: limit = 3 } = options
    if (!hooks?.landmarks || !mode || mode === "none") return
    return hooks.landmarks(result.country, lat, lng, { mode, radiusMeters, limit }).then((landmarks) => {
      if (landmarks) result.landmarks = landmarks
    })
  }

  async function reverseGeocode(lat: number, lng: number, options: ReverseOptions = {}): Promise<Nearby | null> {
    validate(lat, lng)
    const map = await load(options.signal)
    check(options.signal)
    const hit = map.reverse(lat, lng)
    if (!hit) return null
    const result = nearby(hit, lat, lng, formatFor(options.language))
    const pending = addLandmarks(result, lat, lng, options)
    if (pending) await wait(pending, options.signal)
    return result
  }

  function reverseGeocodeBatch(points: readonly Point[], options?: ReverseOptions): Promise<(Nearby | null)[]>
  /** Columns and interleaved buffers are borrowed until the promise settles. */
  function reverseGeocodeBatch(points: Columns, options?: ReverseOptions): Promise<(Nearby | null)[]>
  function reverseGeocodeBatch(points: Interleaved, options?: ReverseOptions): Promise<(Nearby | null)[]>
  async function reverseGeocodeBatch(points: readonly Point[] | Columns | Interleaved, options: ReverseOptions = {}): Promise<(Nearby | null)[]> {
    check(options.signal)
    const { lats, lngs, length } = coordinates(points)
    if (!length) return []
    const map = await load(options.signal)
    check(options.signal)
    const hits = map.reverseBatch(lats, lngs, true)
    const results = new Array<Nearby | null>(length)
    const format = formatFor(options.language)
    let pending: Promise<void>[] | undefined
    for (let i = 0; i < length; i++) {
      const hit = hits[i]
      if (!hit) {
        results[i] = null
        continue
      }
      const lat = lngs ? lats[i] : lats[2 * i]
      const lng = lngs ? lngs[i] : lats[2 * i + 1]
      const result = nearby(hit, lat, lng, format)
      results[i] = result
      if (hooks?.landmarks) {
        const work = addLandmarks(result, lat, lng, options)
        if (work) (pending ??= []).push(work)
      }
    }
    if (pending) await wait(Promise.all(pending), options.signal)
    return results
  }

  return { reverseGeocode, reverseGeocodeBatch, preload }
}

// Generated by node packs/join/build/timezones.ts --coasts
const coastalTowns: Record<string, string> = {
  "AE|Ras Al Khaimah": "26.028 56.084 Ash Sha‘m|25.877 56.019 Ar Rams",
  "AI|": "18.172 -63.149 West End Village|18.208 -63.042 The Quarter|18.215 -63.022 Farrington|18.201 -63.09 Sandy Ground Village|18.256 -63.01 Island Harbour|18.199 -63.066 George Hill|18.233 -63 East End Village|18.176 -63.094 Blowing Point Village|18.221 -63.013 Sandy Hill",
  "AO|Benguela": "-11.962 13.764 Egito Praia",
  "AO|Cabinda": "-5.337 12.188 Malembo",
  "AO|Luanda": "-9.309 13.137 Barra do Cuanza|-8.781 13.334 Kikolo",
  "AS|Swains Island": "-11.055 -171.088 Taulaga",
  "AU|New South Wales": "-33.597 151.324 Palm Beach|-33.656 151.314 Newport|-33.713 151.297 Narrabeen|-34.063 151.15 Cronulla|-33.732 151.301 Collaroy|-34.084 151.15 Bundeena|-33.769 151.289 Curl Curl|-33.709 151.296 North Narrabeen|-33.779 151.286 Freshwater|-33.689 151.295 Warriewood|-33.648 151.312 Bilgola Plateau|-34.036 151.163 Greenhills Beach|-33.764 151.297 North Curl Curl",
  "AU|Northern Territory": "-12.359 130.878 Tiwi|-12.359 130.889 Lyons",
  "AU|Queensland": "-27.069 153.204 Woorim|-27.483 153.25 Wellington Point|-28.15 153.5 Tugun|-27.328 153.082 Shorncliffe|-27.322 153.07 Sandgate|-28.117 153.466 Palm Beach|-27.248 153.098 Margate|-27.498 153.402 Dunwich|-28.169 153.535 Coolangatta|-27.084 153.159 Bongaree|-27.128 153.052 Beachmere|-27.427 153.537 Point Lookout|-27.201 153.109 Scarborough|-19.155 146.849 Magnetic Island|-27.256 153.104 Woody Point|-27.207 153.101 Newport|-19.016 146.408 Balgal Beach|-19.191 146.677 Bushland Beach|-19.118 146.86 Horseshoe Bay|-19.158 146.85 Nelly Bay|-27.084 153.132 Sandstone Point|-27.574 153.33 Coochiemudlo Island|-27.22 153.388 Moreton Island",
  "AU|South Australia": "-34.839 138.482 Semaphore|-35.19 138.476 Seaford|-35.262 138.464 Port Willunga|-35.148 138.471 Port Noarlunga|-35.194 138.476 Moana|-34.826 138.486 Largs Bay|-35.226 138.48 Maslin Beach|-35.339 138.447 Sellicks Beach|-34.886 138.486 Tennyson|-34.84 138.489 Exeter|-35.119 138.473 O'Sullivan Beach|-34.798 138.498 Osborne|-34.788 138.492 North Haven|-34.873 138.495 West Lakes|-34.804 138.496 Taperoo|-35.278 138.458 Aldinga Beach|-34.821 138.492 Largs North|-35.139 138.472 Christies Beach|-35.193 138.482 Seaford Rise|-34.851 138.479 Semaphore Park|-34.86 138.49 West Lakes Shore|-35.174 138.469 Port Noarlunga South|-34.849 138.491 Ethelton|-34.844 138.49 Glanville|-34.85 138.479 Semaphore South|-34.844 138.494 New Port",
  "AU|Tasmania": "-43.003 147.317 Blackmans Bay|-42.886 147.669 Primrose Sands",
  "AU|Victoria": "-37.947 144.717 Werribee South|-38.34 144.741 Sorrento|-38.426 145.047 Shoreham|-37.952 145.011 Sandringham|-38.171 144.718 Saint Leonards|-38.355 144.907 Rosebud|-38.267 145.017 Mount Martha|-38.183 145.083 Mount Eliza|-38.218 145.039 Mornington|-37.95 145 Hampton|-38.334 144.965 Dromana|-38.083 145.133 Carrum|-37.906 145.003 Brighton|-37.985 145.034 Beaumaris|-38.065 145.123 Bonbeach|-38.35 144.928 McCrae|-37.907 145.005 North Brighton|-38.361 144.78 Blairgowrie|-37.974 145.016 Black Rock|-38.414 144.824 Saint Andrews Beach|-38.378 144.85 Tootgarook|-38.364 144.877 Rosebud West|-38.367 144.879 Capel Sound",
  "AU|Western Australia": "-31.547 115.632 Yanchep|-31.5 115.587 Two Rocks|-32.632 115.629 Dawesville|-32.682 115.623 Bouvard|-32.444 115.757 Singleton|-31.63 115.686 Alkimos|-31.649 115.695 Jindalee",
  "BB|Saint Philip": "13.105 -59.449 Crane",
  "BJ|Mono": "6.246 1.676 Agoué",
  "BQ|": "17.643 -63.226 Upper Hell's Gate|17.627 -63.25 The Bottom|17.483 -62.986 Oranjestad|17.491 -62.981 Golden Rock",
  "BR|Bahia": "-12.106 -37.694 Praia do Baixio",
  "BR|Rio de Janeiro": "-22.979 -43.698 Sepetiba|-22.79 -43.172 Freguesia",
  "BS|Acklins": "22.544 -73.878 Masons Bay",
  "BS|Berry Islands": "25.752 -77.869 Bullocks Harbour",
  "BS|Bimini": "25.728 -79.297 Alice Town",
  "BS|Cat Island": "24.622 -75.672 Arthur’s Town",
  "BS|Central Eleuthera": "25.167 -76.233 Governor’s Harbour",
  "BS|East Grand Bahama": "26.627 -78.282 High Rock",
  "BS|Long Island": "23.1 -74.983 Clarence Town",
  "BS|Mangrove Cay": "24.26 -77.663 Mangrove Cay",
  "BS|Mayaguana": "22.367 -72.967 Abraham’s Bay",
  "BS|Moore’s Island": "26.317 -77.567 Hard Bargain",
  "BS|North Abaco": "26.677 -77.286 Treasure Cay",
  "BS|North Andros": "24.705 -77.769 Andros Town",
  "BS|Ragged Island": "22.191 -75.726 Duncan Town",
  "BS|Rum Cay": "23.65 -74.842 Port Nelson",
  "BS|San Salvador": "24.052 -74.531 Cockburn Town",
  "BS|South Abaco": "26.021 -77.39 Sandy Point",
  "BS|South Andros": "24.027 -77.533 Kemps Bay",
  "BS|South Eleuthera": "24.779 -76.277 Freetown",
  "BZ|Belize District": "17.737 -88.028 Caye Caulker",
  "BZ|Corozal District": "18.353 -88.145 Sarteneja",
  "BZ|Stann Creek": "16.863 -88.284 Hopkins",
  "CA|British Columbia": "49.445 -124.689 Bowser|49.366 -124.519 Dashwood|49.341 -124.355 French Creek|50.101 -125.213 Heriot Bay|49.534 -124.669 Hornby Island|49.867 -125.133 Oyster River|53.266 -131.991 Skidegate|48.942 -125.546 Ucluelet",
  "CA|New Brunswick": "45.183 -66.156 Lorneville",
  "CA|Newfoundland and Labrador": "48.228 -58.842 Bay St. George South",
  "CA|Northwest Territories": "61.033 -123.386 Nahanni Butte|64.112 -117.353 Gamèti",
  "CA|Nova Scotia": "46.633 -61.015 Chéticamp|45.994 -64.009 Tidnish",
  "CA|Nunavut": "69.115 -105.055 Cambridge Bay",
  "CA|Quebec": "48.161 -65.858 New-Richmond|48.941 -68.646 Betsiamites|48.375 -68.694 Le Bic",
  "CC|": "-12.157 96.823 West Island",
  "CI|Bas-Sassandra District": "4.369 -7.455 Soublaké|4.451 -7.308 Grand Tabu|4.78 -6.509 Popogo|4.805 -6.445 Monogaga|4.559 -7.028 Half Berebi|4.815 -6.419 Madié|4.814 -6.427 Doulayéko|4.996 -5.974 Dabégo|4.405 -7.376 Boké|4.651 -6.924 Grand Berebi|4.68 -6.843 Takoro|4.601 -6.982 Badiké|4.489 -7.243 Boubélé|4.68 -6.831 Ménolé",
  "CI|Comoé District": "5.169 -3.55 Moamé|5.153 -3.43 Ebotiam",
  "CI|Lagunes District": "5.118 -5.279 Zagbalédé|5.153 -4.792 Toukouzou|5.216 -4.277 Sassako-Bégniny|5.12 -5.258 Kokou|5.124 -5.347 Ebounou|5.188 -4.548 Adjué|5.168 -4.699 Adessé|5.221 -4.233 Wah",
  "CL|Region of Magallanes": "-53.64 -69.647 Cámeron",
  "CL|Tarapacá": "-20.705 -70.189 Chanavayita",
  "CN|Fujian": "24.336 118.145 Wuyucun|24.569 118.191 Liuwudiancun|24.544 118.328 Dadeng|24.541 118.229 Aotoucun|24.582 118.66 Kerencun|24.596 118.554 Wubao|25.64 119.686 Dalian|26.504 120.048 Haidao|25.651 119.768 Baiqing",
  "CN|Guangdong": "22.673 115.567 Zhelang|22.79 115.239 Magong|20.28 110.229 Hai’an|23.231 116.776 Guang’ao|21.739 112.217 Dongping|21.265 109.781 Caotan|21.49 111.219 Bohe|22.838 115.568 Dahu|22.945 116.434 Qianzhan|20.513 110.503 Xiayang|22.566 113.847 Pingzhou|22.605 113.825 Baochuang Estate",
  "CN|Guangxi": "21.575 108.479 Qisha|21.519 109.656 Shatian",
  "CN|Hainan": "18.511 108.689 Yinggehai|19.893 109.525 Xinying|18.852 108.64 Gancheng|19.331 108.676 Changhua|19.16 110.581 Bo'ao|19.939 109.535 Tiaolou",
  "CN|Shandong": "37.915 120.732 Nanchangshan",
  "CN|Zhejiang": "30.165 121.952 Mamu|30.682 121.224 Quantang|28.108 121.366 Jishan|29.191 121.638 Minggang",
  "CO|Bolívar": "9.786 -75.859 Santa Cruz del Islote",
  "CO|Chocó": "8.638 -77.346 Capurganá",
  "CO|Córdoba": "9.403 -75.68 Coveñas",
  "CU|Havana": "23.175 -82.207 Tarará|23.168 -82.137 Guanabo",
  "CU|Villa Clara Province": "22.939 -80.012 Isabela de Sagua",
  "CV|Brava": "14.887 -24.681 Furna|14.882 -24.699 Lem Rural",
  "CV|Paul": "17.15 -25.02 Pombas|17.12 -24.986 Janela|17.143 -25.024 Eito",
  "CV|Porto Novo": "16.959 -25.31 Tarrafal de Monte Trigo",
  "CV|Ribeira Grande": "17.183 -25.065 Ribeira Grande|17.202 -25.092 Ponta do Sol",
  "CV|Santa Catarina do Fogo": "14.891 -24.293 Cova Figueira",
  "CV|São Filipe": "15.013 -24.429 São Jorge|14.999 -24.444 Galinheiros|15.016 -24.409 Campanas de Baixo",
  "CV|São Vicente": "16.852 -24.867 Calhau",
  "CW|": "12.37 -69.154 Sabana Westpunt",
  "CX|Shire of Christmas Island": "-10.422 105.679 Flying Fish Cove",
  "CY|Pafos": "35.034 32.425 Pólis",
  "DE|Schleswig-Holstein": "53.963 10.871 Travemünde",
  "DJ|Arta": "11.461 43.253 Loyada",
  "DJ|Obock": "12.387 43.335 Khôr Angar",
  "DK|": "55.32 15.187 Christiansø",
  "DK|Capital Region": "55.247 14.841 Tejn|55.136 15.141 Svaneke|55.026 15.117 Snogebæk|55.061 15.131 Nexø|55.182 14.711 Hasle|55.276 14.802 Allinge",
  "DK|Central Jutland": "56.698 8.212 Thyborøn|55.709 10.017 Juelsminde",
  "DK|North Denmark": "57.208 10.487 Voerså|57.721 10.584 Skagen|56.951 8.375 Nørre Vorupør|57.37 9.715 Løkken|56.962 9.258 Løgstør|57.041 8.491 Klitmøller|57.588 9.959 Hirtshals|57.115 8.617 Hanstholm|56.996 10.308 Hals",
  "DK|Zealand": "54.987 12.285 Stege|54.659 11.355 Rødbyhavn|55.525 11.11 Reersø|54.692 11.964 Marielyst|55.33 11.139 Korsør|54.576 11.93 Gedser",
  "DM|Saint Andrew Parish": "15.581 -61.331 Woodford Hill|15.537 -61.282 Marigot",
  "DM|Saint David Parish": "15.444 -61.257 Castle Bruce",
  "DM|Saint Joseph Parish": "15.437 -61.436 Salisbury|15.406 -61.424 Saint Joseph",
  "DM|Saint Patrick Parish": "15.328 -61.248 La Plaine",
  "DO|Azua Province": "18.297 -70.586 Palmar de Ocoa",
  "EC|Santa Elena": "-1.76 -80.769 San José de Ancón",
  "EE|Pärnumaa": "58.57 23.524 Virtsu|58.284 24.587 Uulu",
  "EE|Saare": "58.18 22.246 Tehumardi|58.161 22.262 Salme",
  "EG|South Sinai": "29.492 34.896 Taba",
  "ES|Andalusia": "36.76 -2.109 San José|36.833 -2.316 Retamar|36.998 -6.551 Matalascañas",
  "ES|Balearic Islands": "39.5 2.75 s'Arenal",
  "ES|Canary Islands": "28.864 -13.828 Playa Blanca|28.162 -14.227 Costa Calma|28.683 -14.006 El Cotillo",
  "ES|Murcia": "37.683 -0.831 Los Urrutias|37.617 -0.717 Cala Reona|37.633 -0.692 Cabo de Palos|37.641 -0.717 La Manga del Mar Menor|37.641 -0.763 Mar de Cristal",
  "FI|Southwest Finland": "60.194 21.91 Nagu|60.164 21.562 Korpo",
  "FJ|Eastern": "-18.237 -178.812 Tubou",
  "FJ|Rotuma": "-12.5 177.05 Ahau",
  "FM|Chuuk": "6.689 149.299 Houk|7.357 149.199 Polowat|8.75 150.341 Unanu|8.985 150.127 Makur|6.894 152.74 Losap|6.834 152.701 Piis|5.507 153.821 Lukunor|5.507 153.821 Lukunor Village|5.453 153.458 Kuttu|5.457 153.46 Kuttu Village|5.334 153.738 Satowan|5.334 153.738 Satowan Village",
  "FM|Pohnpei State": "5.788 157.16 Ngatik",
  "FM|Yap State": "8.143 140.394 Sorol",
  "FR|Brittany": "48.633 -2.833 Étables-sur-Mer|48.664 -4.327 Brignogan-Plages",
  "FR|Corsica": "42.836 9.48 Marine de Pietracorbara",
  "FR|New Aquitaine": "45.967 -1.243 Boyard-Ville",
  "FR|Normandy": "49.704 -1.844 Omonville-la-Rogue|49.674 -1.801 Gréville-Hague|49.694 -1.409 Cosqueville|48.966 -1.536 Annoville",
  "FR|Occitanie": "42.725 3.038 Sainte-Marie-Plage",
  "FR|Pays de la Loire": "46.332 -1.322 La Faute-sur-Mer",
  "GA|Estuaire": "0.87 9.586 Iboundji|1 9.582 Cocobeach",
  "GB|England": "50.078 -5.701 Sennen",
  "GB|Northern Ireland": "54.754 -5.709 Whitehead|54.062 -6.003 Kilkeel|55.08 -6.063 Cushendall|54.108 -5.9 Annalong|55.244 -6.369 Ballintoy Harbour",
  "GB|Scotland": "57.677 -2.579 Whitehills|55.87 -4.885 Skelmorlie|60.138 -1.277 Scalloway|57.697 -2.063 Sandhaven|56.207 -2.768 Saint Monans|56.775 -2.416 Saint Cyrus|57.658 -1.911 Saint Combs|57.697 -2.113 Rosehearty|57.681 -2.69 Portsoy|54.841 -5.117 Portpatrick|57.702 -2.86 Portknockie|57.664 -3.014 Portgordon|57.414 -1.846 Port Erroll|56.214 -2.728 Pittenweem|57.033 -2.15 Newtonhill|57.317 -2.004 Newburgh|57.003 -5.831 Mallaig|57.67 -2.497 Macduff|57.284 -5.711 Kyle of Lochalsh|56.794 -2.336 Johnshaven|56.845 -2.28 Inverbervie|57.707 -3.434 Hopeman|58.117 -3.653 Helmsdale|56.037 -2.828 Gullane|56.83 -2.286 Gourdon|57.973 -3.978 Golspie|57.665 -3.109 Garmouth|57.672 -2.338 Gardenstown|57.697 -2.901 Findochty|57.657 -3.608 Findhorn|56.701 -2.465 Ferryden|55.871 -2.09 Eyemouth|56.193 -2.822 Elie|57.88 -4.029 Dornoch|57.69 -2.818 Cullen|56.26 -2.627 Crail|57.701 -3.49 Burghead|58.01 -3.852 Brora|57.471 -1.78 Boddam|57.665 -2.53 Banff|57.755 -3.912 Balintore|56.223 -2.703 Anstruther|55.492 -5.097 Whiting Bay|55.769 -4.919 Isle of Cumbrae|60.342 -1.025 Symbister|57.418 -1.853 Cruden Bay|56.445 -5.441 Dunbeg",
  "GB|Wales": "53.283 -3.667 Llysfaen",
  "GF|Cayenne": "5.012 -52.472 Tonate",
  "GG|Alderney": "49.715 -2.208 St Anne",
  "GH|Greater Accra": "5.601 -0.077 Nungua",
  "GL|Avannaata": "72.784 -56.149 Upernavik|69.22 -51.099 Ilulissat|70.674 -52.125 Uummannaq|77.467 -69.232 Qaanaaq",
  "GL|Kujalleq": "60.718 -46.036 Qaqortoq|60.913 -46.051 Narsaq",
  "GL|Qeqertalik": "69.247 -53.537 Qeqertarsuaq|68.819 -51.192 Qasigiannguit|68.306 -53.464 Kangaatsiaq|68.709 -52.864 Aasiaat",
  "GL|Qeqqata": "67.009 -50.689 Kangerlussuaq|65.415 -52.898 Maniitsoq",
  "GL|Sermersooq": "62.117 -49.783 Qeqertarsuaq|61.994 -49.668 Paamiut",
  "GP|Pointe-à-Pitre": "16.304 -61.074 Beauséjour",
  "GR|Attica": "36.15 22.99 Kýthira|37.968 23.214 Kinéta",
  "GR|Central Greece": "38.81 23.231 Roviés|38.338 23.671 Dílesi|38.838 22.881 Ágios Geórgios Lichádos|39.01 23.228 Artemísio|38.743 23.033 Arkítsa|38.349 23.651 Pláka Dílesi",
  "GR|Central Macedonia": "39.977 22.65 Néoi Póroi|40.333 23.983 Ouranoupolis|40.592 23.782 Olympiáda|40.381 23.924 Néa Róda|40.194 23.328 Néa Poteídaia|40.348 23.015 Néa Irákleia|40.133 23.398 Néa Fókaia|40.23 23.604 Metamórfosi|40.397 23.875 Ierissós|40.249 23.696 Ágios Nikólaos|40.73 23.712 Asproválta|40.333 23.921 Ammoulianí|40.194 23.329 Néa Potídhaia|40.706 23.698 Néa Vrasná",
  "GR|Crete": "35.308 25.52 Sísion|35.004 25.584 Mírtos|35.033 25.947 Koutsourás|35.518 23.927 Agía Marína|35.097 24.688 Agía Galíni|35.33 25.206 Karterós|35.037 25.972 Makry-Gialos|35.04 25.981 Análipsi",
  "GR|East Macedonia and Thrace": "40.856 24.706 Keramotí|40.751 23.983 Karianí|40.767 23.9 Paralía Ofryníou",
  "GR|Ionian Islands": "38.154 20.771 Póros|38.71 20.714 Nidhríon|39.631 19.763 Giannádes|39.721 19.841 Spartýlas|39.787 19.793 Róda|39.786 19.673 Perouládes|39.842 19.405 Othonoí|39.485 19.925 Moraḯtika|39.788 19.921 Kassiopi|39.495 19.873 Ágios Matthaíos|39.778 19.664 Avliótes|39.794 19.817 Acharávi",
  "GR|North Aegean": "38.975 26.371 Plomári|39.327 26.176 Pétra|38.239 26.093 Nénita|39.368 26.176 Míthymna|39.216 26.207 Kerámion|37.615 26.294 Agios Kirykos",
  "GR|Peloponnese": "36.755 22.564 Gýtheio|36.958 21.927 Petalídi|38.013 22.728 Pásion|37.417 22.766 Parálio Ástros|37.248 22.858 Paralía Tyroú|37.553 22.717 Mýloi|36.82 21.705 Methóni|37.058 21.579 Marathópolis|36.795 21.958 Koróni|37.524 22.73 Kivéri|38.025 22.733 Káto Dhiminió|38.131 22.42 Dhervéni|37.927 23.142 Ágioi Theódoroi|36.966 22.143 Avía",
  "GR|South Aegean": "36.024 27.923 Gennadi|37.111 26.867 Xirókampos|37.322 26.543 Skála|37.309 26.547 Pátmos|36.4 28.084 Paradeísi|36.341 27.948 Kalavárda|37.154 26.852 Agía Marína|36.091 28.086 Líndos|36.381 28.032 Theologòs|36.362 28.003 Soroní",
  "GR|Thessaly": "39.101 23.077 Tríkeri|39.868 22.732 Stómio|39.28 22.818 Néa Anchiálos",
  "GR|West Greece": "38.161 22.332 Sylivainiótika|38.282 22.028 Selianítika|38.27 22.049 Rododáfni|38.328 21.874 Psathópyrgos|38.295 22.021 Lóngos|38.346 21.724 Makýneia|38.329 21.843 Káto Arachovítika|38.299 21.999 Kamárai|38.315 21.816 Ágios Vasíleios|38.325 21.848 Arachovítika|38.33 21.764 Antirrio|38.148 22.354 Aíyira",
  "GY|Demerara-Mahaica": "6.763 -58 Paradise",
  "GY|Mahaica-Berbice": "6.392 -57.596 Fort Wellington",
  "HN|Colón Department": "16.017 -85.967 Puerto Castilla",
  "HN|Gracias a Dios Department": "15.317 -83.867 Palkaka|15.8 -84.283 Barra Patuca",
  "ID|Aceh": "4.88 95.401 Lhokkruet|5.515 95.847 Laweueng|5.67 95.135 Lampuyang|2.279 97.927 Gosong Telaga|4.631 95.575 Calang|3.006 97.365 Suak Bakung|2.584 96.041 Lauke|2.225 97.234 Pulo Batal|3.215 97.272 Terbangan|4.694 95.53 Lageun",
  "ID|Bali": "-8.682 115.488 Toyapakeh|-8.674 115.559 Sampalan|-8.69 115.44 Lembongan Kawan|-8.498 115.513 Ulakan|-8.677 115.448 Jungutbatu Kaja Dua|-8.674 115.506 Ped|-8.674 115.552 Kutampi|-8.728 115.599 Suana|-8.801 115.569 Sekartaji",
  "ID|Bangka–Belitung Islands": "-1.833 105.37 Teritip",
  "ID|Banten": "-5.899 106.028 Kubangkepuh|-6.231 105.832 Pasauran|-6.816 106.04 Pagelaran|-6.837 105.885 Binuangeun|-5.97 106.305 Lontar|-6.804 106.006 Kandang Timur|-6.523 105.755 Ciseukeut Timur|-6.864 106.107 Cicatang Satu|-6.468 105.815 Cibungurgardu|-6.318 105.838 Carita|-6.35 105.827 Caringin Lor|-5.983 106.306 Langgen|-5.814 106.285 Timurjaya|-6.972 106.39 Bantarjati|-6.948 106.256 Sindanglaut|-6.978 106.306 Cisujen Satu|-6.824 105.827 Tanjungan|-6.826 105.876 Cikiruh Wetan|-6.801 105.941 Sukatani|-6.378 105.823 Lantera|-6.393 105.839 Tarogong|-6.412 105.829 Tegalpanjang|-6.44 105.825 Tegalpapak|-6.487 105.803 Sidamukti|-6.494 105.796 Panimbang|-6.495 105.794 Neglasari|-6.285 105.827 Citajur|-6.33 105.834 Pamatang|-6.344 105.834 Cibango|-6.372 105.825 Teluk|-6.133 105.866 Ciparay|-6.248 105.832 Bengras|-6.234 105.832 Umbultanjung|-6.164 105.855 Tawingmuara|-6.197 105.839 Pondokwaru|-6.808 106.018 Jatiraya|-6.823 106.053 Citaritih|-6.901 106.154 Panyaungan Timur",
  "ID|Bengkulu": "-4.589 103.144 Padangguci|-4.465 102.904 Manna|-3.529 102.05 Lais|-3.39 101.835 Ketahun|-4.794 103.348 Bintuhan",
  "ID|Central Java": "-6.633 111.499 Sluke|-6.737 111.67 Sarangmeduro|-6.628 111.49 Pangkalan|-6.644 111.471 Leran|-6.69 111.612 Kragan|-6.724 111.654 Kalipang|-6.637 111.482 Trahan Wetan|-6.646 111.483 Jurangjero|-6.649 111.474 Dukoh|-6.631 111.528 Pendok|-6.634 111.537 Blimbing|-6.633 111.508 Jatisari|-6.639 111.552 Sendangmulyo|-6.664 111.566 Krajan Sumurtawang|-6.646 111.567 Sumbersari|-6.667 111.589 Pandangan Kulon|-6.67 111.59 Pandangan Wetan|-6.675 111.588 Sumbergayam|-6.674 111.594 Plawangan|-6.681 111.601 Balongmulyo|-6.699 111.625 Karangharjo|-6.701 111.628 Karanglincak|-6.704 111.631 Karanganyar|-6.707 111.635 Kebloran|-6.708 111.636 Tanjungan|-6.739 111.672 Bajingmeduro|-6.737 111.668 Sendangmulyo|-6.742 111.674 Karangmangu|-6.741 111.671 Bajingjowo|-6.745 111.679 Temperak|-6.723 111.633 Ngilengan",
  "ID|Central Sulawesi": "0.782 120.526 Tinabogan|-0.048 119.879 Tambu|-1.308 123.291 Salakan|-3.052 122.387 Kaleroang|-0.816 120.177 Parigi|-0.796 122.651 Pagimana|1.041 121.613 Bunobogu",
  "ID|East Java": "-7.094 114.272 Tarebung|-6.891 113.08 Tanjungbumi|-6.898 113.484 Tamberu|-5.732 112.65 Tambak|-7.22 113.784 Sumuragung|-6.89 113.435 Sokobanah|-6.882 112.43 Setol|-7.63 114.022 Semiring|-6.898 112.959 Sepulu|-7.005 115.706 Sapeken|-7.065 114.346 Rosong Timur|-6.889 113.657 Pasongsongan|-6.893 113.581 Pasean|-6.886 113.785 Lebak|-6.894 112.904 Klampis|-7.146 114.497 Ketupat|-6.896 113.281 Ketapang|-6.913 115.558 Kayuaru|-6.978 114.095 Dungkek|-7.138 114.526 Jungkat Selatan|-7.164 114.331 Gayam|-6.877 112.291 Brondong|-7.152 114.614 Brakas|-6.897 113.155 Banyuates|-6.888 113.739 Ambuten|-7.191 113.897 Aenganyar|-7.091 115.766 Saseel|-7.007 114.028 Girsereng|-7.084 114.286 Sokarame|-7.132 114.552 Kropoh|-7.075 114.042 Taman|-7.703 114.1 Selasaan|-8.042 114.42 Possumur|-6.9 112.175 Tambakrejo|-6.884 112.205 Labuhan|-6.876 112.296 Blimbing|-6.88 112.273 Sedayulawas|-6.878 112.39 Banjaranyar|-6.878 112.448 Paloh|-6.88 112.451 Weru|-6.882 112.453 Sidokumpul|-6.883 112.454 Waru Lor|-6.884 112.453 Campurrejo|-6.892 112.453 Banyutengah|-6.887 112.443 Tlogosadang|-6.875 112.403 Kemantren|-6.772 111.936 Awarawar|-8.058 114.417 Bangsring|-7.119 113.612 Panggulan|-7.117 113.621 Sendang Timur|-7.199 113.895 Budan Daja|-7.176 113.925 Dadap|-7.198 113.933 Gedugan Barat|-7.113 113.653 Ketapang Daja|-7.113 113.644 Galis Dua|-7.111 113.66 Pragaan|-7.109 113.717 Sumberpandan|-7.111 113.723 Biyan|-7.115 113.751 Pesisir|-7.217 113.772 Sukarame|-7.225 113.782 Kalang Mangga|-7.225 113.797 Taman|-7.129 113.819 Lobuk|-6.909 112.865 Gintongan|-6.897 112.996 Jeratmaling|-6.887 112.987 Masaran|-6.889 112.966 Pesisir|-6.896 112.902 Bator|-6.894 112.911 Balong|-6.897 112.918 Tenggun Dajah|-6.9 112.924 Birempa|-6.896 112.932 Laranganglintong|-6.895 112.939 Karang|-6.893 112.964 Jeleuk|-6.894 112.984 Marlabeng|-6.908 112.883 Rojing|-6.894 113.124 Lobuk|-6.886 113.029 Timur|-6.889 113.045 Temana|-6.891 113.062 Pangalangan|-6.89 113.085 Rangmanten|-6.888 113.081 Karang Tengah|-6.898 113.246 Pajung|-6.896 113.214 Nepa|-6.898 113.171 Ramaram|-6.894 113.15 Sembung|-6.9 113.156 Mandeman Daya|-6.9 113.186 Kapasan|-6.896 113.274 Sumberbakti|-6.893 113.287 Duk Timur|-6.896 113.313 Gilin|-6.891 113.351 Tetean|-6.889 113.383 Batulenger Barat|-6.9 113.392 Bira|-6.896 113.476 Bukbatang|-6.899 113.479 Pandeyan|-6.899 113.489 Lonpao Dajah|-6.9 113.514 Sangoleng|-6.897 113.522 Timur Dajah|-6.897 113.532 Rokem Barat|-6.895 113.571 Oro Timur|-6.889 113.728 Pandan|-6.901 113.752 Bukabu|-6.887 113.759 Campor|-6.896 113.761 Daleman|-6.891 113.779 Ares Tengah|-6.898 113.791 Tajan|-6.894 113.803 Betangan|-6.895 113.818 Korbak|-6.879 113.903 Talondang|-6.877 113.918 Bulubarat|-6.876 113.969 Perreng|-6.883 113.956 Gunungpapan|-6.884 113.891 Gunung Timur|-6.907 114.017 Partikan|-6.918 114.037 Kalerker|-6.908 114.038 Samburat|-6.908 114.031 Tekay|-6.927 114.051 Ares Tengah|-6.93 114.059 Pandian|-6.938 114.082 Bungin-Bungin|-6.941 114.094 Tengah|-6.964 114.104 Ares Tengah|-6.985 114.081 Budagan|-6.995 114.061 Somorpenang|-6.997 114.052 Patandun|-7.073 114.029 Galtek|-7.104 114.041 Talaga|-7.062 114.326 Talaga|-7.073 114.349 Nonggunong|-7.077 114.337 Tanamera|-7.098 114.364 Pocok|-7.137 114.305 Klebu|-7.153 114.33 Jambuir Timur|-7.161 114.343 Rokoro|-7.155 114.393 Pabungkon Daja|-7.139 114.59 Alasmalang|-7.15 114.613 Timurembung|-7.152 114.6 Poteran|-7.152 114.57 Karangnangka|-6.835 115.342 Wakaf|-6.836 115.374 Bantilan|-6.991 115.266 Tembang|-6.98 115.397 Pajannangger|-6.981 115.43 Mesjid|-6.878 115.507 Kajisara|-7.003 115.675 Susunan|-7.008 115.54 Toroh|-7.18 115.785 Sepanjang|-7.7 113.49 Kramat|-7.074 113.988 Gapurana Daya|-6.888 113.654 Lebak|-5.775 112.609 Telukjati|-5.756 112.633 Rujing|-5.845 112.669 Sungaitinta|-5.571 114.414 Raas|-7.109 113.672 Pesisir|-7.11 113.691 Pesisir",
  "ID|East Nusa Tenggara": "-8.306 123.042 Wureh|-8.34 120.72 Wera|-8.613 122.42 Waigete|-8.631 122.241 Waioti|-8.37 123.001 Wailebe|-8.345 122.954 Waibalun|-8.258 123.547 Tokojaeng|-8.168 124.851 Taramana|-8.353 124.257 Tamalabang|-8.341 120.761 Pota|-9.811 120.623 Patawang|-8.437 122.983 Pamakayo|-8.363 124.894 Paitoko|-8.777 122.046 Paga|-8.807 121.526 Numba|-8.375 124.239 Nuhawala|-8.485 122.79 Nobo|-8.787 121.392 Nangaroro|-8.777 120.131 Nangalili|-8.559 122.507 Nangahale|-8.813 120.61 Borong|-8.889 121.211 Mauponggo|-8.882 121.364 Maunura|-8.899 121.29 Maundai|-8.576 122.836 Lewotobi|-8.42 122.809 Lewolaga|-8.347 122.977 Larantuka|-8.575 123.424 Lamalera|-8.436 123.165 Lamakera Satu|-8.163 124.447 Kokar|-8.349 123.966 Marica|-8.4 124.751 Kiraman|-8.255 124.215 Kabir|-8.183 123.809 Buriwutung|-8.421 124.487 Buraga|-8.383 123.295 Boleng|-8.173 123.774 Bareng|-8.352 120.182 Bari|-8.234 123.706 Balauring|-8.843 120.858 Aimere|-8.348 122.96 Lewolere|-8.243 123.495 Atawutung|-8.363 123.303 Riangderi|-10.095 120.028 Wahang Dua|-10.493 121.839 Seba|-10.011 123.644 Pitai|-10.283 123.318 Uitiuhtuan|-10.886 122.826 Nemberala|-10.732 123.258 Kakaek|-10.678 123.112 Feapopi|-10.623 123.405 Batuidu|-10.477 121.988 Ba|-10.726 123.049 Baa|-8.793 121.469 Nangapanda|-8.804 121.515 Maunggora|-8.864 121.521 Puutura|-8.514 121.793 Detuwane|-8.511 121.802 Maurole|-8.844 120.25 Borik|-8.8 121.978 Aeteke|-8.826 121.933 Maubasa|-8.795 121.977 Aipetu|-8.944 121.059 Ngedhubasa|-8.954 121.032 Ngedhusuba|-8.563 122.159 Nangahurebukitpermai|-8.57 122.166 Nangahure|-8.603 122.188 Urungpigang|-8.604 122.199 Wolomarang|-9.389 119.754 Matumadua|-8.816 120.37 Benteng|-8.82 120.35 Keka|-8.812 120.422 Iteng|-8.882 121.213 Puunage|-8.893 121.162 Maukeli|-8.895 121.148 Batawa|-8.899 121.137 Maumbawa|-8.89 121.281 Maunuri|-8.904 121.296 Romba|-8.908 121.31 Bengga|-8.346 120.148 Kampungbajo|-8.301 120.594 Dampek|-8.633 122.319 Nangahaledoi|-8.637 122.279 Waipare|-8.749 122.37 Habibola|-10.224 120.54 Mbulung|-8.909 120.905 Pomasule|-8.918 120.914 Malapedo B|-8.925 120.925 Ruto|-8.943 120.973 Waebela|-8.28 120.409 Congkar|-8.282 120.409 Lanos|-8.287 120.448 Wangkung|-8.289 120.456 Sengari|-10.606 121.611 Ledeunu|-10.608 121.609 Ujudima|-10.618 121.599 Maae|-10.616 121.574 Bogi|-10.617 121.553 Lupe|-10.597 121.73 Para|-10.574 121.722 Lederaba|-10.505 121.828 Loboae|-10.514 121.811 Raeliu|-10.518 121.79 Ubajami|-10.542 121.757 Ligu|-10.607 121.821 Danidehe|-10.603 121.784 Gelanalalu|-10.601 121.756 Lenakapa|-10.614 121.863 Waduwala|-10.545 121.951 Eilau|-10.568 121.931 Kahabe|-10.597 121.889 Parajara|-10.879 122.83 Sedeoen|-10.923 122.828 Tunggaoen Timur|-10.934 122.848 Oemau|-10.754 122.912 Oelaba|-10.861 123.012 Deranitan|-10.797 123.225 Folaoen Satu|-10.736 123.242 Batulilok Satu|-10.748 123.239 Bengubelan|-10.714 123.291 Puan Selatan|-10.569 123.375 Sowau|-10.173 123.389 Otan|-10.357 123.621 Tasikona|-10.353 123.741 Oesain|-9.641 123.683 Taen Tengah|-9.67 123.684 Kasmabaki|-9.948 124.633 Nunutoko|-8.261 125.138 Akubala|-8.291 125.124 Maritaing|-8.152 124.744 Alemba|-8.165 124.668 Likwatang Timur|-8.39 124.668 Kalunan|-8.388 124.662 Tukbur|-8.385 124.835 Mademang|-8.437 124.544 Sifala|-8.24 124.405 Ulimonong|-8.182 124.433 Seieng|-8.277 124.349 Solangbali|-8.189 124.261 Pandai|-8.246 124.22 Tobitambor|-8.173 123.792 Leuwohung|-8.177 123.797 Peuhaq|-8.179 123.764 Werangrae|-8.184 123.759 Atarodangwautu|-8.19 123.813 Lewutung|-8.192 123.819 Wairiang|-8.199 123.828 Weikoro|-8.192 123.753 Bungalaleng|-8.216 123.741 Hoelea|-8.212 123.726 Dolulolong|-8.199 123.745 Atarodangkedang|-8.197 123.748 Leuwayang|-8.268 123.547 Lamawolo|-8.238 123.52 Ebak|-8.531 123.453 Luki|-8.579 123.403 Lamabaka|-8.577 123.415 Batanamang|-8.254 123.477 Watomean|-8.246 123.486 Mawa|-8.276 123.001 Watowiti|-8.271 123.111 Waitenepang|-8.276 123.093 Waiwadan|-8.386 123.258 Senadan|-8.38 123.258 Lidang A|-8.382 123.266 Lewopao|-8.377 123.296 Gayak|-8.471 123.285 Loang|-8.53 123.323 Idalolong|-8.562 123.354 Lewopenutung|-8.543 123.263 Pasirputih|-8.384 123.242 Riangwale|-8.386 123.25 Lamawolo|-8.241 123.139 Kotakaya Dua|-8.289 123.069 Kanariblolong|-8.492 123.001 Haridimun|-8.387 123.013 Woto|-8.47 123.107 Lamawai|-8.479 123.09 Watoona|-8.488 123.076 Lemboleng|-8.507 122.976 Sulengwaseng|-8.527 122.885 Ritaebang Satu|-8.531 122.884 Ritaebang|-8.586 122.891 Lewohokeng|-8.45 122.963 Lamalewo|-8.471 122.955 Rianglaka|-8.433 123.163 Lamakera Dua|-8.29 122.88 Riangpedang|-8.272 122.896 Kawaliwu|-8.337 122.908 Raganama|-8.324 122.931 Lewoloba|-8.333 122.933 Lamawalang|-8.349 122.969 Pantaibesar|-8.25 122.98 Waimana Satu|-8.344 122.982 Pohonsirih|-8.345 122.98 Balela|-8.21 122.923 Belogili|-8.16 122.97 Laka|-8.079 122.851 Basira Satu|-8.099 122.833 Koten|-8.19 122.825 Bedalewun|-8.197 122.805 Riangpuho|-8.136 122.789 Turubeang|-8.317 122.791 Lewoluo|-8.517 122.826 Nurabelen|-8.608 122.779 Riangbaring|-8.614 122.42 Natargran|-8.783 122.035 Mauloo|-8.323 121.688 Cua|-8.312 121.698 Cawalo|-8.31 121.705 Lei|-8.297 121.726 Uwa|-8.31 121.728 Edo|-8.34 121.741 Natu|-10.816 122.669 Oli|-10.744 122.984 Daudulu|-8.339 120.759 Sarae|-8.347 120.784 Lengkorandang|-8.817 119.965 Nangabere|-9.401 120.025 Bidihunggar|-9.45 120.048 Kapunduk|-9.45 120.052 Rambangaru|-9.489 120.102 Retijawa|-9.873 120.652 Kandangubuku|-9.559 118.94 Bonggor",
  "ID|Gorontalo": "0.542 121.571 Lemito|0.382 123.213 Bilungala",
  "ID|Jakarta": "-5.978 106.707 Pulau Untung Jawa|-5.746 106.614 Pulau Pramuka|-5.738 106.601 Pulau Panggang",
  "ID|Lampung": "-5.351 105.81 Labuhanmaringgai|-5.191 103.932 Krui|-5.494 104.622 Kotaagung|-5.738 105.592 Kalianda|-5.035 103.764 Kuripan|-5.503 104.645 Kota Agung",
  "ID|Maluku": "-2.852 128.477 Taniwel|-3.52 128.468 Pelau|-3.352 128.369 Kairatu|-3.587 128.088 Hila|-3.879 130.899 Geser|-5.658 132.971 Elat",
  "ID|North Kalimantan": "4.144 117.911 Sungai Nyamuk",
  "ID|North Maluku": "0.33 127.874 Weda|1.151 127.432 Susupu|1.12 128.133 Subaim|0.047 127.89 Mafa|-1.795 125.365 Dofa|0.364 127.423 Malifud|0.101 127.434 Guruafin",
  "ID|North Sulawesi": "2.704 125.394 Ulu|1.394 124.682 Tanahwangko|3.456 125.506 Tamako|1.833 125.069 Talise|4.233 126.867 Rainis|1.021 124.309 Poigar|0.882 123.55 Pimpi|2.747 125.361 Ondong Siau|5.551 126.579 Miangas|3.815 126.747 Mangaran|3.937 126.696 Lirung|1.672 125.061 Likupang|0.812 124.655 Kotabunan|3.687 125.402 Kendahe|4.227 126.792 Beo|2.362 125.373 Bahoi|0.765 124.614 Tutuyan|0.996 124.283 Poigar|0.452 124.437 Modisi|2.731 125.408 Ulu Siau",
  "ID|North Sumatra": "0.563 99.11 Natal",
  "ID|Papua": "-2.264 136.334 Waren|-0.734 135.736 Sorendiweri|-1.819 136.758 Sumberbaba|-0.875 135.634 Korido|-0.982 134.805 Kameri|-2.114 139.253 Betaf|-2.359 140.147 Demta|-1.739 138.404 Arbais|-2.21 136.447 Botawa",
  "ID|Riau Islands": "3.794 108.029 Sedanau|0.737 103.356 Sawang|3.007 107.754 Sabang Barat|1.15 103.892 Belakangpadang|1.126 103.35 Pasirpanjang|0.037 104.654 Senayang|3.783 108.365 Cemaga",
  "ID|Riau": "2.108 101.641 Pajak",
  "ID|South Kalimantan": "-3 116.223 Tanjungbatu|-3.403 116.404 Sungaibali|-2.582 116.41 Tanjungsamalantakan|-3.607 115.938 Pagatan|-3.243 116.225 Kotabaru Hilir|-3.566 114.579 Kurau|-2.888 116.344 Pudi|-3.975 116.07 Lontar|-3.912 116.304 Allealle",
  "ID|South Sulawesi": "-3.846 119.522 Langnga",
  "ID|Southeast Sulawesi": "-3.51 120.884 Lasusua|-4.097 123.252 Munse|-4.025 122.991 Langara|-5.588 122.596 Batauga",
  "ID|Southwest Papua": "-1.412 130.975 Seget|-0.565 133.153 Saukorem|-0.438 130.756 Saonek|-0.5 132.086 Sausapor|-0.664 131.905 Mega|-0.015 130.832 Kabare",
  "ID|West Java": "-7.426 106.745 Tegalbuleud|-7.807 108.293 Kalapagenep|-7.679 107.803 Cibaregbeg|-7.813 108.367 Cireuma|-7.485 107.243 Cikamurang|-7.681 108.551 Cibenda|-7.682 108.763 Mekarsari|-7.422 106.718 Rancaerang|-7.423 106.723 Buniasih|-7.412 106.701 Mekarjaya Satu|-7.428 106.831 Sinarharapan|-7.664 107.763 Ciawi|-7.675 107.79 Cibera|-7.486 107.256 Kebonkopi|-7.489 107.277 Cikole|-7.775 108.185 Sukahaji Satu|-7.798 108.235 Sindangsari|-7.81 108.317 Sukamenak|-7.811 108.44 Sindangsari|-7.815 108.402 Citotok|-7.675 108.578 Cipari|-7.686 108.535 Girijaya|-7.67 108.703 Karangsari",
  "ID|West Kalimantan": "0.566 108.929 Sungaiduri|-0.691 109.263 Padangtikar",
  "ID|West Nusa Tenggara": "-8.7 118.799 Waworada|-8.775 116.518 Tanjungluar|-8.265 118.544 Sampungu|-8.316 118.659 Sai|-8.432 119.025 Pai|-8.315 118.768 Nangaraba|-8.519 116.94 Labuhanmapin|-8.696 118.02 Labuhanjambu|-8.219 117.486 Labuhanaji|-8.31 118.394 Malaju|-8.534 118.192 Kesi|-8.265 116.549 Obelobel|-8.358 116.082 Gili Air|-8.816 116.531 Meringkik|-8.297 118.933 Sangiang|-8.221 116.343 Akarakar|-8.223 116.399 Karanggedang|-8.23 116.425 Anyar|-8.255 116.259 Lokokrangan|-8.361 116.144 Prawira|-8.429 117.288 Lukkarya|-8.349 116.037 Gili Trawangan|-8.235 116.301 Tampes|-8.283 118.837 Mawu|-8.302 118.403 Lasi Dua|-8.276 117.75 Karangmete|-8.723 118.005 Ampu|-8.347 117.822 Doropeti",
  "ID|West Papua": "-2.426 134.215 Windesi|-3.134 133.647 Tanusan|-1.344 134.259 Oransbari|-2.642 134.488 Wasior|-2.271 132.891 Weriagar",
  "ID|West Sulawesi": "-3.377 118.847 Somba|-3.489 118.896 Galunggalung|-2.078 119.199 Babana|-3.013 118.856 Malunda",
  "ID|West Sumatra": "-0.396 99.923 Tiku|-1.12 98.992 Sikabaluan|0.202 99.38 Air Bangis|-0.516 100.062 Sungailimau|-1.305 100.51 Pasarbaru|-1.352 100.574 Painan|-1.69 100.721 Kambang",
  "IE|County Donegal": "55.192 -7.039 Moville",
  "IN|Gujarat": "21.688 72.276 Ghogha|22.238 72.759 Dhuwaran|20.153 72.741 Dehari",
  "IN|Karnataka": "13.191 74.747 Badāgrāma|13.133 74.778 Nadisāl",
  "IN|Kerala": "12.684 74.901 Uppala|11.483 75.617 Tikkotti|9.008 76.52 Ponmana|12.713 74.889 Manjēshvar|12.669 74.91 Mangalapādi|8.367 76.997 Kovalam|12.709 74.895 Bangramanjēshvara|12.719 74.887 Hēsabettu|12.633 74.931 Shiriya|12.406 75.04 Pallikere|10.286 76.136 Koolimuttam",
  "IN|Lakshadweep": "10.083 73.643 Kalpeni|11.486 73.004 Kiltan|11.688 72.71 Chetlat",
  "IN|Maharashtra": "17.813 73.097 Harnai|17.484 73.193 Guhāgar|17.551 73.146 Anjanvel",
  "IN|Odisha": "19.259 84.905 Gopālpur|19.317 84.974 Arjyapalli Marine",
  "IN|Tamil Nadu": "9.546 78.917 Tiruppālaikudi|11.24 79.837 Tirumullaivāsal|9.841 79.098 Sundarapāndiyanpattanam|8.277 77.891 Ovari Paravarnattam|9.728 79.007 Nambutalai|8.148 77.306 Manavālakurichi|8.217 77.781 Kūttankuli|13.217 80.317 Kattivākkam|9.968 79.19 Jagadāpatnam|9.478 78.896 Devipattinam|12.787 80.251 Covelong|9.376 78.954 Panaikulam|12.95 80.259 Neelankarai|12.916 80.249 Injambakkam|12.954 80.257 Palavakkam|8.161 77.279 Mandākād|8.103 77.419 Puttantura|8.519 78.118 Vīrapāndiyanpattanam|12.085 79.889 Koonimedu",
  "IN|West Bengal": "21.628 87.52 Digha",
  "IO|": "-7.262 72.377 Downtown|-7.287 72.381 Seabreeze village",
  "IR|": "26.263 55.319 Tunb-e Bozorg",
  "IR|Bushehr": "27.729 52.177 Tonbak|28.573 51.085 Bandar-e Rostamī|28.418 51.14 Karrī|28.546 51.088 Gāhī|29.843 50.263 Emām Ḩasan|28.531 51.096 Bū ol Kheyr|28.508 51.1 ‘Āmerī",
  "IR|Gilan Province": "37.378 50.145 Moḩsenābād|37.379 50.12 Lūkh|37.517 49.311 Sangāchīn|37.386 50.143 Dastak|37.39 50.092 Anbār Sar",
  "IR|Hormozgan": "26.681 57.075 Zīārat|26.822 53.319 Laz|26.802 57.027 Kūhestak|26.74 53.96 Gerzeh|26.581 54.585 Dīvān|26.715 53.734 Bandar-e Chīrū’īyeh|26.658 55.05 Bandar-e Mo‘allem|26.605 54.509 Moghūyeh|26.678 55.461 Dūlāb|26.73 54.275 Bandar-e Chārak|26.654 54.365 Bandar-e Ḩoseynīyeh",
  "IR|Māzandarān": "36.587 51.706 Molkār|36.589 51.687 Ḩowẕ Kotī|36.582 51.735 Andarvar",
  "IR|Sistan and Baluchestan": "25.093 61.357 Poshot|25.067 61.412 Pasābandar|25.17 61.161 Berīs",
  "IS|West": "65.075 -22.73 Stykkishólmur|64.918 -23.886 Hellissandur",
  "IT|Apulia": "41.083 17 Torre a Mare|40.428 16.88 Marina di Ginosa|40.468 16.937 Castellaneta Marina",
  "IT|Emilia-Romagna": "44.315 12.342 Lido di Savio|44.552 12.28 Casalborsetti|44.329 12.335 Lido di Classe|44.515 12.271 Marina Romea",
  "IT|Friuli Venezia Giulia": "45.735 13.693 Santa Croce",
  "IT|Lazio": "41.902 12.157 Passoscuro|41.715 12.318 Lido di Castel Fusano|42.023 11.973 Santa Severa Nord",
  "IT|Sardinia": "41.141 9.533 Porto Cervo",
  "IT|Sicily": "36.786 14.555 Marina di Ragusa|37.968 12.073 Marettimo|36.966 15.209 Fontane Bianche|36.716 14.785 Marina di Modica|38.803 15.238 Stromboli|38.068 15.47 Giampilieri|37.373 15.081 Vaccarizzo-Delfino",
  "IT|Tuscany": "43.627 10.292 Tirrenia|42.814 10.426 Rio Marina|42.863 10.419 Cavo",
  "IT|Veneto": "45.277 12.302 Pellestrina|45.636 13.036 Bibione|45.315 12.315 San Pietro in Volta",
  "JM|Portland Parish": "18.044 -76.277 Manchioneal",
  "JM|St. Elizabeth": "18.026 -77.849 Black River",
  "JM|Westmoreland": "18.093 -77.967 Whitehouse|18.166 -78.027 Bluefields",
  "JO|Aqaba": "29.408 34.979 Tala Bay",
  "JP|Aichi": "35.133 136.8 Kanie",
  "JP|Kagoshima": "30.235 130.479 Yudomari|30.395 130.425 Nagata|30.271 130.424 Kurio|30.235 130.535 Koshima",
  "JP|Shizuoka": "35.117 138.607 Kanbara|34.963 138.785 Heda",
  "KE|Kwale County": "-4.648 39.382 Shimoni",
  "KE|Lamu": "-2.056 41.112 Faza",
  "KE|Tana River County": "-2.526 40.526 Kipini",
  "KH|Koh Kong": "11.354 103.097 Chrouy Pras",
  "KI|Gilbert Islands": "-1.213 174.757 Utiroa|-0.738 174.454 Toboiaki Village|-0.671 174.45 Matang Village|-1.138 174.677 Tanaeang Village|1.52 173.003 Taborio Village|0.486 173.829 Tabiang Village|-1.342 176.436 Rungata|-0.631 174.414 Rotuma Village|-2.655 176.833 Roreti Village|2.054 173.264 Rawannawi Village|3.173 172.96 Kuma Village|-1.178 174.728 Eita Village|1.609 172.955 Buariki Village|-2.5 175.98 Bakaka Village|0.177 173.637 Buariki Village|3.364 172.984 Makin Village|3.323 172.975 Kiebu Village",
  "KI|Line Islands": "3.908 -159.388 Napari Village|1.985 -157.475 London Village|2.016 -157.488 Tabwakea Village|1.983 -157.365 Banana Village",
  "KM|Anjouan": "-12.124 44.489 Hajoho",
  "KM|Grande Comore": "-11.848 43.317 Singani|-11.585 43.267 Oussivo|-11.845 43.316 Hetsa|-11.853 43.35 Dzahadjou|-11.671 43.405 Sidjou|-11.852 43.342 Mbambani",
  "KM|Mohéli": "-12.297 43.635 Miringoni|-12.364 43.868 Itsamia|-12.274 43.632 Hamba|-12.373 43.838 Hamavouna",
  "KN|Saint James Windwa": "17.2 -62.583 Newcastle|17.167 -62.617 Cotton Ground|17.133 -62.617 Charlestown",
  "KR|Gyeongsangnam-do": "34.94 128.717 Oepo|34.713 128.046 Mijo",
  "KR|Incheon": "37.719 126.233 Seogeom-ri",
  "KY|Sister Island": "19.694 -79.879 Frenchman’s Fort|19.661 -80.11 Little Cayman",
  "LR|River Cess County": "5.457 -9.582 River Cess",
  "LT|Klaipėda County": "56.026 21.084 Šventoji|55.415 21.098 Pervalka|55.537 21.118 Juodkrantė",
  "LY|Banghazi": "32.348 20.309 Daryānah",
  "MA|Tanger-Tetouan-Al Hoceima": "35.205 -4.665 Jebha",
  "MG|Atsimo-Andrefana": "-23.667 43.65 Anakao",
  "MG|Diana": "-12.533 48.817 Mahalina",
  "MH|Ailinglaplap Atoll": "7.277 168.82 Airuk",
  "MH|Ailuk Atoll": "10.22 169.98 Ailuk",
  "MH|Aur": "8.15 171.169 Aur",
  "MH|Enewetak Atoll": "11.347 162.337 Enewetak",
  "MH|Jebat": "7.75 168.975 Jabat",
  "MH|Jālwōj": "5.921 169.643 Jabor",
  "MH|Kili Island": "5.644 169.121 Kili",
  "MH|Lib Island": "8.312 167.377 Lib",
  "MH|Majuro Atoll": "7.147 171.037 Laura",
  "MH|Maloelap Atoll": "8.706 171.227 Taroa",
  "MH|Mili Atoll": "6.082 171.735 Mili",
  "MH|Naṃo": "7.76 168.231 Loen",
  "MH|Ujae": "8.932 165.764 Ujae",
  "MH|Wotje Atoll": "9.454 170.237 Wotje",
  "MM|Yangon": "16.374 96.233 Wet Kaik|16.339 96.162 Let Khoke Kone",
  "MR|Inchiri": "19.356 -16.514 Nouâmghâr",
  "MS|Saint Anthony": "16.706 -62.213 Plymouth",
  "MS|Saint Peter": "16.773 -62.217 Saint Peters|16.792 -62.211 Brades|16.794 -62.184 Lookout",
  "MU|Agalega Islands": "-10.388 56.618 Vingt Cinq",
  "MV|Baa Atholhu": "5.103 73.071 Eydhafushi|5.105 73.071 Open Stage",
  "MV|Faafu Atholhu": "3.057 72.89 Nilandhoo",
  "MV|Gaafu Alif Atoll": "0.759 73.433 Viligili",
  "MV|Gaafu Dhaalu Atoll": "0.29 73.457 Gadhdhoo|0.227 73.273 Vaadhoo",
  "MV|Haa Alifu Atholhu": "6.887 73.114 Dhihdhoo",
  "MV|Kaafu Atoll": "3.9 73.466 Guraidhoo|4.374 73.653 Thulusdhoo|3.942 73.491 Maafushi",
  "MV|Laamu": "1.797 73.388 Hithadhoo|1.832 73.503 Fonadhoo",
  "MV|Meemu Atholhu": "2.922 73.581 Muli",
  "MV|Noonu Atoll": "5.767 73.414 Manadhoo|5.831 73.479 Maafaru",
  "MV|Raa Atoll": "5.668 73.03 Un’goofaaru",
  "MV|Seenu": "-0.583 73.233 Meedhoo",
  "MV|Shaviyani Atholhu": "6.151 73.29 Funadhoo",
  "MV|Southern Ari Atoll": "3.757 72.969 Mahibadhoo",
  "MV|Thaa Atholhu": "2.188 73.096 Veymandoo|2.559 73.107 Buruni|2.503 73.309 Vilufushi|2.356 73.355 Madifushi|2.34 73.339 Diyamigili|2.325 73.318 Guraidhoo",
  "MV|ނިލަންދެއަތޮޅު ދެކުނުބުރި": "2.671 72.894 Kudahuvadhoo",
  "MV|ފެލިދޫ އަތޮޅު": "3.472 73.547 Felidhoo",
  "MX|Baja California Sur": "27.161 -112.159 San Bruno|23.683 -109.7 Los Barriles|23.646 -109.684 Buena Vista|27.142 -114.296 Bahía Asunción|24.084 -109.994 El Sargento|26.715 -113.575 Punta Abreojos",
  "MX|Baja California": "32.221 -116.916 Primo Tapia|32.205 -116.903 El Descanso|32.167 -116.898 Venustiano Carranza|28.043 -115.187 El Morro|32.25 -116.936 Ladrillera Pescador|32.428 -117.094 Hacienda del Mar",
  "MX|Campeche": "18.787 -91.49 Isla Aguada|18.665 -92.311 Colonia Emiliano Zapata|20.691 -90.453 Isla Arena|19.478 -90.703 Ciudad del Sol",
  "MX|Chiapas": "14.536 -92.224 Brisas del Suchiate|14.721 -92.421 Puerto Madero|15.934 -93.809 Puerto Arista|15.853 -93.655 Pueblo Nuevo (San Cayetano)|15.81 -93.589 Manuel Ávila Camacho (Ponte Duro)|15.759 -93.528 El Manguito|15.497 -93.214 El Palmarcito|15.451 -93.163 La Esperanza|14.567 -92.259 El Gancho|15.449 -93.164 La Esperanza (El Zapotal)|14.919 -92.623 San José el Hueyate (Barra de San José)|14.565 -92.254 Tierra y Libertad",
  "MX|Colima": "18.919 -104.07 Cuyutlán",
  "MX|Guerrero": "16.61 -99.121 Pico del Monte|17.981 -102.109 Petacalco|17.779 -101.72 Troncones|16.692 -99.634 San Andrés Playa Encantada (El Podrido)|16.691 -99.627 Barra Vieja",
  "MX|Jalisco": "20.488 -105.448 Yelapa|20.529 -105.287 Boca Mismaloya|20.512 -105.314 Boca de Tomatlán",
  "MX|Michoacán": "18.272 -103.355 Maruata|18.532 -103.588 La Placita de Morelos|18.455 -103.555 La Ticla|18.297 -103.411 Colola|18.024 -102.466 Chucutitán|17.983 -102.35 Playa Azul",
  "MX|Nayarit": "20.952 -105.341 Ursulo Galván|20.867 -105.439 Sayulita|21.024 -105.268 Rincón de Guayabitos|21.038 -105.25 La Peñita de Jaltemba|22.22 -105.647 Palmar de Cuautla|21.484 -105.197 Aticama|21.601 -106.513 Campamento Morelos|21.053 -105.238 Colonia Paraíso Escondido|20.774 -105.517 Corral del Risco (Punta de Mita)|22.103 -105.631 Puerta de Palapares|21.681 -106.604 Campamento Aserradero",
  "MX|Oaxaca": "16.221 -94.857 Santa María del Mar|16.238 -98.189 Corralero|15.988 -97.781 El Azufre|15.824 -97.028 La Barra de Colotepec|16.19 -95.12 Colonia Cuauhtémoc|15.822 -97.022 Barra de Navidad",
  "MX|Quintana Roo": "18.716 -87.708 Mahahual|20.397 -87.314 Akumal|21.433 -87.336 Chiquilá|21.523 -87.378 Isla Holbox|20.501 -87.226 Puerto Aventuras|20.349 -87.353 Ciudad Chemuyil",
  "MX|Sinaloa": "22.94 -106.118 La Guásima|23.819 -106.88 Celestino Gazca Villaseñor|24.576 -107.801 Las Aguamitas|25.493 -108.746 El Caracol|25.51 -108.779 El Huitusi|25.6 -108.967 Lázaro Cárdenas|25.601 -109.05 Topolobampo|22.54 -105.738 Teacapán|25.759 -109.315 El Colorado|25.102 -108.137 Costa Azul|25.287 -108.497 Boca del Río|23.9 -106.931 Empaque Tarriba|22.966 -106.136 Ejido Gregorio Vázquez Moreno (San Joachín)",
  "MX|Sonora": "27.957 -111.044 San Carlos|30.568 -113.009 Desemboque|26.59 -109.333 Las Bocas|29.913 -112.692 La Libertad|31.689 -114.495 Golfo de Santa Clara|27.886 -110.582 Guásimas (De Belem)",
  "MX|Tabasco": "18.431 -93.085 Chiltepec|18.623 -92.525 Nuevo Centla|18.205 -94.127 Cuauhtemoczín|18.434 -93.093 Pénjamo|18.445 -92.884 La Sábana|18.435 -93.314 La Unión 1ra. Sección (Amatillo)|18.425 -92.975 Carlos A. Madrazo|18.211 -94.081 El Barí 1ra. Sección",
  "MX|Tamaulipas": "24.508 -97.742 Carvajal|24.551 -97.735 Punta de Alambre|24.627 -97.717 Carboneras|23.05 -97.774 Barra del Tordo|25.262 -97.436 Las Higuerillas|25.016 -97.717 El Barrancón del Tío Blas (El Barrancón)|23.784 -97.754 Miguel de la Madrid|24.495 -97.744 Punta de Piedra",
  "MX|Veracruz": "19.891 -96.508 Santa Ana|20.293 -96.839 Monte Gordo|20.334 -96.88 La Vigueta|18.185 -94.595 Las Barrillas|20.255 -96.8 Casitas|18.985 -95.971 El Bayo|19.06 -95.993 Antón Lizardo|20.373 -96.919 La Guadalupe|20.359 -96.906 Ricardo Flores Magón|19.772 -96.432 Palma Sola|18.689 -95.176 Costa de Oro|18.618 -95.072 Balzapote|18.703 -95.241 Salinas Roca Partida|19.083 -96.098 Playa de la Libertad|18.534 -94.856 Los Arrecifes|19.688 -96.411 El Viejón Nuevo",
  "MX|Yucatán": "21.167 -90.025 Sisal|21.353 -89.172 San Crisanto|21.516 -87.679 El Cuyo|21.257 -89.798 Chuburná|21.607 -87.99 Las Coloradas",
  "MY|Johor": "1.958 102.64 Parit Jawa|1.323 103.443 Kukup|1.303 103.489 Pekan Serkat",
  "MY|Kedah": "6 100.345 Kangkong|5.984 100.349 Sala Kechik|6.368 99.683 Kampung Kok|6.452 99.82 Tanjung Rhu|5.946 100.365 Kota Sarang Samut",
  "MY|Kelantan": "5.871 102.495 Cherang Ruku|5.892 102.484 Kampong Tok Bali",
  "MY|Melaka": "2.385 101.973 Kampung Kuala Linggi|2.359 102.035 Kuala Sungai Baru",
  "MY|Pahang": "3.137 103.444 Nenasi",
  "MY|Perlis": "6.261 100.196 Kuala Sanglang",
  "MY|Sabah": "4.3 118.167 Kampong Indarasabak|4.255 117.668 Wallace Bay",
  "MY|Sarawak": "2.867 111.883 Oya|4.585 113.99 Kuala Baram",
  "MZ|Maputo Province": "-26.848 32.888 Ponta d'Ouro",
  "NC|North Province": "-19.712 163.647 Wala|-20.233 164.017 Poum",
  "NC|South Province": "-22.666 167.496 Vao",
  "NF|": "-29.055 167.966 Kingston",
  "NG|Lagos": "6.438 3.931 Akodo",
  "NI|Chinandega Department": "12.746 -87.452 Jiquilillo",
  "NI|León Department": "12.378 -87.042 Poneloya",
  "NO|Agder": "58.1 6.587 Vestbygd",
  "NO|Akershus": "59.543 10.561 Tofte",
  "NO|Møre og Romsdal": "62.907 6.914 Bud|62.6 6.444 Brattvåg",
  "NO|Nordland": "69.314 16.119 Andenes",
  "NO|Rogaland": "59.149 5.259 Skudeneshavn|59.172 5.876 Judaberg|59.062 5.402 Ydstebøhamn",
  "NO|Troms": "69.45 17.25 Berg",
  "NO|Vestland": "60.433 6.432 Indre Ålvik",
  "NO|Østfold": "59.332 10.667 Larkollen",
  "NZ|Auckland": "-36.95 174.467 Piha|-36.883 175.05 Maraetai|-36.894 174.932 Howick|-36.883 175 Beachlands|-36.728 174.75 Murrays Bay|-36.883 174.93 Mellons Bay|-36.883 174.917 Pakuranga|-36.931 174.675 Green Bay|-36.938 174.656 Titirangi|-36.778 175.01 Oneroa",
  "NZ|Chatham Islands": "-43.954 -176.56 Waitangi",
  "NZ|Otago": "-45.95 170.333 Brighton",
  "NZ|Wellington Region": "-41.033 174.9 Pukerua Bay",
  "OM|Musandam Governorate": "25.942 56.424 Līmā’",
  "PA|Coclé": "8.382 -80.109 Santa Clara|8.357 -80.137 Farallón",
  "PA|Colón": "9.583 -79.407 Viento Frío|9.566 -79.292 Playa Chiquita|9.574 -79.358 Palenque|9.24 -80.083 Nuevo Chagres|9.575 -79.336 Miramar|9.569 -79.311 Cuango",
  "PA|Darién": "8.295 -78.254 Punta Alegre",
  "PA|Guna Yala": "9.131 -77.926 Ustupo|9.295 -78.155 San Ignacio de Tupile|9.311 -78.233 Playón Chico|9.444 -78.587 Narganá|9.432 -78.521 Isla Tigre|8.663 -77.451 Armila",
  "PA|Ngöbe-Buglé Comarca": "8.841 -81.565 Boca de Río Chiriquí",
  "PA|Panamá": "8.366 -78.846 La Ensenada|8.625 -79.037 Contadora",
  "PA|Veraguas Province": "7.754 -81.116 Leones Arriba",
  "PE|Arequipa": "-16.401 -73.222 La Planchada",
  "PE|Tacna": "-18.286 -70.439 Los Palos",
  "PE|Tumbes": "-3.638 -80.592 Caleta Cruz",
  "PF|Tuamotu-Gambier Islands": "-17.346 -145.517 Tukuhora|-14.942 -147.702 Avatoru",
  "PF|Îles du Vent": "-17.533 -149.333 Tiarei|-17.5 -149.767 Teavaro",
  "PG|Bougainville": "-5.433 154.671 Buka",
  "PG|Gulf Province": "-8.206 146.143 Uritai|-8.05 145.883 Uamai Number 1|-8.037 145.885 Silo Number 1|-8.084 146.062 Lelefiru|-8.209 146.144 Kukipi|-7.896 145.394 Ihu",
  "PG|Milne Bay Province": "-10.61 150.662 Samarai",
  "PG|Morobe Province": "-6.604 147.848 Finschhafen",
  "PG|New Ireland": "-3.664 152.441 Namatanai|-3.068 152.637 Londolovit",
  "PH|Autonomous Region in Muslim Mindanao": "5.366 120.314 Tumbagaan|6.644 122.274 Tuburan|6.664 122.219 Semut|7.59 124.07 Malabang|5.161 120.043 Buan|7.526 124.114 Balabagan",
  "PH|Bicol Region": "12.225 123.783 Uson|12.276 123.232 Tumalaytay|13.594 122.878 Tinalmud|12.555 123.339 Tigbao|12.148 123.591 Tigbaw|13.104 123.968 Santo Niño|12.568 123.734 San Jacinto|12.483 123.762 San Fernando|13.433 123.192 Salingogan|12.6 123.95 Quezon|13.042 124.194 Prieto Diaz|13.709 123.745 Parabcan|12.203 123.432 Potot|11.869 123.918 Placer|11.884 124.05 Limbuhan|12.074 123.971 Pawican|12.07 123.319 Panguiranan|13.974 123.084 Pambuhan|12.146 123.922 Palanas|12.642 123.909 Utabi|12.732 123.332 Osmeña|11.897 123.674 Naro|12.099 123.95 Nabangig|12.644 123.665 Monreal|12.218 123.51 Milagros|12.238 123.817 Miaga|12.286 123.723 Marintoc|13.735 124.106 Manamrag|12.056 123.646 Malbug|12.183 123.567 Magsalangi|13.719 123.668 Maagnas|13.859 123.767 Gibgos|14.331 122.494 Capalonga|12.218 123.531 Calachuchi|13.055 123.297 Cagmanaba|12.749 124.121 Bulusan|12.868 124.142 Barcelona|12.161 123.401 Bangad|12.037 123.194 Balud|12.474 123.498 Baleno|13.641 122.831 Bao|13.032 123.308 Badian|12.253 123.744 Armenia|12.549 123.734 Luna|12.817 123.833 Aguada",
  "PH|Cagayan Valley": "18.313 121.768 Paddaya|18.288 121.833 Buguey",
  "PH|Calabarzon": "14.565 121.618 Tignoan|13.181 122.624 Talisay|14.105 122.202 Santa Cecilia|14.934 121.817 Panukulan|13.216 122.543 Pagsañgahan|14.717 122.374 Casuguran|13.631 121.071 Ilihan|13.412 122.485 Yuni|14.976 122.043 Karligan|13.816 122.516 Capuluan|13.609 121.297 Balibago",
  "PH|Caraga": "9.209 126.176 Tigao|9.819 125.616 Talisay|8.713 126.208 Salvacion|9.186 126.171 Mabahin|9.618 125.402 Malimono|9.234 126.064 Lanuza|9.956 125.593 Dinagat|9.28 126.191 Cortes|9.266 126.188 Burgos|10 125.5 Basilisa|8.159 126.434 Barcelona",
  "PH|Central Luzon": "15.221 121.411 Umiray|16.14 121.957 Dinalongan|14.454 120.591 Cabcaben",
  "PH|Central Visayas": "10.968 123.924 Tambongon|10.851 123.877 Tabonok|10.821 123.869 Tabuelan|10.786 123.847 Putat|10.121 124.553 Pitogo|10.901 123.892 Maravilla|10.597 124.282 Himensulan|11.333 123.9 Hagdan|9.606 124.163 Dimiao|10.157 124.044 Cabul-an|10.838 124.03 Borbon|10.086 124.594 Aguining",
  "PH|Davao Region": "6.478 126.108 Tiblawan|6.39 126.146 Surup|5.662 125.462 Sugal|7.119 126.488 San Ignacio|6.361 126.178 Pondaguitan|5.633 125.435 Nuing|6.548 126.095 Magdug|6.519 126.094 Luzon|7.349 125.778 Libuganon|6.704 126.088 La Union|6.144 125.701 Lapuan|6.087 125.702 Lamitan|6.333 125.646 Lais|7.693 126.549 Kinablangan|6.123 125.7 Kalian|5.723 125.499 Kalbay|5.614 125.432 Butulan|5.572 125.406 Bukid|6.868 126.328 Bobon|5.573 125.354 Balangonan|7.452 126.584 Baculin|6.923 125.776 San Remigio",
  "PH|Eastern Visayas": "11.77 125.022 Wright|12.29 124.353 Viriato|11.566 124.928 Villareal|11.701 124.472 Tucdao|10.251 124.983 Tomas Oppus|11.81 125.454 Sulat|10.936 125.826 Sulangan|10.529 125.162 Silago|11.71 125.018 San Sebastian|9.913 125.277 San Ricardo|11.754 125.456 San Julian|10.267 125.176 San Juan|12.167 124.43 San Joaquin|10.06 125.161 San Francisco|10.567 124.764 Plaridel|9.944 125.249 Pintuyan|12.191 124.401 Piña|11.78 125 Motiong|11.87 125.428 Mantang|12.11 124.479 Malajog|12.237 124.375 Malaga|10.158 125.118 Liloan|10.301 125.056 Libagon|11.679 124.357 Kawayan|10.352 125.251 Hinundayan|10.394 125.198 Hinunangan|10.584 125.185 Hingatungan|11.326 125.619 Hernani|11.246 125.539 General MacArthur|10.832 124.752 Caridad|11.484 124.592 Bunga|10.277 125.263 Anahawan|11.62 124.382 Almeria",
  "PH|Ilocos": "17.333 120.433 Tamorong|17.086 120.452 Santa Cruz|17.919 120.446 Pagsanahan Norte|15.962 119.766 Ilioilio|18.473 120.576 Davila|16.722 120.353 Bacnotan",
  "PH|Mimaropa": "9.192 117.814 Tagusao|12.307 122.586 Taclobo|8.713 117.35 Tagbita|12.304 122.6 San Fernando|10.561 119.308 New Agutaya|13.323 121.303 Naujan|12.66 120.892 Ligaya|8.994 118.051 Iraray|9.549 118.647 Inagauan|13.329 121.311 Estrella|12.384 122.499 España|12.398 122.094 Concepcion|11.035 119.714 Casian|10.181 119.236 Caramay|9.169 118.224 Calatugas|9.14 117.782 Bunog|11.743 120.171 Bulalacao|12.646 120.91 Banos|12.714 121.512 Anilao|10.612 119.327 Alemanguan|12.229 121.228 Alibug",
  "PH|Negros Island Region": "9.924 123.17 Tayasan|9.85 123.133 Tampocon|9.249 122.876 Nagbalaye|9.221 122.886 Manalongon|9.95 122.448 Linaon|9.98 122.481 Kaliling|9.86 122.402 Bulata|9.859 123.144 Ayungon",
  "PH|Northern Mindanao": "9 124.881 Talisayan|8.316 124.255 Dalipuga|8.902 125.188 Consuelo|9.004 124.852 Balingoan",
  "PH|Soccsksargen": "5.701 125.281 Pangyan|6.21 124.189 Palimbang|6.12 124.355 Malisbeng|6.095 124.403 Maguling|5.934 124.736 Maan|5.916 124.787 Lumuyon|5.875 124.888 Lumatil|5.885 124.849 Lumazal|5.938 124.725 Kling|5.889 124.829 Katubao|5.718 125.254 Burias",
  "PH|Western Visayas": "11.907 122.001 Unidos|12.007 121.412 Tinogboc|11.459 123.25 San Fernando|10.486 122.044 Lawigan|11.588 123.326 Lantangan|11.865 121.44 Jarigue|11.633 123.35 Granada|11.596 123.338 Gabi|11.933 121.96 Caticlan|11.931 121.548 Caluya|11.035 122.942 Bay-ang",
  "PH|Zamboanga Peninsula": "6.987 121.927 Talisayan|6.028 121.894 Tabiauan|7.028 121.925 Sinubong|7.656 123.461 San Pablo|5.888 121.312 Pitogo|5.557 120.772 Parian Dakula|5.914 120.906 Parang|6.303 120.584 Simbahan|5.95 121.2 New Panamao|7.019 122.201 Manicahan|7.208 121.942 Malayal|5.933 121.025 Maimbung|5.917 121.133 Mahala|7.216 121.952 Lintangan|7.12 121.911 Limpapa|7.361 122.366 Limaong|7.1 121.904 Labuan|5.876 121.291 Kanlagay|6.009 120.907 Kagay|7.098 122.239 Bolong|5.938 120.874 Bawison|8.155 122.931 Leon Postigo|5.845 121.154 Tunggol|5.91 121.094 Talipaw|5.905 120.957 Kulase|5.92 121.363 Kalang",
  "PK|Sindh": "24.144 67.451 Keti Bandar",
  "PM|": "47.097 -56.381 Miquelon",
  "PN|": "-25.066 -130.101 Adamstown",
  "PW|Aimeliik": "7.446 134.477 Ngchemiangel",
  "PW|Angaur": "6.906 134.13 Angaur State",
  "PW|Kayangel": "8.082 134.717 Kayangel",
  "PW|Ngatpang": "7.488 134.486 Ngereklmadel",
  "PW|Peleliu": "7.042 134.256 Kloulklubed",
  "RU|Arkhangelskaya": "63.608 40.511 Samoded|61.053 43.9 Ileza",
  "RU|Chukotka": "69.36 178.401 Leningradskiy",
  "RU|Kamchatka": "56.236 162.533 Ust’-Kamchatsk",
  "RU|Karelia": "65.769 31.089 Pyaozerskiy|62.48 33.685 Girvas",
  "RU|Komi": "63.23 52.89 Borovoy",
  "RU|Krasnodar Krai": "43.732 39.554 Vardane|43.957 39.279 Ashe",
  "RU|Leningradskaya Oblast'": "59.8 28.91 Sista-Palkino",
  "RU|Murmansk": "66.594 32.821 Poyakonda",
  "RU|Nenets": "67.982 52.946 Nel’min Nos|67.422 58.049 Khoreyver|69.758 61.666 Amderma",
  "RU|Primorye": "43.204 132.156 Emar",
  "RU|Sakha": "70.002 135.549 Ust-Kuyga|71.44 136.136 Nizhneyansk|65.735 150.894 Zyryanka|63.462 142.795 Oymyakon|66.455 143.223 Khonuu",
  "RU|Sakhalin Oblast": "48.272 142.625 Vostochnyy",
  "RU|St. Petersburg": "59.995 30.147 Lakhtinskiy",
  "RU|Tomsk Oblast": "60.429 77.864 Aleksandrovskoye",
  "RU|Yamalo-Nenets": "64.817 63.983 Ovgort|67.64 67.552 Laborovaya|66.333 70.383 Kutop’yugan|68.46 73.59 Mys-Kamennyy",
  "SB|Choiseul Province": "-6.711 156.397 Taro",
  "SB|Makira-Ulawa Province": "-10.454 161.92 Kirakira",
  "SB|Western Province": "-8.328 157.267 Munda",
  "SE|Blekinge": "56 14.733 Nogersund",
  "SE|Gotland": "57.705 18.803 Slite|57.718 18.801 Österby|57.49 18.134 Tofta",
  "SE|Gävleborg": "60.74 17.312 Bönan",
  "SE|Halland": "56.769 12.63 Steninge|57.238 12.122 Bua|57.424 11.936 Västra Hagen",
  "SE|Kalmar": "56.662 16.362 Kalmar",
  "SE|Skåne": "56.425 12.633 Torekov|55.343 13.37 Smygehamn|55.474 14.283 Skillinge|55.685 14.22 Kivik",
  "SE|Västra Götaland": "58.6 11.283 Fjällbacka",
  "SH|Saint Helena": "-15.925 -5.718 Jamestown|-15.937 -5.72 Half Tree Hollow|-15.945 -5.725 St. Paul's",
  "SH|Tristan da Cunha": "-37.068 -12.312 Edinburgh of the Seven Seas",
  "SJ|": "78.223 15.647 Longyearbyen|70.922 -8.719 Olonkinbyen",
  "SL|Western Area": "8.137 -13.193 Dublin",
  "SN|Ziguinchor": "12.35 -16.717 Cap Skirring",
  "SO|Awdal": "10.686 43.944 Lughaye",
  "SY|Tartus": "34.715 35.952 Al Ḩamīdīyah",
  "TC|East Caicos": "21.493 -71.533 Cockburn Harbour",
  "TC|Grand Turk": "21.461 -71.142 Cockburn Town|21.452 -71.144 Palm Grove",
  "TC|North Caicos": "21.954 -71.966 Whitby",
  "TH|Chon Buri": "12.924 100.788 Ban Ko Lan",
  "TH|Krabi": "7.74 98.772 Phi Phi Don",
  "TH|Phang Nga": "8.615 98.24 Ban Khao Lak",
  "TH|Satun": "6.568 99.625 Ban Ao Makham|6.702 99.665 Ta Lo Wow|6.627 99.617 Son|6.684 99.644 Pante Malakar",
  "TH|Surat Thani": "10.098 99.838 Koh Tao",
  "TH|Trat": "11.656 102.907 Ban Hat Lek",
  "TK|": "-9.385 -171.247 Fale old settlement",
  "TL|Viqueque": "-8.749 126.697 Irabin de Baixo",
  "TM|Balkan": "39.798 53.012 Gyzylsuw",
  "TO|Haapai": "-19.815 -174.354 Pangai|-19.753 -174.323 Fangale’ounga",
  "TO|Niuas": "-15.954 -173.796 Hihifo",
  "TO|Tongatapu": "-21.133 -175.05 Niutoua|-21.101 -175.338 Kolovai|-21.133 -175.067 Kolonga|-21.248 -175.11 Ha'asini|-21.264 -175.139 Fua'amotu|-21.113 -175.338 Fo‘ui",
  "TO|Vavau": "-18.645 -174.058 Longomapu",
  "TO|ʻEua": "-21.341 -174.957 'Ohonua",
  "TR|Antalya": "36.435 32.158 İshaklı|36.4 32.188 Keşaflı|36.69 31.624 Çenger|36.719 30.564 Beldibi|36.602 31.821 Türkler|36.649 31.704 Okurcalar",
  "TR|Aydın": "37.713 27.228 Güzelçamlı|37.617 27.183 Doğanbey",
  "TR|Balıkesir": "40.388 28.115 Yenice|40.463 27.626 Balıklı",
  "TR|Bursa Province": "40.36 29.023 Kurşunlu",
  "TR|Canakkale": "39.549 26.605 Küçükkuyu|39.493 26.333 Behram|40.418 27.066 Kemer|40.44 27.173 Aksaz",
  "TR|Hatay": "36.711 36.205 Karayılan",
  "TR|Istanbul": "41.481 28.298 Yalıköy|41.233 29.111 Rumelifeneri|41.245 29.04 Kumköy|41.03 28.454 Kumburgaz|41.151 29.769 Karacaköy|41.202 29.412 Sahilköy|41.194 29.44 Doğancılı|41.224 29.218 Çayağzı|41.138 29.857 Ağva|41.052 28.42 Celâliye",
  "TR|Kocaeli": "40.786 29.615 Hereke",
  "TR|Mersin": "36.188 33.662 Yeşilovacık|36.485 34.176 Ayaş|36.462 34.142 Kızkalesi|36.443 34.113 Narlıkuyu",
  "TR|Samsun": "41.31 36.601 Çaltı|41.269 36.539 Yalı",
  "TR|İzmir Province": "38.383 26.478 Ildır|38.935 26.934 Çandarlı|38.387 26.957 Bademli|38.072 26.921 Cumhuriyet",
  "TV|Niutao": "-6.108 177.334 Kulia Village",
  "TV|Nui": "-7.246 177.145 Tanrake Village",
  "TV|Nukufetau": "-8.027 178.314 Savave Village",
  "TV|Vaitupu": "-7.49 178.68 Asau Village|-7.49 178.693 Motufoua School",
  "TZ|Zanzibar North": "-5.99 39.377 Kiwengwa",
  "UA|Crimea": "45.217 33.16 Vitino",
  "UA|Kherson": "46.573 32.148 Stanislav|46.475 32.237 Rybalche",
  "UA|Odesa": "45.939 30.299 Kurortne",
  "UA|Zaporizhzhia": "46.665 36.801 Berdyanska Kosa",
  "US|Alabama": "30.494 -88.104 Bellefontaine",
  "US|Alaska": "56.813 -132.956 Petersburg|60.943 -149.166 Girdwood|59.947 -151.732 Happy Valley|63.857 -148.966 Healy|60.05 -151.668 Ninilchik|67.571 -162.965 Noatak|70.255 -148.337 Prudhoe Bay|62.324 -150.109 Talkeetna|63.337 -142.986 Tok|59.777 -151.831 Anchor Point|63.872 -145.218 Deltana|64.524 -146.902 Salcha|62.161 -149.851 Susitna North",
  "US|California": "32.847 -117.274 La Jolla|34.037 -118.636 Las Flores|33.982 -118.454 Marina del Rey|39.307 -123.799 Mendocino|33.991 -118.46 Venice|40.03 -124.073 Shelter Cove",
  "US|Florida": "24.597 -81.66 Big Coppitt Key|26.706 -82.159 Bokeelia|26.765 -82.051 Burnt Store Marina|26.522 -82.189 Captiva|30.24 -85.924 Laguna Beach",
  "US|Hawaii": "21.089 -157.023 Kaunakakai|21.58 -158.153 Mokulēia|21.873 -159.449 Po‘ipū|21.271 -157.707 Portlock|22.218 -159.479 Princeville|19.97 -155.837 Puako|21.1 -156.761 Waialua|20.849 -156.136 Wailua|20.758 -155.99 Hana|21.297 -157.672 Kalama Valley",
  "US|Maryland": "38.466 -76.477 Calvert Beach|38.461 -76.469 Long Beach|38.142 -76.507 Piney Point|38.704 -76.339 Tilghman Island",
  "US|New Jersey": "39.991 -74.064 Dover Beaches North",
  "US|New York": "40.591 -73.796 Arverne|40.738 -73.051 Bayport|40.576 -73.848 Belle Harbor|40.596 -73.768 Edgemere|40.913 -73.301 Fort Salonga|40.97 -72.562 Laurel|40.589 -73.625 Lido Beach|40.991 -72.534 Mattituck|41.036 -71.955 Montauk|40.572 -73.862 Neponsit|41.139 -72.303 Orient|40.592 -73.581 Point Lookout|40.561 -73.915 Rockaway Point|40.583 -73.828 Seaside|40.803 -72.615 Westhampton Beach",
  "US|North Carolina": "35.352 -75.51 Avon|35.219 -75.69 Hatteras|35.115 -75.981 Ocracoke",
  "US|Oregon": "44.808 -124.063 Depoe Bay|44.85 -124.047 Lincoln Beach",
  "US|Texas": "29.478 -94.58 Bolivar Peninsula|28.448 -96.406 Port O'Connor",
  "US|Virginia": "37.504 -76.289 Gwynn",
  "US|Washington": "47.919 -122.554 Hansville|46.492 -124.052 Ocean Park|48.985 -123.078 Point Roberts|47.347 -124.293 Taholah",
  "VC|Charlotte Parish": "13.281 -61.118 Georgetown|13.256 -61.12 Byera Village|13.228 -61.128 Friendly Village",
  "VC|Grenadines Parish": "13.011 -61.235 Port Elizabeth|12.892 -61.185 Dovers",
  "VC|Saint David Parish": "13.291 -61.24 Chateaubelair|13.287 -61.245 Petit Bordel",
  "VE|Dependencias Federales": "11.948 -66.678 Los Roques",
  "VE|Vargas": "10.619 -66.382 La Sabana",
  "VE|Zulia": "10.954 -71.648 El Toro",
  "VG|Virgin Gorda": "18.448 -64.435 Spanish Town",
  "VN|An Giang": "10.019 104.015 An Thới|9.303 103.475 Thổ Châu",
  "VN|Da Nang City": "15.95 108.5 Tân Hiệp",
  "VN|Hai Phong": "20.131 107.731 Bạch Long Vĩ",
  "VN|Quảng Ninh": "21.451 107.756 Quảng Hà",
  "VU|Penama": "-15.286 167.991 Saratamata",
  "VU|Tafea": "-19.542 169.282 Isangel",
  "WF|Uvea": "-13.282 -176.175 Mata-Utu|-13.269 -176.166 Liku|-13.345 -176.215 Halalo|-13.293 -176.183 Falaleu|-13.247 -176.183 Alele",
  "WS|A'ana": "-13.9 -172.057 Samatau|-13.914 -172.011 Levī",
  "WS|Aiga-i-le-Tai": "-13.832 -172.036 Mulifanua",
  "WS|Atua": "-14.036 -171.68 Vaovai|-14.029 -171.698 Saleilua|-14.032 -171.648 Matavai|-14.038 -171.678 Matautu|-14.043 -171.57 Lotofaga",
  "WS|Tuamasaga": "-14.009 -171.777 Si’umu",
  "YE|Aden": "12.739 44.884 Al Burayqah",
  "YE|Al Hudaydah": "15.308 42.671 Aş Şalīf|15.703 42.691 Al Luḩayyah|13.807 43.249 Al Khawkhah",
  "YE|Al Mahrah Governorate": "15.211 51.246 Sayḩūt|16.634 53.034 Ḩawf|15.59 52.101 Ḩaşwayn",
  "YE|Muhafazat Hadramaout": "14.76 49.605 Ash Shiḩr|15.035 50.479 Ar Raydah|14.364 48.98 Burūm",
  "YE|Soqatra": "12.69 53.487 Qalansīyah",
  "YE|Ta‘izz": "12.943 43.41 Dhubāb",
  "ZA|Eastern Cape": "-32.682 28.376 Kei Mouth|-33.29 27.475 Hamburg|-32.845 28.116 Cintsa Mouth West|-34.16 24.826 St Francis Bay|-34.012 25.366 Clarendon Marine",
  "ZA|KwaZulu-Natal": "-29.592 31.165 Westbrook|-29.663 31.121 eMdloti|-29.639 31.131 La Mercy|-30.572 30.574 Hibberdene|-30.052 30.885 eManzimtoti|-29.614 31.153 Tongaat Beach",
  "ZA|Northern Cape": "-29.252 16.87 Port Nolloth",
  "ZA|Western Cape": "-34.667 20.231 Arniston|-33.344 18.162 Yzerfontein|-32.81 17.891 Paternoster|-31.817 18.237 Doringbaai"
}

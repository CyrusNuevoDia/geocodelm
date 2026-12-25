/** One area of China, Japan, Taiwan, Hong Kong or Macau. The list is in preorder: a country, its first region, everything in that region, and so on. */
export type Area = {
  /** As written there, with its ending: 来凤县, 北区. */
  local: string
  /** In Latin letters, without the ending. Pinyin that follows from the characters isn't stored. */
  latin: string
  /** 0 is the country, 1 a first-level region, 2 a prefecture or a Japanese county, 3 a county, city or ward, 4 a township. */
  level: number
  parent: Area | undefined
  country: string
  lat: number
  lng: number
  /** Larger for places more people mean, to order namesakes. */
  weight: number
  /** Other names, written like `local`. */
  also: string[]
}
/** `clash` marks names that are also a town in the other place its state's letters stand for: Washington, South Africa, the Northwest Territories. */
export type Suburb = { name: string; lat: number; lng: number; clash: boolean }
export type Data = { areas: Area[]; fold: Map<string, string>; pinyin: Map<string, string>; suburbs: Suburb[][]; councils: Suburb[][] }

export const COUNTRIES = ["CN", "JP", "TW", "HK", "MO"]
/** In the order of the file's lists. The number is the first digit of the state's postcodes, apart from a few. */
export const STATES = [
  { code: "NSW", name: "New South Wales", post: /^(?:1|2(?!6[01]|9[01]))/ },
  { code: "VIC", name: "Victoria", post: /^[38]/ },
  { code: "QLD", name: "Queensland", post: /^[49]/ },
  { code: "SA", name: "South Australia", post: /^5/ },
  { code: "WA", name: "Western Australia", post: /^6/ },
  { code: "TAS", name: "Tasmania", post: /^7/ },
  { code: "NT", name: "Northern Territory", post: /^0[89]/ },
  { code: "ACT", name: "Australian Capital Territory", post: /^(?:02|2(?:6[01]|9[01]))/ },
]
/** Degrees per step. The areas' positions count from the area above. */
export const AREA_STEP = 0.02

/** The file is these parts, each after its length in four bytes. Text and numbers are kept apart because that packs better. */
export const PARTS = ["fold", "pinyin", "names", "latin", "also", "levels", "places", "suburbs", "suburbPlaces", "councils", "councilPlaces"] as const

export function openData(bytes: Uint8Array): Data {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const part = {} as Record<(typeof PARTS)[number], Uint8Array>
  let at = 0
  for (const name of PARTS) {
    const size = view.getUint32(at, true)
    part[name] = bytes.subarray(at + 4, at + 4 + size)
    at += 4 + size
  }
  const lines = (name: (typeof PARTS)[number]) => new TextDecoder().decode(part[name]).split("\n")
  /** Whole numbers, stored as all high bytes and then all low bytes. */
  const numbers = (from: Uint8Array) => {
    const count = from.length / 2
    return Int16Array.from({ length: count }, (_, i) => (from[i] << 8) | from[count + i])
  }

  const fold = new Map<string, string>()
  const pairs = [...lines("fold")[0]]
  for (let i = 0; i < pairs.length; i += 2) fold.set(pairs[i], pairs[i + 1])
  const [chars, sounds] = lines("pinyin")
  const pinyin = new Map<string, string>()
  const readings = sounds.split(" ")
  ;[...chars].forEach((c, i) => pinyin.set(c, readings[i]))

  const areas: Area[] = []
  const [locals, latins, others, placed] = [lines("names"), lines("latin"), lines("also"), numbers(part.places)]
  const above: Area[] = []
  locals.forEach((local, i) => {
    const level = part.levels[i] & 7
    const parent = above.slice(0, level).findLast(Boolean)
    const country = parent?.country ?? latins[i]
    const area: Area = {
      local, level, parent, country,
      latin: latins[i] || soundOf(stem(local), pinyin),
      lat: (parent?.lat ?? 0) + placed[i] * AREA_STEP,
      lng: (parent?.lng ?? 0) + placed[locals.length + i] * AREA_STEP,
      weight: part.levels[i] >> 3,
      also: others[i] ? others[i].split(",") : [],
    }
    above.length = level
    above[level] = area
    areas.push(area)
  })

  const places = (names: "suburbs" | "councils", spots: "suburbPlaces" | "councilPlaces") => {
    const all = numbers(part[spots])
    const step = 0.02
    let i = 0
    return lines(names).map((line) => {
      let last = ""
      return line.split(",").map((packed) => {
        // Each name begins with how many letters it shares with the one before.
        const clash = packed.endsWith("!")
        const name = last.slice(0, packed.charCodeAt(0) - 48) + packed.slice(1, clash ? -1 : undefined)
        last = name
        const spot = i++
        return { name, clash, lat: all[spot] * step, lng: all[all.length / 2 + spot] * step + 130 }
      })
    })
  }
  return { areas, fold, pinyin, suburbs: places("suburbs", "suburbPlaces"), councils: places("councils", "councilPlaces") }
}

/** Pinyin without tones, run together, the first letter large. */
export function soundOf(name: string, pinyin: Map<string, string>) {
  const sound = [...name].map((c) => pinyin.get(c) ?? "").join("")
  return sound && sound[0].toUpperCase() + sound.slice(1)
}

const PEOPLES = "壮|回|维吾尔|苗|彝|土家|藏|蒙古|侗|布依|瑶|白|朝鲜|哈尼|黎|哈萨克|傣|畲|傈僳|东乡|仡佬|拉祜|佤|水|纳西|羌|土|仫佬|锡伯|柯尔克孜|景颇|达斡尔|撒拉|布朗|毛南|塔吉克|普米|怒|保安|裕固|独龙|鄂温克|鄂伦春|满|各"
/** What a name can end in. Folded, so 縣 is 县, and 県 is as it is in Japan. */
export const ENDING = new RegExp(`(?:(?:(?:${PEOPLES})族?)*自治[州县旗区]|特别行政区|(?:(?:${PEOPLES})族)+(?:乡|镇)|地区|林区|矿区|街道|苏木|[省市县区州盟旗镇乡都府県町村郡])$`)
/** The name without its ending, or all of it where one character would be left. */
export function stem(name: string) {
  const short = name.replace(ENDING, "")
  return short.length > 1 ? short : name
}

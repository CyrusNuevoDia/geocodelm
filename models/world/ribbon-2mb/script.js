const alphabet = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "yo",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
  і: "i",
  є: "ye",
  ј: "j",
  љ: "lj",
  њ: "nj",
  ћ: "c",
  ђ: "d",
  ґ: "g",
  ў: "u",
  џ: "dz",
  α: "a",
  β: "v",
  γ: "g",
  δ: "d",
  ε: "e",
  ζ: "z",
  η: "i",
  θ: "th",
  ι: "i",
  κ: "k",
  λ: "l",
  μ: "m",
  ν: "n",
  ξ: "x",
  ο: "o",
  π: "p",
  ρ: "r",
  σ: "s",
  ς: "s",
  τ: "t",
  υ: "y",
  φ: "f",
  χ: "ch",
  ψ: "ps",
  ω: "o",
}
export function variants(s) {
  const a = new Set()
  if (/[а-яα-ωії]/.test(s)) {
    const v = Array.from(s, (c) => alphabet[c] ?? c).join("")
    a.add(v)
    a.add(v.replace(/kh/g, "h").replace(/zh/g, "z").replace(/ch/g, "c").replace(/sh/g, "s").replace(/ts/g, "c"))
    a.add(v.replace(/ya/g, "ia").replace(/yu/g, "iu").replace(/iy$/, "y"))
    a.add(v.replace(/ii$/, "iy").replace(/skii/, "skiy").replace(/iya$/, "ia"))
    a.add(v.replace(/v/g, "w").replace(/kh/g, "ch").replace(/sh/g, "sch").replace(/ts/g, "z").replace(/ai/g, "ei"))
    a.add(v.replace(/g/g, "h").replace(/i/g, "y"))
    a.add(v.replace(/ou/g, "u").replace(/ai/g, "e").replace(/mp/g, "b").replace(/nt/g, "d"))
  } else if (/[a-z]/.test(s)) {
    a.add(s.replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u").replace(/gj/g, "d"))
    a.add(s.replace(/(.)\1/g, "$1"))
    a.add(
      s.replace(
        /(zhen|xiang|chen|shih|shi|cun|qu|hsien|xian|township|city|town|village|county|district|municipality|province|oblast|prefecture|region|airport|internationalairport|station|central|centre|center|downtown)$/,
        "",
      ),
    )
    a.add(
      s.replace(
        /^(cityof|villede|gmina|corregimiento|amphoe|gemeinde|santiagode|municipalityof|provincia|ciudadde|districtof|communeof|kommun|countyof|newtown)/,
        "",
      ),
    )
    a.add(s.replace(/(grad|abad|pur|burg|berg|ville|nagar|town)$/, ""))
    a.add(s.replace(/y/g, "i").replace(/j/g, "y").replace(/kh/g, "h").replace(/sh/g, "s").replace(/ch/g, "c"))
    a.add(s.replace(/v/g, "w").replace(/sh/g, "sch").replace(/k/g, "c"))
  }
  a.delete(s)
  a.delete("")
  return a
}

// Each suffix adds a constant cost to the previous sorted beam. Merge
// these sorted runs directly, breaking ties in prefix then suffix order.
const width = 256, positions = new Uint16Array(8)
const beams = [new Array(width), new Array(width)]
const costs = [new Int32Array(width), new Int32Array(width)]
export function romanize(s, visit) {
  if (!roman[s[0]] || s.length > 24) return
  let n = 1, side = 0
  beams[0][0] = ""
  costs[0][0] = 0
  for (const c of s) {
    const options = roman[c]
    if (!options) return
    positions.fill(0)
    const from = beams[side], to = beams[1 - side], scores = costs[side], next = costs[1 - side]
    const count = Math.min(width, n * options.length)
    for (let j = 0; j < count; j++) {
      let best = Infinity, pos = 0, choice = 0
      for (let u = 0; u < options.length; u++) {
        const i = positions[u]
        if (i >= n) continue
        const value = scores[i] + options[u][1]
        if (value < best || value === best && i < pos) {
          best = value
          pos = i
          choice = u
        }
      }
      positions[choice]++
      to[j] = from[pos] + options[choice][0]
      next[j] = best
    }
    side = 1 - side
    n = count
  }
  for (let i = 0; i < n; i++) {
    const form = beams[side][i]
    if (form.length >= 3 && visit(form, 1)) return
  }
}
import roman from "./roman.json" with { type: "json" }

import rules from "./rules.json" with { type: "json" }
export function respell(s, visit) {
  if (!/^[a-z]{4,36}$/.test(s)) return
  for (const [key, value] of rules) {
    if (key[0] === "^") {
      if (s.startsWith(key.slice(1)) && visit(value + s.slice(key.length - 1), 1)) return
    } else if (key.endsWith("$")) {
      if (s.endsWith(key.slice(0, -1)) && visit(s.slice(0, s.length - key.length + 1) + value, 1)) return
    } else {
      if (!key) continue
      let i = s.indexOf(key)
      while (i >= 0) {
        if (visit(s.slice(0, i) + value + s.slice(i + key.length), 1)) return
        i = s.indexOf(key, i + 1)
      }
    }
  }
}

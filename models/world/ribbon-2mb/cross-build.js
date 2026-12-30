import fs from "node:fs"
const votes = new Map()
for (const line of fs.readFileSync("../../../../datasets/geonames/cities500.txt", "utf8").split("\n")) {
  const field = line.split("\t")[3]
  if (!field || !/[一-龥]/.test(field)) continue
  const words = field.split(",")
  for (const alias of words) {
    const chars = alias.replace(/[ ·・-]/g, "")
    if (!/^[一-龥]{2,}$/.test(chars)) continue
    for (const word of words) {
      if (!/^[a-z -]+$/.test(word)) continue
      const p = word.split(/[ -]+/)
      if (p.length !== chars.length || p.some((v) => v.length > 6)) continue
      for (let i = 0; i < chars.length; i++) {
        const c = chars[i]
        if (!votes.has(c)) votes.set(c, new Map())
        const m = votes.get(c), sound = p[i]
        m.set(sound, (m.get(sound) || 0) + 1)
      }
    }
  }
}
const mappings = {}
for (const [c, v] of votes) {
  const [top, n] = [...v].sort((a, b) => b[1] - a[1])[0]
  if (n >= 1) mappings[c] = top
}
const scripts = [
  ["ᄀᄁᄂᄃᄄᄅᄆᄇᄈᄉᄊᄋᄌᄍᄎᄏᄐᄑᄒ", "g kk n d tt l m b pp s ss - j jj ch k t p h"],
  ["ᅡᅢᅣᅤᅥᅦᅧᅨᅩᅪᅫᅬᅭᅮᅯᅰᅱᅲᅳᅴᅵ", "a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i"],
  ["ᆨᆩᆪᆫᆬᆭᆮᆯᆰᆱᆲᆳᆴᆵᆶᆷᆸᆹᆺᆻᆼᆽᆾᆿᇀᇁᇂ", "g kk gs n nj nh d l lg lm lb ls lt lp lh m b bs s ss ng j ch k t p h"],
  [
    "ァアィイゥウェエォオカキクケコサシスセソタチッツテトナニヌネノハヒフヘホマミムメモャヤュユョヨラリルレロワヲンー",
    "a a i i u u e e o o ka ki ku ke ko sa shi su se so ta chi tsu tsu te to na ni nu ne no ha hi fu he ho ma mi mu me mo ya ya yu yu yo yo ra ri ru re ro wa wo n -",
  ],

  [
    "абвгдежзииклмнопрстуфхцчшщъыьэюяєіїґўћђљњјџ",
    "a b v g d e zh z i i k l m n o p r s t u f kh ts ch sh shch - y - eh ju ja ye i i g u c d lj nj j dz",
  ],
  [
    "ابتثجحخدذرزسشصضطظعغفقكلمنهويءةىپچژکگیہٹڈڑںھەےآؤئأإ",
    "a b t th j h kh d dh r z s sh s d t z ʿ gh f q k l m n h w y - t y p ch zh k g y h t d r n h h y a w y a a",
  ],
  ["אבגדהוזחטיךכלםמןנסעףפץצקרשת", "a b g d h w z h t y k k l m m n n s ʿ p p ts ts q r sh t"],
]
for (const [chars, values] of scripts) {
  const forms = values.split(" ")
  if (chars.length !== forms.length) throw Error(chars.length + " " + forms.length)
  Array.from(chars).forEach((c, i) => mappings[c] = forms[i] === "-" ? "" : forms[i])
}
console.log(Object.keys(mappings).length)
const grouped = {}
for (const [c, t] of Object.entries(mappings)) grouped[t] = (grouped[t] || "") + c
// Index BMP characters by code unit instead of allocating a property per character.
fs.writeFileSync(
  "cross.js",
  `const spell = [null], syllables = new Uint16Array(65536)
for (const [sound, chars] of Object.entries(${JSON.stringify(grouped)})) {
  const index = spell.push(sound) - 1
  for (let i = 0; i < chars.length; i++) syllables[chars.charCodeAt(i)] = index
}
` + fs.readFileSync("cross-transform.js"),
)

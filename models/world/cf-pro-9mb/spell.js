import { contexts } from "./common.js"

// Follow only 4-grams attested in the canonical place list. After using
// the second edit, the unchanged suffix must be legal all the way to
// the word boundary. This also handles two omitted letters.
export function repair(s, spell, visit) {
  if (!/^[a-z]{5,32}$/.test(s)) return
  const n = s.length
  // Once both edits are spent, only the next three transitions depend on
  // the corrected prefix. Later failures cannot be repaired by this path.
  let lastBad = -1,
    prefix = 0
  for (let i = 0; i <= n; i++) {
    const c = i === n ? 0 : s.charCodeAt(i) - 96
    if (!(spell[prefix] & (1 << c))) lastBad = i
    prefix = (prefix * 27 + c) % contexts
  }
  let remaining = 40000
  function search(i, prefix, word, left) {
    if (--remaining < 0) return
    if (!left) {
      if (i + 3 <= lastBad) return
      for (let p = i; p < n && p < i + 3; p++) {
        const c = s.charCodeAt(p) - 96
        if (!(spell[prefix] & (1 << c))) return
        prefix = (prefix * 27 + c) % contexts
      }
      if (i + 3 < n || spell[prefix] & 1) {
        const form = word + s.slice(i)
        if (form !== s) visit(form, 7)
      }
      return
    }
    const mask = spell[prefix]
    const x = s.charCodeAt(i) - 96
    if (i < n && mask & (1 << x)) search(i + 1, (prefix * 27 + x) % contexts, word + s[i], left)
    if (s[i] === s[i + 1] && i < n) search(i + 1, prefix, word, left - 1)
    if (i + 1 < n && s[i] !== s[i + 1]) {
      const y = s.charCodeAt(i + 1) - 96
      const mid = (prefix * 27 + y) % contexts
      if (mask & (1 << y) && spell[mid] & (1 << x))
        search(i + 2, (mid * 27 + x) % contexts, word + s[i + 1] + s[i], left - 1)
    }
    for (let bits = mask & ~1; bits; bits &= bits - 1) {
      const c = 31 - Math.clz32(bits & -bits)
      const ch = String.fromCharCode(c + 96)
      const next = (prefix * 27 + c) % contexts
      if (ch !== s[i - 1]) search(i, next, word + ch, left - 1)
      if (i < n && Math.abs(keyboard.indexOf(ch) - keyboard.indexOf(s[i])) === 1)
        search(i + 1, next, word + ch, left - 1)
    }
  }
  search(0, 0, "", 2)
}

// Check a proposed one-edit spelling before probing the ribbon. All
// spellings produced by edits() are ASCII letters, so no folding is needed.
export function possible(s, spell) {
  let prefix = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i) - 96
    if (!(spell[prefix] & (1 << c))) return false
    prefix = (prefix * 27 + c) % contexts
  }
  return (spell[prefix] & 1) !== 0
}

const keyboard = "qwertyuiop asdfghjkl zxcvbnm"
export function edits(s, spell, visit) {
  const n = s.length
  if (n < 3 || n > 34 || /[^a-z]/.test(s)) return
  let prefix = 0
  for (let i = 0; i <= n; i++) {
    const mask = spell[prefix]
    const l = s.slice(0, i),
      r = s.slice(i)
    if (i < n) {
      if (s[i - 1] !== s[i]) visit(l + r.slice(1), s[i + 1] === s[i] ? 2 : 1)
      if (i + 1 < n && s[i] !== s[i + 1]) visit(l + s[i + 1] + s[i] + r.slice(2), 3)
    }
    // Only emit letters that can follow this prefix in a canonical
    // name. After the first impossible transition, later edits are futile.
    for (let bits = mask & ~1; bits; bits &= bits - 1) {
      const j = 96 + 31 - Math.clz32(bits & -bits)
      const c = String.fromCharCode(j)
      if (c !== s[i - 1]) visit(l + c + r, 4)
      if (i < n && c !== s[i]) {
        const neighbor = Math.abs(keyboard.indexOf(c) - keyboard.indexOf(s[i])) === 1
        visit(l + c + r.slice(1), neighbor ? 5 : 6)
      }
    }
    const next = s.charCodeAt(i) - 96
    if (!(mask & (1 << next))) break
    prefix = (prefix * 27 + next) % contexts
  }
}

export function cross(k) {
  if (/^[a-z]+$/.test(k)) return k
  let word = ""
  for (const c of k) {
    const n = c.charCodeAt(0)
    if (n >= 0x900 && n < 0xd80 && k.length > 3) word += String.fromCharCode(0x900 + (n & 127))
    else word += spell[syllables[n]] ?? c
  }
  return word || k
}

export const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
export const postalKey = (text: string) => text.toUpperCase().replace(/[\s-]/g, "")
export const softC = /s(?=[iey])/i

export function isTransposition(a: string, b: string) {
  if (a.length !== b.length || a.length < 4) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  if (i + 1 >= a.length || a[i] !== b[i + 1] || a[i + 1] !== b[i]) return false
  for (let j = i + 2; j < a.length; j++) if (a[j] !== b[j]) return false
  return true
}

export function isOneEdit(a: string, b: string) {
  const d = a.length - b.length
  if (Math.abs(d) > 1 || Math.min(a.length, b.length) < 4) return false
  if (d === 0) {
    let diff = 0
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++diff > 1) return isTransposition(a, b)
    return diff === 1
  }
  const [sh, lg] = d < 0 ? [a, b] : [b, a]
  let i = 0, j = 0, skipped = false
  while (i < sh.length && j < lg.length) {
    if (sh[i] === lg[j]) { i++; j++ }
    else if (skipped) return false
    else { skipped = true; j++ }
  }
  return true
}

// A weak country prior for addresses containing no distinctive road type.
// Compare letter pairs with the global background. Saturate long streets
// so that a foreign street name cannot override a town and postal code.
export function addressLanguage(text, profiles) {
  const input = fold(text)
  if (!/^[a-z]{5,}$/.test(input)) return () => 0
  const cache = new Map()
  return (cc) => {
    if (cache.has(cc)) return cache.get(cc)
    const profile = profiles[cc]
    if (!profile) return 0
    let value = 0
    for (let i = 1; i < input.length; i++) {
      value += profile.charCodeAt((input.charCodeAt(i - 1) - 97) * 26 + input.charCodeAt(i) - 97) - 80
    }
    const score = Math.max(-2, Math.min(2, value / (4 * Math.sqrt(input.length))))
    cache.set(cc, score)
    return score
  }
}
import { fold } from "./common.js"

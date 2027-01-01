// The index narrows the set of tiles. The scorer always checks the original
// strings, so a hash collision can only cost a read.
export function hash(text, seed = 0) {
  for (let i = 0; i < text.length; i++) seed = Math.imul(seed, 131) + text.charCodeAt(i)
  seed = Math.imul(seed ^ seed >>> 16, 0x7feb352d)
  seed = Math.imul(seed ^ seed >>> 15, 0x846ca68b)
  return (seed ^ seed >>> 16) >>> 0
}

// Reordering the house number or moving the split between it and the
// street must leave the address in the same bucket.
export function words(text) {
  let key = 0
  for (const word of text.split(/\s+/)) {
    if (word && !/\p{N}/u.test(word)) key += hash(word)
  }
  return key >>> 0
}

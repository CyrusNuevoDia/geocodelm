// The index narrows the set of tiles. The scorer always checks the original
// strings, so a hash collision can only cost a read.
export function hash(text, seed = 0) {
  for (let i = 0; i < text.length; i++) seed = Math.imul(seed, 131) + text.charCodeAt(i)
  seed = Math.imul(seed ^ seed >>> 16, 0x7feb352d)
  seed = Math.imul(seed ^ seed >>> 15, 0x846ca68b)
  return (seed ^ seed >>> 16) >>> 0
}

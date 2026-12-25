/** Arabic writes its vowels only sometimes. */
export const plain = (word: string) => word.toLowerCase().replace(/[\u064b-\u065f\u0670\u0640]/g, "")

export function hash(text: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  return (h ^ (h >>> 13)) >>> 0
}
/** About one word in this many looks like it's in a list when it isn't. */
export const CHANCE = { common: 128, given: 256, usual: 256 }

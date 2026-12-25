/** Letters of a key: 0-9 are 1-10, a-z are 11-36, and 0 is "nothing". */
export const LETTERS = 37
export const letter = (code: number) => (code < 97 ? code - 47 : code - 86)

/** Every key in one tree, so a search shares work between names with a common beginning. */
export type Trie = {
  size: number
  child: Int32Array // first child, or 0
  next: Int32Array // next sibling, or 0
  char: Uint8Array
  best: Float32Array // highest prior at or below the node
  entry: Int32Array // first entry whose key ends here, or -1
  chain: Int32Array // next entry with the same key, or -1
}

/** `prior[i]` is the prior of the place that key i stands for. */
export function buildTrie(keys: string[], prior: Float32Array): Trie {
  let capacity = 16
  for (const key of keys) capacity += key.length
  const child = new Int32Array(capacity)
  const next = new Int32Array(capacity)
  const char = new Uint8Array(capacity)
  const best = new Float32Array(capacity)
  const entry = new Int32Array(capacity).fill(-1)
  const chain = new Int32Array(keys.length).fill(-1)
  let size = 1
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    if (!key) continue
    const p = prior[i]
    let node = 0
    if (p > best[0]) best[0] = p
    for (let j = 0; j < key.length; j++) {
      const c = letter(key.charCodeAt(j))
      let at = child[node]
      while (at && char[at] !== c) at = next[at]
      if (!at) {
        at = size++
        char[at] = c
        next[at] = child[node]
        child[node] = at
      }
      if (p > best[at]) best[at] = p
      node = at
    }
    chain[i] = entry[node]
    entry[node] = i
  }
  return { size, child, next, char, best, entry, chain }
}

export function walk(trie: Trie, key: string): number {
  let node = 0
  for (let j = 0; j < key.length && (node || !j); j++) {
    const c = letter(key.charCodeAt(j))
    let at = trie.child[node]
    while (at && trie.char[at] !== c) at = trie.next[at]
    if (!at) return 0
    node = at
  }
  return node
}

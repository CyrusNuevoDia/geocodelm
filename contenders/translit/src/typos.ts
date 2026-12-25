import { letter, type Trie } from "./trie.ts"

const MAX_DEPTH = 64

/**
 * Every key within `limit` edits of `query`, as (node, edits). An edit drops, adds, changes or swaps neighbouring letters.
 * Walks the trie with one row of the distance table per level, leaving a branch once its whole row is over the limit.
 */
export function typoSearch(trie: Trie) {
  const { child, next, char, entry } = trie
  const rows = Array.from({ length: MAX_DEPTH + 1 }, () => new Uint8Array(MAX_DEPTH + 1))
  const path = new Int32Array(MAX_DEPTH + 1)
  return (query: string, limit: number, found: (node: number, edits: number) => void) => {
    const n = query.length
    if (!n || n > MAX_DEPTH) return
    const q = Uint8Array.from(query, (c) => letter(c.charCodeAt(0)))
    for (let j = 0; j <= n; j++) rows[0][j] = j
    let depth = 1
    path[1] = child[0]
    while (depth) {
      const node = path[depth]
      if (!node) {
        if (--depth) path[depth] = next[path[depth]]
        continue
      }
      const c = char[node]
      const above = rows[depth - 1]
      const row = rows[depth]
      const from = Math.max(1, depth - limit)
      const to = Math.min(n, depth + limit)
      row[from - 1] = from === 1 ? depth : limit + 1
      let low = row[from - 1]
      for (let j = from; j <= to; j++) {
        let v = above[j - 1] + (q[j - 1] === c ? 0 : 1)
        if (j < depth + limit && above[j] + 1 < v) v = above[j] + 1
        if (row[j - 1] + 1 < v) v = row[j - 1] + 1
        if (depth > 1 && j > 1 && q[j - 1] === char[path[depth - 1]] && q[j - 2] === c && rows[depth - 2][j - 2] + 1 < v) v = rows[depth - 2][j - 2] + 1
        row[j] = v
        if (v < low) low = v
      }
      if (to < n) row[to + 1] = limit + 1
      if (to === n && row[n] <= limit && entry[node] >= 0) found(node, row[n])
      if (low <= limit && depth < MAX_DEPTH && child[node]) path[++depth] = child[node]
      else path[depth] = next[node]
    }
  }
}

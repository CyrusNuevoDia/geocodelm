import { pack } from "./pack.js"

// A point with hundreds of aliases can afford a shorter code than one
// with a single spelling. Split the heaviest range until the first byte
// selects one of 256 ranges. Each extra bit is stored only for its users.
export function encodeAliases(aliases, count, bits) {
  const counts = new Uint32Array(count)
  for (const id of aliases.values()) counts[id]++
  const ids = Array.from(counts.keys()).filter(i => counts[i]).sort((a, b) => counts[b] - counts[a])
  // Three suffix lengths fit in two bits per point with one state for
  // locations outside the alias index. Search all prefix allocations.
  const cumulative = new Uint32Array(ids.length + 1)
  for (let i = 0; i < ids.length; i++) cumulative[i + 1] = cumulative[i] + counts[ids[i]]
  let best = Infinity, short = 0, medium = 0
  for (let i = 0; i < 256; i++) for (let j = 0; j < 256 - i; j++) {
    const a = i * 16, b = a + j * 64
    if (b >= ids.length || b + (256 - i - j) * 256 < ids.length) continue
    const cost = 8 * aliases.size - 2 * (cumulative[a] + cumulative[b])
    if (cost < best) {
      best = cost
      short = i
      medium = j
    }
  }
  if (!Number.isFinite(best)) throw Error("Too many alias targets")
  const buckets = []
  let start = 0
  for (let i = 0; i < 256; i++) {
    const width = i < short ? 4 : i < short + medium ? 6 : 8
    buckets.push({ start, width })
    start += 1 << width
  }
  const classes = Buffer.alloc(Math.ceil(count / 4))
  const codes = new Uint32Array(count)
  const widths = buckets.map(b => b.width)
  for (const [w, group] of Map.groupBy(buckets, b => b.width)) {
    const points = group.flatMap(b => ids.slice(b.start, b.start + (1 << w))).sort((a, b) => a - b)
    const offset = widths.indexOf(w) << w
    for (const [j, id] of points.entries()) {
      codes[id] = offset + j
      classes[id >> 2] |= (w / 2 - 1) << (2 * (id & 3))
    }
  }
  const header = new Map(), tails = new Map()
  for (const [key, id] of aliases) {
    const w = 2 + 2 * ((classes[id >> 2] >> ((id & 3) * 2)) & 3)
    header.set(key, codes[id] >> w)
    if (w) {
      if (!tails.has(w)) tails.set(w, new Map())
      tails.get(w).set(key, codes[id] & ((1 << w) - 1))
    }
  }
  const parts = [pack(header, bits, 8)]
  for (const w of new Set(widths)) if (w) parts.push(pack(tails.get(w), 0, w))
  console.log({ targets: ids.length, buckets: Object.fromEntries([...Map.groupBy(widths, w => w)].map(([w,a])=>[w,a.length])) })
  return { parts, classes, widths }
}

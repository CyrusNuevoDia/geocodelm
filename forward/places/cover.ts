import { distanceKm } from "../../bench/places.ts"
import { columnsIn, cosine, rowLat } from "./reader.ts"

const EARTH = 12742

/**
 * Few discs of radius `km` that hold every point, with most points in the popular ones: the disc holding the most points
 * left over is taken again and again. Disc centres are lattice cells, numbered from `firstCell[row]`.
 */
export class Lattice {
  readonly rows: number
  readonly firstCell: Uint32Array
  readonly columns: Uint32Array
  readonly step: number
  private readonly km: number
  private readonly count: Uint32Array

  constructor(step: number, km: number) {
    this.step = step
    this.km = km
    this.rows = Math.round(180 / step)
    this.columns = Uint32Array.from({ length: this.rows }, (_, r) => columnsIn(r, step))
    this.firstCell = new Uint32Array(this.rows + 1)
    for (let r = 0; r < this.rows; r++) this.firstCell[r + 1] = this.firstCell[r] + this.columns[r]
    this.count = new Uint32Array(this.firstCell[this.rows])
  }

  private near(lat: number, lng: number, use: (cell: number) => void) {
    const reach = this.km / 111.19
    const chord = Math.sin(this.km / EARTH) ** 2
    const from = Math.max(0, Math.ceil((lat - reach + 90) / this.step - 0.5))
    const to = Math.min(this.rows - 1, Math.floor((lat + reach + 90) / this.step - 0.5))
    for (let r = from; r <= to; r++) {
      const at = rowLat(r, this.step)
      const n = this.columns[r]
      const up = Math.sin(((at - lat) * Math.PI) / 360) ** 2
      if (up > chord) continue
      const across = Math.min(1, Math.sqrt((chord - up) / (cosine(lat) * cosine(at))))
      const half = (Math.asin(across) * 360) / Math.PI
      const first = Math.ceil(((lng - half + 180) * n) / 360 - 0.5)
      const last = Math.min(first + n - 1, Math.floor(((lng + half + 180) * n) / 360 - 0.5))
      for (let c = first; c <= last; c++) use(this.firstCell[r] + (((c % n) + n) % n))
    }
  }

  /** For each point, the cell at the centre of its disc. */
  cover(lats: Float64Array, lngs: Float64Array): Uint32Array {
    const n = lats.length
    const { count } = this
    const starts = new Uint32Array(n + 1)
    let flat = new Uint32Array(Math.max(64, n * 80))
    let used = 0
    for (let i = 0; i < n; i++) {
      this.near(lats[i], lngs[i], (cell) => {
        if (used === flat.length) flat = Uint32Array.from({ length: used * 2 }, (_, k) => flat[k] ?? 0)
        flat[used++] = cell
        count[cell]++
      })
      starts[i + 1] = used
    }
    // Which points each touched cell reaches.
    const cells = [...new Set(flat.subarray(0, used))]
    const slot = new Map(cells.map((cell, i) => [cell, i]))
    const begins = new Uint32Array(cells.length + 1)
    cells.forEach((cell, i) => (begins[i + 1] = begins[i] + count[cell]))
    const fill = begins.slice()
    const points = new Uint32Array(used)
    for (let i = 0; i < n; i++) for (let k = starts[i]; k < starts[i + 1]; k++) points[fill[slot.get(flat[k])!]++] = i

    const shelves: number[][] = []
    cells.forEach((cell) => (shelves[count[cell]] ??= []).push(cell))
    const chosen = new Uint32Array(n).fill(0xffffffff)
    const size = new Map<number, number>()
    for (let height = shelves.length - 1; height > 0; height--)
      for (const cell of shelves[height] ?? []) {
        if (count[cell] !== height) {
          if (count[cell]) (shelves[count[cell]] ??= []).push(cell)
          continue
        }
        size.set(cell, height)
        const s = slot.get(cell)!
        for (let k = begins[s]; k < begins[s + 1]; k++) {
          const i = points[k]
          if (chosen[i] !== 0xffffffff) continue
          chosen[i] = cell
          for (let j = starts[i]; j < starts[i + 1]; j++) count[flat[j]]--
        }
      }
    // Points move to the most popular disc in reach, which makes the popular ones cheaper and empties others.
    for (let round = 0; round < 3; round++) {
      const next = new Map<number, number>()
      for (let i = 0; i < n; i++) {
        let [best, most] = [chosen[i], size.get(chosen[i]) ?? 0]
        for (let j = starts[i]; j < starts[i + 1]; j++) {
          const s = size.get(flat[j]) ?? 0
          if (s > most) [best, most] = [flat[j], s]
        }
        chosen[i] = best
        next.set(best, (next.get(best) ?? 0) + 1)
      }
      size.clear()
      for (const [cell, s] of next) size.set(cell, s)
    }
    for (const cell of cells) count[cell] = 0
    this.recentre(chosen, lats, lngs)
    return chosen
  }

  /** Moves each disc to the cell nearest the middle of its points that still reaches all of them. It costs no bits. */
  private recentre(chosen: Uint32Array, lats: Float64Array, lngs: Float64Array) {
    const members = new Map<number, number[]>()
    chosen.forEach((cell, i) => members.get(cell)?.push(i) ?? members.set(cell, [i]))
    for (const list of members.values()) {
      const origin = lngs[list[0]]
      let [lat, lng] = [0, 0]
      for (const i of list) {
        lat += lats[i] / list.length
        lng += (((lngs[i] - origin + 540) % 360) - 180) / list.length
      }
      lng = ((origin + lng + 540) % 360) - 180
      const candidates: { cell: number; km: number }[] = []
      this.near(lat, lng, (cell) => candidates.push({ cell, km: this.distance(cell, lat, lng) }))
      candidates.sort((a, b) => a.km - b.km)
      const best = candidates.find(({ cell }) => list.every((i) => this.distance(cell, lats[i], lngs[i]) <= this.km))
      if (best) for (const i of list) chosen[i] = best.cell
    }
  }

  private distance(cell: number, lat: number, lng: number) {
    let row = Math.max(0, Math.min(this.rows - 1, Math.floor((lat + 90) / this.step)))
    while (this.firstCell[row] > cell) row--
    while (this.firstCell[row + 1] <= cell) row++
    return distanceKm(lat, lng, rowLat(row, this.step), ((cell - this.firstCell[row] + 0.5) * 360) / this.columns[row] - 180)
  }
}

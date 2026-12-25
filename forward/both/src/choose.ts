/** An answer this close to the right place still counts as right. */
const KM = 25
const PER_DEGREE = 111.2
const RADIANS = Math.PI / 180
type Point = [lat: number, lng: number]

/** Good enough up to a few hundred kilometres. */
export function kilometres([lat, lng]: Point, [y, x]: Point) {
  const across = Math.abs(((x - lng + 540) % 360) - 180)
  return Math.hypot(y - lat, across * Math.cos(lat * RADIANS)) * PER_DEGREE
}

/**
 * The best candidate, and the score of an answer near it. Candidates near each other are one answer to most people, so they add
 * up what they have.
 */
export function choose(scores: number[], points: Point[]) {
  const top = Math.max(...scores)
  const shares = scores.map((score) => Math.exp(score - top))
  let best = 0
  let most = -1
  points.forEach((point, i) => {
    let mass = points.reduce((sum, other, j) => (kilometres(point, other) <= KM ? sum + shares[j] : sum), 0)
    // Within a group everyone's mass is about the same, and the best of them is the answer.
    mass += 1e-3 * shares[i]
    if (mass > most) [best, most] = [i, mass]
  })
  return { best, score: top + Math.log(most) }
}

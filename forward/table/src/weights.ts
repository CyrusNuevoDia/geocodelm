/** Costs in nats. Tuned on data/train/messy.jsonl, held-out training aliases and the tuning halves of the benchmarks (lab/tune.ts). */
export const weights = {
  /** Half-way between "queries follow population" and "every place is equally likely". */
  crowd: 0.9,
  alias: 1.6,
  abbreviated: 0.3,
  /** Answering with the biggest place in a region. */
  area: 5,
  joined: 1.5,
  /** For each letter that a name falls short of four. */
  brief: 1.5,
  /** Matching a spelling from another script. */
  otherScript: 1.6,
  shortened: 2,
  crossing: 1.9,
  number: 1,
  street: 1,
  filler: 1,
  link: 2,
  streetWord: 4,
  /** Any other word, and how much more it matters in a query with commas. */
  unknown: 9,
  listed: 4,
  streetName: 6,
  streetLater: 0.6,
  /** An answer in a country whose streets go by other words than the query's. */
  abroad: 4,
  code: 1,
  vagueCode: 2,
  mention: 1,
  hintSlack: 0.9,
  settled: 3,
  /** A match this cheap is a spelling on record. */
  exact: 1.8,
  slips: { slip: 3.3, neighbour: 4, alike: 6.5, other: 10 },
  misspelt: 0.5,
  /** Matches this much worse than a made-up name are not worth finding. */
  hopeless: 6,
  /** How much more an alias's toll weighs when the query also misspells it. */
  aliasSlips: 1.5,
  soundPrior: 0.8,
  familiar: 0.55,
  bit: 0.69,
  foreign: 4,
  confidence: [0.125, 0.466, 0.233, 0.095, -0.76, -0.515, -0.54],
  /** For tuning: attaches the numbers behind each answer. */
  explain: false,
}
Object.assign(weights, (globalThis as any).WEIGHTS)

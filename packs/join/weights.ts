// Fitted by build/fit.ts on tuning searches, in the order of the features in choose.ts. ALONE is for the packs by themselves, BOTH for when the
// package for the whole world was asked as well.
export type Weights = { rank: number[]; sure: number[] }
export const ALONE: Weights = {
  rank: [0.894, 0.654, 0.047, 1.013, -0.636, 0.664, 0, 0, 0, 0, -0.899, 0],
  sure: [-0.636, 0.203, 1.036, 0.685, -0.783, 0.455, -0.505, -0.613, 0, 0, 0, 0, 0, 0, 0.771, -1.154, 0, 0, 1.612, 0.423, -0.217, -0.238],
}
export const BOTH: Weights = {
  rank: [0.424, 0.691, 0.004, 1.814, -0.449, 0.097, 0.449, 0.036, 0.838, 0.164, -1.084, 0.291],
  sure: [-1.37, 0.383, 0.269, 0.423, -0.611, 0.977, -0.126, 0.19, -0.074, -0.103, 0.25, 0.138, -1.495, 0.399, 0.364, -1.155, -0.101, 0.238, 0.756, 0.375, 0.194, -0.287],
}

/** A place at the caller's point gains this much, and it fades with distance. Chosen with build/near.ts, where one caller in five is elsewhere. */
export const NEAR = { gain: 2.3, km: 100 }

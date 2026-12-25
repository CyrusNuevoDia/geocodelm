import { createHash } from "node:crypto"
import { fold } from "../../../bench/noise.ts"
/** Training aliases kept out of `build.ts hold`, and out of lab/em.ts, so that they can stand in for unseen ones. */
export const isHeldOut = (text: string) => createHash("sha256").update(`holdout:${fold(text)}`).digest()[0] < 13

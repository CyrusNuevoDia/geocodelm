// Right stretches, all put in the Gulf of Guinea. Exact and overlap stay at 100, place has to fall to 0.
import { open as perfect } from "./perfect.ts"
const lost = { lat: 0, lng: 0 }
export const open = () => ({
  places: (text: string) => perfect().places(text).map((p) => ({ ...p, ...lost })),
  forward: () => lost,
  candidates: () => [lost],
})

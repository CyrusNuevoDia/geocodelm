// Right places, but every stretch starts one letter late. Exact has to fall to 0 while overlap and place stay at 100 (one-letter names aside).
import { open as perfect } from "./perfect.ts"
export const open = () => ({ places: (text: string) => perfect().places(text).filter((p) => p.end - p.start > 1).map((p) => ({ ...p, start: p.start + 1, text: p.text.slice(1) })) })

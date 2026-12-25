// The areas in front of a town package, as extras/api would join them. package.sh puts both beside it.
import { open as openTowns } from "./towns/index.js"
import { isOnlyNumbers, meansArea, open as openAreas, parsePoint } from "./areas/index.js"

export async function open() {
  const [towns, areas] = await Promise.all([openTowns(), openAreas()])
  return {
    forward(text, options = {}) {
      const point = parsePoint(text)
      if (point) return { kind: "point", name: `${point.lat}, ${point.lng}`, region: null, country: null, ...point, confidence: 1 }
      if (isOnlyNumbers(text)) return null
      const area = areas.find(text, options)
      const town = towns.forward(text)
      return area && meansArea(text, area, town, options) ? area : town && { kind: "town", ...town }
    },
  }
}

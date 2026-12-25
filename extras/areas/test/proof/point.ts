// Takes the first two numbers of anything for a position, and answers a point even without any.
export const open = async () => ({
  forward(text: string) {
    const [lat = 0, lng = 0] = (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
    return { kind: "point", name: "", region: null, country: null, lat, lng }
  },
})

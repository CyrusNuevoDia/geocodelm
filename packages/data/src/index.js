import manifest from "./manifest.json" with { type: "json" }
export { manifest }
export const countries = Object.keys(manifest.files).filter(name => name.length === 2)
export const filesUrl = new URL("./files/", import.meta.url)

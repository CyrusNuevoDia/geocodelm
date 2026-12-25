import { create } from "./index.js"
import wasm from "./codec.wasm"
import head from "./head.json"
import weights from "./weights.bin"
import numbers from "./numbers.bin"
import names from "./names.bin"
import borders from "./borders.bin"

let package_
export default {
  async fetch(request) {
    package_ ??= await create({ "codec.wasm": wasm, "head.json": head, "weights.bin": weights, "numbers.bin": numbers, "names.bin": names, "borders.bin": borders })
    const [lat, lng] = new URL(request.url).searchParams.get("at").split(",").map(Number)
    return Response.json(package_.reverse(lat, lng))
  },
}

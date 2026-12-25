// node contenders/fuzzy/kernel.ts   ->   src/kernel.wasm.ts. Only needed after editing src/kernel.c.
// CLANG and WASM_LD override the tools; any LLVM with the wasm32 target works.
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const { CLANG = "clang", WASM_LD = "wasm-ld" } = process.env
const at = (path: string) => new URL(path, import.meta.url).pathname
const scratch = mkdtempSync(join(tmpdir(), "kernel-"))
const [object, wasm] = [join(scratch, "kernel.o"), join(scratch, "kernel.wasm")]
execFileSync(CLANG, ["--target=wasm32", "-msimd128", "-O3", "-ffreestanding", "-c", at("src/kernel.c"), "-o", object])
execFileSync(WASM_LD, ["--no-entry", "--strip-all", "--import-memory", "-z", "stack-size=16384", object, "-o", wasm])
writeFileSync(at("src/kernel.wasm.ts"), `// Generated from kernel.c by ../kernel.ts\nexport default "${readFileSync(wasm).toString("base64")}"\n`)
rmSync(scratch, { recursive: true })

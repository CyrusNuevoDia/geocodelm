import { existsSync, readFileSync } from "node:fs"

/** The files of a finished package that the name index is made from. */
export function read(folder: string) {
  const files: Record<string, ArrayBuffer> = {}
  for (const name of ["places.bin", "aliases.txt", "chinese.txt", "sounds.txt", "memory.bin"]) {
    const path = `${folder}/dist/${name}`
    if (!existsSync(path)) continue
    const bytes = readFileSync(path)
    files[name] = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer
  }
  return files
}

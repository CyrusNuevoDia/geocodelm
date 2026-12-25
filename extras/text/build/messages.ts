// The menus and messages of Chromium in one language. The cloud image has them, because playwright is installed there.
import { globSync, readFileSync } from "node:fs"

const LOCALE: Record<string, string> = { en: "en-US", pt: "pt-BR", zh: "zh-CN" }
/** Every message in one language. */
export function messages(language: string) {
  const [path] = globSync(`/root/.cache/ms-playwright/chromium-*/chrome-linux64/locales/${LOCALE[language] ?? language}.pak`)
  const pak = readFileSync(path)
  const [version, count] = [pak.readUInt32LE(0), pak.readUInt16LE(8)]
  if (version !== 5) throw Error(`${path} is version ${version}`)
  return Array.from({ length: count }, (_, i) => pak.subarray(pak.readUInt32LE(12 + 6 * i + 2), pak.readUInt32LE(12 + 6 * (i + 1) + 2)).toString("utf8"))
}


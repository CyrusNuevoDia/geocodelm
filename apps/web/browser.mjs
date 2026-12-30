import { existsSync, globSync } from "node:fs"
import { createRequire } from "node:module"
import { homedir } from "node:os"
import { join } from "node:path"

const require = createRequire(import.meta.url)
const latest = pattern => globSync(join(homedir(), pattern)).sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
export async function launch() {
  const failures = []
  for (const path of ["playwright", "playwright-core", ...latest(".bun/install/cache/playwright-core@*")]) {
    let chromium
    try { chromium = require(path).chromium } catch { continue }
    const executablePath = [chromium.executablePath(),
      ...latest("Library/Caches/ms-playwright/chromium-*/chrome-*/Chromium.app/Contents/MacOS/Chromium"),
      ...latest("Library/Caches/ms-playwright/chromium-*/chrome-*/*.app/Contents/MacOS/Google Chrome for Testing"),
      ...latest("Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell"),
    ].find(p => existsSync(p))
    try {
      const browser = await chromium.launch({ executablePath, headless: true })
      console.log("Chromium", browser.version(), "via", require.resolve(path))
      return browser
    } catch (error) { failures.push(error) }
  }
  throw new AggregateError(failures, "No runnable local Playwright/Chromium pair")
}

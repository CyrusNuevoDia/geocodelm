const locales = new Map<string, Intl.DisplayNames | null>()
export function displayName(code: string, language = "en") {
  // ICU versions disagree on the English name of PS. Preserve the SDK's spelling.
  if (code === "PS" && /^en(?:-|$)/i.test(language)) return "Palestinian Territories"
  try {
    if (!locales.has(language)) {
      if (locales.size >= 32) locales.clear()
      locales.set(language, Intl.DisplayNames?.supportedLocalesOf(language).length ? new Intl.DisplayNames(language, { type: "region", fallback: "none" }) : null)
    }
    return locales.get(language)?.of(code) ?? code
  } catch {
    return code
  }
}

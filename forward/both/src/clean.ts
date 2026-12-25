const MARKS: Record<string, string> = { grave: "\u0300", acute: "\u0301", circ: "\u0302", tilde: "\u0303", uml: "\u0308", ring: "\u030a", caron: "\u030c", cedil: "\u0327" }
const NAMED: Record<string, string> = { amp: "&", nbsp: " ", quot: '"', apos: "'", lt: "<", gt: ">", szlig: "ß", oslash: "ø", Oslash: "Ø", aelig: "æ", AElig: "Æ" }

/** Undoes what copying from a web page does to a name: tags, "Z&uuml;rich", and "KÃ¶ln", which is UTF-8 read as Latin-1. */
export function clean(text: string) {
  const plain = text
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/&#(x?)([\da-f]{1,6});/gi, (all, hex, digits) => { const code = parseInt(digits, hex ? 16 : 10); return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all })
    .replace(/&([a-z])(grave|acute|circ|tilde|uml|ring|caron|cedil);/gi, (_, letter, mark) => (letter + MARKS[mark.toLowerCase()]).normalize("NFC"))
    .replace(/&(\w+);/g, (all, name) => NAMED[name] ?? all)
  if (!/[Â-ß][\x80-\xbf]/.test(plain) || /[^\0-\xff]/.test(plain)) return plain
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(plain, (c) => c.charCodeAt(0)))
  } catch {
    return plain
  }
}

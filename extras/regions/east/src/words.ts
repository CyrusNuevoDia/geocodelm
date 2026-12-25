/** Small Latin letters and digits, single spaces: "O’Connor" is "oconnor", "Mt. Isa" is "mount isa". */
export const foldLatin = (text: string) =>
  text.normalize("NFKD").replace(/[\p{M}'’ʻ`]/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/\bmt\b/g, "mount").replace(/\bst\b/g, "saint").replace(/\bpt\b/g, "point")

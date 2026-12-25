/**
 * Rewrite rules as "from>to" separated by spaces. The longest match wins, and later sheets replace earlier rules for the same text.
 * "^" and "$" anchor to the ends of a word, and "c(ei)>s" applies only when the next letter is e or i.
 */
export function compile(...sheets: string[]) {
  type Rule = { from: string; start: boolean; end: boolean; ahead: string; to: string }
  const byText = new Map<string, Rule[]>()
  for (const sheet of sheets) {
    const own = new Map<string, Rule[]>()
    for (const rule of sheet.split(/\s+/).filter(Boolean)) {
      const [, start, from, ahead = "", end, to] = rule.match(/^(\^?)([^>($]+)(?:\(([^)]*)\))?(\$?)>(.*)$/)!
      own.set(from, [...(own.get(from) ?? []), { from, start: !!start, end: !!end, ahead, to }])
    }
    for (const [from, rules] of own) byText.set(from, rules)
  }
  const strictness = (r: Rule) => r.from.length * 4 + +r.start + +r.end + +!!r.ahead
  const byLetter = new Map<string, Rule[]>()
  for (const rule of [...byText.values()].flat().sort((a, b) => strictness(b) - strictness(a))) {
    const same = byLetter.get(rule.from[0])
    if (same) same.push(rule)
    else byLetter.set(rule.from[0], [rule])
  }

  return (text: string) => {
    let out = ""
    next: for (let i = 0; i < text.length; ) {
      for (const { from, start, end, ahead, to } of byLetter.get(text[i]) ?? []) {
        const after = text[i + from.length]
        if (from.length > 1 && !text.startsWith(from, i)) continue
        if (start && i > 0 && text[i - 1] !== " ") continue
        if (end && after !== undefined && after !== " ") continue
        if (ahead && (after === undefined || !ahead.includes(after))) continue
        out += to
        i += from.length
        continue next
      }
      i++
    }
    return out
  }
}

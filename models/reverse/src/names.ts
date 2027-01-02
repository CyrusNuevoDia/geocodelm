/** Names are stored in lower case. A 1 marks a letter whose case isn't the usual one for its place in the word. */
export const capitals = (name: string) =>
  name.replace(/(?<=^|[ \-'’‘ʻ(/.])(\x01?)([^])|\x01([^])/g, (_, mark, first, inner) => {
    const letter = inner ?? first
    const capital = letter.toUpperCase()
    return (inner || !mark) && capital.length === 1 ? capital : letter
  })

/** A colon stands on the line, and between figures it belongs at the middle of them. */
export const clock = (said: string) =>
  said.split(/(?<=\d)(:)(?=\d)/).map((part, i) =>
    part === ':' ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, always in this order
      <span key={i} className="aina-colon">
        :
      </span>
    ) : (
      part
    ),
  )

/** A 1 has as much white around it as an 8 has ink, so at the start of a line it is set a little to the left. */
export function Lead({ children }: { children: string }) {
  return <span className="aina-lead-one">{clock(children)}</span>
}

/**
 * A figure is set as in print: the number, with its unit and currency sign a size smaller. The space
 * between them stays in the text, for whoever copies it or hears it, and the margin is what shows.
 */
export function Figure({ children }: { children: string }) {
  // A code such as K-27 is one word, and has no unit.
  if (!/\d/.test(children) || /^[A-Za-z][\w-]*$/.test(children)) return children
  const parts = children.split(/([\d.,:/+−-]*\d[\d.,:/+−-]*)/).filter((p) => p.trim())
  return parts.map((part, i) => {
    if (/\d/.test(part)) return i === 0 && part.startsWith('1') ? <Lead key="lead">{part}</Lead> : clock(part)
    const last = i === parts.length - 1
    // A sign such as NT$ belongs to the number. A word before it, as in 第 7 章, is set as the one after it is.
    const before = /\p{Sc}\s*$|^[^\p{L}]*$/u.test(part) ? 'before' : 'word'
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, always in this order
      <small key={i} data-side={i ? (last ? 'after' : 'between') : before}>
        {i && part.startsWith(' ') ? <span> </span> : null}
        {part.trim()}
        {!last && part.endsWith(' ') ? <span> </span> : null}
      </small>
    )
  })
}

/**
 * A figure is set as in print: the number, with its unit and currency sign a size smaller. The space
 * between them stays in the text, for whoever copies it or hears it, and the margin is what shows.
 */
export function Figure({ children }: { children: string }) {
  if (!/\d/.test(children)) return children
  const parts = children.split(/([\d.,:/+−-]*\d[\d.,:/+−-]*)/).filter((p) => p.trim())
  return parts.map((part, i) => {
    if (/\d/.test(part)) return part
    const last = i === parts.length - 1
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, always in this order
      <small key={i} data-side={i ? (last ? 'after' : 'between') : 'before'}>
        {i && part.startsWith(' ') ? <span> </span> : null}
        {part.trim()}
        {!last && part.endsWith(' ') ? <span> </span> : null}
      </small>
    )
  })
}

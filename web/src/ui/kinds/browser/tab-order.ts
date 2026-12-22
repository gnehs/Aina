/** Where tabs stand in the row. The browser program lists them by age; the row keeps them where they were put. */
type Placed = { readonly id: string; readonly opener: string | null; readonly lane: string | null }

/** Tabs that stay keep their place. One that a tab opened comes right behind it and the others it opened. */
export function arrange(before: readonly string[], tabs: readonly Placed[]): string[] {
  const byId = new Map(tabs.map((x) => [x.id, x]))
  const row = before.filter((id) => byId.has(id))
  const standing = new Set(row)
  for (const x of tabs) {
    if (standing.has(x.id)) continue
    standing.add(x.id)
    const opener = x.opener === null ? undefined : byId.get(x.opener)
    let at = opener && opener.lane === x.lane ? row.indexOf(opener.id) : -1
    if (at < 0) {
      row.push(x.id)
      continue
    }
    const family = new Set([x.opener])
    for (at++; at < row.length; at++) {
      const next = byId.get(row[at] ?? '')
      if (!next || !family.has(next.opener)) break
      family.add(next.id)
    }
    row.splice(at, 0, x.id)
  }
  return row
}

/** What comes to the front when the tab there closes: the one that opened it, else the next, else the last. */
export function afterClosing(row: readonly Placed[], closed: string): string | null {
  const at = row.findIndex((x) => x.id === closed)
  const gone = row[at]
  if (!gone) return null
  const left = row.filter((x) => x.id !== closed && x.lane === gone.lane)
  const opener = left.find((x) => x.id === gone.opener)
  const next = row.slice(at + 1).find((x) => x.lane === gone.lane)
  return (next?.opener === gone.id || !opener ? (next ?? left.at(-1)) : opener)?.id ?? null
}

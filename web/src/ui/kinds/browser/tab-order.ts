/** Which tab comes to the front next. The browser program keeps the row (server/src/core/tab-row.ts). */
type Placed = { readonly id: string; readonly opener: string | null; readonly lane: string | null }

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

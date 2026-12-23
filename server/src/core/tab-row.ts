/**
 * The order of a browser's tabs. The browser program keeps it and saves it with them; a screen shows a
 * move before it hears back. Tabs are grouped by lane on screen, so only the order within a lane is seen.
 */
export type Placed = { readonly id: string; readonly lane: string | null; readonly opener: string | null }

/** The row with a new tab in it: at the end, or behind the tab that opened it and the others that one opened. */
export function placed(row: readonly Placed[], tab: Placed): string[] {
  const ids = row.map((x) => x.id)
  let at = row.findIndex((x) => x.id === tab.opener && x.lane === tab.lane)
  if (at < 0) return [...ids, tab.id]
  const family = new Set([tab.opener])
  for (at++; at < row.length; at++) {
    const next = row[at]
    if (!next || !family.has(next.opener)) break
    family.add(next.id)
  }
  ids.splice(at, 0, tab.id)
  return ids
}

/**
 * The row with `tab` in front of `before`, or at its end. Said by name and not by place, so that a tab
 * opened or closed meanwhile changes nothing; a name that is gone leaves the row as it is.
 */
export function movedBefore(ids: readonly string[], tab: string, before: string | null): readonly string[] {
  if (tab === before || !ids.includes(tab) || (before !== null && !ids.includes(before))) return ids
  const rest = ids.filter((id) => id !== tab)
  rest.splice(before === null ? rest.length : rest.indexOf(before), 0, tab)
  return rest
}

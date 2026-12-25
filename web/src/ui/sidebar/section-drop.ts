/**
 * Where a project dragged out of its section would land. Pure: what is on the screen is measured by
 * section-drag.ts and handed over.
 */

/** A project's row with the pages open under it. `last` is the key of the lowest of those rows. */
export type Block = {
  readonly id: string
  readonly top: number
  readonly bottom: number
  readonly key: string
  readonly last: string
}
/** A section on the screen, its heading included. */
export type Area = {
  readonly section: string
  readonly top: number
  readonly bottom: number
  readonly blocks: readonly Block[]
}
export type Landing = {
  /** null: over a section this project cannot go to. */
  readonly section: string | null
  /** The project it goes in front of, or null for the end. */
  readonly before: string | null
  /** The row the insertion line is drawn at. null where the section shows no row. */
  readonly line: { readonly key: string; readonly edge: 'before' | 'after' } | null
}

const nowhere: Landing = { section: null, before: null, line: null }

/**
 * null: over its own section, or over none, where the drag stays what it was. `gap` is the space above a
 * section, which counts as part of it. A row is split in two: above its middle goes in front of it, below
 * goes after. The heading and what is past the last row mean the end.
 */
export function landingAt(
  areas: readonly Area[],
  from: string,
  allowed: ReadonlySet<string>,
  y: number,
  gap = 0,
): Landing | null {
  const area = areas.find((a) => y >= a.top - gap && y < a.bottom)
  if (!area || area.section === from) return null
  if (!allowed.has(area.section)) return nowhere
  const { section, blocks } = area
  const last = blocks.at(-1)
  const end: Landing = { section, before: null, line: last ? { key: last.last, edge: 'after' } : null }
  const first = blocks[0]
  if (!first || y < first.top) return end
  const at = blocks.findIndex((b) => y < b.bottom)
  const over = blocks[at]
  if (!over) return end
  const behind = y < (over.top + over.bottom) / 2 ? over : blocks[at + 1]
  return behind ? { section, before: behind.id, line: { key: behind.key, edge: 'before' } } : end
}

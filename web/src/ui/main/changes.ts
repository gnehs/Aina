import { shownAgent } from '../../../../server/src/core/actor'
import type { Change } from '../../domain'

/** What a block looks like in the document, drawn beside its words. */
type Mark = 'heading' | 'bullet' | 'number' | 'todo' | 'done' | 'embed' | null
export type Plain = { readonly mark: Mark; readonly text: string; readonly embeds?: string }
type Row = Change['rows'][number]['after']

const LONGEST = 80
const short = (words: string) => {
  const line = words.replace(/\s+/g, ' ').trim()
  return line.length > LONGEST ? `${line.slice(0, LONGEST)}…` : line
}

type Json = null | string | number | boolean | readonly Json[] | { readonly [key: string]: Json }

/** Every word in a block, wherever its kind keeps them: runs of text, links, the cells of a table, nested items. */
function wordsIn(json: Json | undefined): string {
  if (Array.isArray(json)) return json.map(wordsIn).join('')
  if (typeof json !== 'object' || json === null) return ''
  const { text, content, rows, cells, children } = json as { readonly [key: string]: Json }
  if (typeof text === 'string') return text
  return [
    wordsIn(content),
    ...(Array.isArray(rows) ? rows.map(wordsIn) : []),
    ...(Array.isArray(cells) ? cells.map(wordsIn) : []),
    ...(Array.isArray(children) ? children.map(wordsIn) : []),
  ]
    .filter(Boolean)
    .join(' ')
}

const marks: Readonly<Record<string, Mark>> = {
  heading: 'heading',
  bulletListItem: 'bullet',
  numberedListItem: 'number',
  checkListItem: 'todo',
  embed: 'embed',
}

/** One block of a document as a reader knows it, without the signs of its Markdown. */
export function plainBlock(row: Row): Plain | null {
  if (!row || typeof row.md !== 'string') return null
  const embeds = /^!\[\]\(aina:\/\/\w+\/([\w-]+)[^)]*\)$/.exec(row.md)?.[1]
  if (embeds) return { mark: 'embed', text: '', embeds }
  if (typeof row.content !== 'string') return { mark: null, text: short(row.md) }
  const block = JSON.parse(row.content) as { readonly type?: string; readonly props?: { readonly checked?: boolean } }
  const mark = marks[block.type ?? ''] ?? null
  return { mark: mark === 'todo' && block.props?.checked ? 'done' : mark, text: short(wordsIn(block as Json)) }
}

const letters = (column: string) => [...column].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)
type Cell = { readonly name: string; readonly row: number; readonly column: number }
const cellAt = (name: string): Cell | null => {
  const [, column, row] = /^([A-Z]+)(\d+)$/.exec(name) ?? []
  return column && row ? { name, row: Number(row), column: letters(column) } : null
}

/** `工作表1!A1` … as whole rectangles by sheet: a block of changed cells reads as one place, A1:B24. */
export function rangesOf(cells: readonly string[]): { readonly tab: string; readonly ranges: readonly string[] }[] {
  const tabs = new Map<string, Cell[]>()
  for (const address of cells) {
    const at = address.lastIndexOf('!')
    const cell = cellAt(address.slice(at + 1))
    if (!cell) continue
    const tab = address.slice(0, Math.max(0, at))
    tabs.set(tab, [...(tabs.get(tab) ?? []), cell])
  }
  return [...tabs].map(([tab, found]) => ({ tab, ranges: rectangles(found) }))
}

function rectangles(cells: readonly Cell[]): string[] {
  const key = (row: number, column: number) => `${row}:${column}`
  const left = new Map(cells.map((c) => [key(c.row, c.column), c]))
  const out: string[] = []
  for (const from of [...cells].sort((a, b) => a.row - b.row || a.column - b.column)) {
    if (!left.has(key(from.row, from.column))) continue
    let right = from.column
    while (left.has(key(from.row, right + 1))) right++
    // Only rows as wide as this one: a heading above a table is a place of its own.
    const alike = (row: number) => {
      if (left.has(key(row, from.column - 1)) || left.has(key(row, right + 1))) return false
      for (let c = from.column; c <= right; c++) if (!left.has(key(row, c))) return false
      return true
    }
    let bottom = from.row
    while (alike(bottom + 1)) bottom++
    const last = left.get(key(bottom, right))?.name ?? from.name
    for (let r = from.row; r <= bottom; r++) for (let c = from.column; c <= right; c++) left.delete(key(r, c))
    out.push(last === from.name ? from.name : `${from.name}:${last}`)
  }
  return out
}

/** One line of the history: a change, or several that were one thing to whoever did them. */
export type Entry =
  | { readonly kind: 'one'; readonly change: Change }
  | { readonly kind: 'uploads' | 'reason'; readonly changes: readonly [Change, ...Change[]] }

export const changesIn = (e: Entry): readonly Change[] => (e.kind === 'one' ? [e.change] : e.changes)

/**
 * For the change where undoing a whole group is offered, that group: the first one shown of each that has several
 * edits. Whom an app is open to is not an edit, and nothing undoes it.
 */
export function groupsOf(all: readonly Change[], shown: readonly Change[]): ReadonlyMap<string, string> {
  const edits = (list: readonly Change[]) => list.filter((c) => c.kind === 'content')
  const first = new Map<string, string>()
  for (const c of edits(shown)) if (!first.has(c.groupId)) first.set(c.groupId, c.id)
  const seen = new Set<string>()
  const grouped = new Map<string, string>()
  for (const c of edits(all)) {
    const at = first.get(c.groupId)
    if (seen.has(c.groupId) && at) grouped.set(at, c.groupId)
    seen.add(c.groupId)
  }
  return grouped
}

const actorId = ({ actor }: Change) =>
  actor.kind === 'human' ? actor.userId : actor.kind === 'agent' ? shownAgent(actor).id : actor.source

const share = (a: Change, b: Change) => a.rows.some((x) => b.rows.some((y) => x.key[0] === y.key[0]))

/** Files uploaded one after another, and what Aina did for someone in many steps, saying why itself. */
function sameWork(a: Change, b: Change): 'uploads' | 'reason' | null {
  if (a.kind !== b.kind || a.groupId !== b.groupId || actorId(a) !== actorId(b)) return null
  if (a.action === 'files.upload' && b.action === 'files.upload') return 'uploads'
  return a.reason !== null && a.reason === b.reason && !a.reasonIsClaim && !b.reasonIsClaim ? 'reason' : null
}

export function entriesOf(changes: readonly Change[]): Entry[] {
  const out: Entry[] = []
  for (const change of changes) {
    const last = out.at(-1)
    const [before] = last ? changesIn(last).slice(-1) : []
    const work = before && sameWork(before, change)
    // A second version of a file is not one more file.
    const again = work === 'uploads' && last && changesIn(last).some((c) => share(c, change))
    const same = again ? null : work
    if (!last || !before || !same || (last.kind !== 'one' && last.kind !== same)) out.push({ kind: 'one', change })
    else if (last.kind === 'one') out[out.length - 1] = { kind: same, changes: [last.change, change] }
    else out[out.length - 1] = { ...last, changes: [...last.changes, change] }
  }
  return out
}

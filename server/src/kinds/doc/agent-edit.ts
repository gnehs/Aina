/**
 * An agent's edit, given as Markdown, onto the blocks it touches (decision 15-1 section 4). The agent
 * saw text, so what it left as it was is recognised by the text it saw, and what Markdown cannot show
 * (an empty paragraph) is never taken for something the agent removed.
 */
import type { DocBlock } from './blocks'
import { type Rendered, renumbered, type Span } from './serialize'

/** A block as it is stored now. The server hands in its rows, the Markdown editor what it has in hand. */
type Old = { readonly row: { readonly md: string }; readonly block: DocBlock }
type Placed<T extends Old> = Rendered & { readonly old: T | null }

const renderedOf = (s: Old): Rendered => ({ block: s.block, md: s.row.md })

export type TextEdit = {
  /** The blocks to rewrite, first and last index included. */
  readonly first: number
  readonly last: number
  /** Their Markdown as it is and as it should become. */
  readonly before: string
  readonly after: string
}

/** Not so for a paragraph or heading without text: Markdown has nothing for it. */
const isShown = (s: Span) => s.end > s.start

/**
 * Which blocks an edit of `markdown[at..at + length)` rewrites. An edit that reaches into the space
 * between two blocks rewrites both, unless it puts the same space back; so deleting the space joins them.
 */
export function editedBlocks(
  markdown: string,
  spans: readonly Span[],
  at: number,
  length: number,
  replace: string,
): TextEdit {
  let from = at
  let to = at + length
  let text = replace
  const shown = spans.flatMap((s, i) => (isShown(s) ? [{ ...s, i }] : []))
  const touched = shown.filter((s) => s.end > from && s.start < to)
  let [first, last] = [touched[0], touched.at(-1)]
  const tail = last ? markdown.slice(last.end, to) : ''
  if (last && tail && text.endsWith(tail)) {
    text = text.slice(0, -tail.length)
    to = last.end
  } else if (!last || tail) last = shown.find((s) => s.start >= to) ?? last
  const lead = first ? markdown.slice(from, first.start) : ''
  if (first && lead && text.startsWith(lead)) {
    text = text.slice(lead.length)
    from = first.start
  } else if (!first || lead) first = shown.findLast((s) => s.end <= from) ?? first
  first ??= last
  last ??= first
  if (!first || !last) throw new Error('editedBlocks: nothing is shown, so nothing can be found')
  return {
    first: first.i,
    last: last.i,
    before: markdown.slice(first.start, last.end),
    after: markdown.slice(first.start, from) + text + markdown.slice(to, Math.max(to, last.end)),
  }
}

/** Whether two texts are the same Markdown to whoever typed them; a line break at the end says nothing. */
export const sameText = (a: string, b: string) => a.replace(/\n+$/, '') === b.replace(/\n+$/, '')

const isNumbered = (b: { type: string } | undefined) => b?.type === 'numberedListItem'
/** What a block says, whatever number its neighbours give it. */
const keyOf = ({ block, md }: Rendered) => (isNumbered(block) ? renumbered(md, 1) : md)

/**
 * The blocks to put in place of `old`: a new block that says what an old one says *is* that old block,
 * untouched. The rest take the ids left over, in order, so an edited paragraph keeps its id, and extra
 * blocks keep the ids the parser gave them. Blocks the agent could not see stay next to the one they
 * follow, and go only when everything around them goes.
 *
 * A numbered item's `start` counts only at the head of a list. The agent reads "6." on an item that is
 * sixth because five come before it, so the number it writes back there is not a `start`.
 */
export function align<T extends Old>(
  old: readonly T[],
  fresh: readonly Rendered[],
  followsNumbered: boolean,
): Placed<T>[] {
  const anyShown = old.some((s) => s.row.md !== '')
  const candidates = old.filter((s) => !anyShown || s.row.md !== '')
  const free = new Set(candidates)
  const byKey = new Map<string, T[]>()
  for (const s of candidates) {
    const key = keyOf(renderedOf(s))
    const same = byKey.get(key)
    if (same) same.push(s)
    else byKey.set(key, [s])
  }
  for (const list of byKey.values()) list.reverse()
  const matched = fresh.map((f) => {
    const same = byKey.get(keyOf(f))?.pop() ?? null
    if (same) free.delete(same)
    return same
  })
  const leftovers = [...free].values()

  const placed = fresh.map((f, i): Placed<T> => {
    const { block } = f
    const old = matched[i] ?? leftovers.next().value ?? null
    const kept = matched[i] ? renderedOf(matched[i]) : null
    if (block.type !== 'numberedListItem') {
      if (kept) return { ...kept, old }
      return { ...f, block: { ...block, id: old?.block.id ?? block.id }, old }
    }
    const was = old?.block.type === 'numberedListItem' ? old.block.props.start : undefined
    const start = (i === 0 ? followsNumbered : isNumbered(fresh[i - 1]?.block)) ? was : block.props.start
    if (kept && (start ?? 1) === (was ?? 1)) return { ...kept, old }
    const { start: _, ...props } = block.props
    return {
      block: { ...block, id: old?.block.id ?? block.id, props: start === undefined ? props : { ...props, start } },
      md: renumbered(f.md, start ?? 1),
      old,
    }
  })

  if (!anyShown) return placed
  const at = new Map(placed.map((p, i) => [p.old, i]))
  const follow = new Map<number, T[]>()
  for (const [i, s] of old.entries()) {
    if (s.row.md !== '') continue
    const before = old.slice(0, i).findLast((x) => x.row.md !== '')
    const after = old.slice(i).find((x) => x.row.md !== '')
    const next = after && at.get(after)
    const spot = (before && at.get(before)) ?? (next === undefined ? undefined : next - 1)
    if (spot !== undefined) follow.set(spot, [...(follow.get(spot) ?? []), s])
  }
  const unseen = (i: number) => (follow.get(i) ?? []).map((s): Placed<T> => ({ ...renderedOf(s), old: s }))
  return [...unseen(-1), ...placed.flatMap((p, i) => [p, ...unseen(i)])]
}

import { describe, expect, test } from 'bun:test'
import type { Block } from './blocks'
import {
  type Editing,
  type Folded,
  fold,
  known,
  nothingYet,
  type Remote,
  resolved,
  type Save,
  type Synced,
  saved,
  sending,
  settled,
  toSend,
} from './sync'

const p = (id: string, words = id): Block => ({
  id,
  type: 'paragraph',
  props: {},
  content: words ? [{ type: 'text', text: words, styles: {} }] : [],
  children: [],
})
const li = (id: string, words = id, children: Block[] = []): Block => ({
  ...p(id, words),
  type: 'bulletListItem',
  children,
})

let made = 0
const editing: Editing = { composing: false, busy: null, newId: () => `new${++made}` }

/** What a client that read these blocks at version 1 knows. */
const at1 = (...blocks: Block[]): Synced => ({
  ...nothingYet,
  basis: 1,
  server: new Map(blocks.map((b) => [b.id, known(1, b)])),
  order: blocks.map((b) => b.id),
})
/** The server at version `basis`, sending every block's content. */
const now = (basis: number, ...blocks: Block[]): Remote => ({
  basis,
  ids: blocks.map((b) => b.id),
  revs: blocks.map(() => basis),
  blocks: new Map(blocks.map((b) => [b.id, b])),
})
function folded(r: Folded) {
  if (r.kind !== 'folded') throw new Error(r.kind)
  return r
}
const words = (doc: readonly Block[]) =>
  doc.map((b) => (b.content as { text: string }[]).map((c) => c.text).join('')).join('|')
const kidsOf = (b: Block | undefined) => (b?.children ?? []) as Block[]
const ids = (doc: readonly Block[]) => doc.map((b) => b.id)
/** `after` and whether content goes along, by block. */
const brief = (s: Save) => s.puts.map((x) => [x.blockId, 'content' in x, x.after] as const)

describe('fold', () => {
  const s = at1(p('a'), p('b'), p('c'))
  const doc = [p('a'), p('b'), p('c')]

  test('a block only the other side changed, added or deleted takes that side', () => {
    const r = folded(fold(s, doc, now(2, p('a', '改'), p('x'), p('c')), editing))
    expect(words(r.doc)).toBe('改|x|c')
    expect(r.synced).toMatchObject({ basis: 2, order: ['a', 'x', 'c'], clashes: [] })
    expect(toSend(r.synced, r.doc)).toEqual({ puts: [], deletes: [] })
  })

  test('what only this side changed stays, and is still to be sent', () => {
    const r = folded(fold(s, [p('a'), p('mine'), p('c', '我的')], now(2, p('a', '改'), p('b'), p('c')), editing))
    expect(words(r.doc)).toBe('改|mine|我的')
    expect(toSend(r.synced, r.doc)).toMatchObject({ puts: [{ blockId: 'mine' }, { blockId: 'c' }], deletes: ['b'] })
  })

  test('a block both changed is a clash: mine stays on screen and is not sent', () => {
    const r = folded(fold(s, [p('a'), p('b', '我'), p('c')], now(2, p('a'), p('b', '他'), p('c')), editing))
    expect(words(r.doc)).toBe('a|我|c')
    expect(r.synced.clashes).toEqual([{ id: 'b', mine: p('b', '我'), theirs: p('b', '他') }])
    expect(toSend(r.synced, r.doc)).toEqual({ puts: [], deletes: [] })
    // The other side changes it again: the clash shows the newest.
    const again = folded(fold(r.synced, r.doc, now(3, p('a'), p('b', '他又改'), p('c')), editing))
    expect(again.synced.clashes).toEqual([{ id: 'b', mine: p('b', '我'), theirs: p('b', '他又改') }])
    // It comes to say what mine says: nothing to choose.
    expect(folded(fold(again.synced, again.doc, now(4, p('a'), p('b', '我'), p('c')), editing)).synced.clashes).toEqual(
      [],
    )
  })

  test('deleting on one side and changing on the other is a clash both ways', () => {
    const gone = folded(fold(s, [p('a'), p('b', '我'), p('c')], now(2, p('a'), p('c')), editing))
    expect(gone.synced.clashes).toEqual([{ id: 'b', mine: p('b', '我'), theirs: null }])
    expect(ids(gone.doc)).toEqual(['a', 'b', 'c'])
    const mineGone = folded(fold(s, [p('a'), p('c')], now(2, p('a'), p('b', '他'), p('c')), editing))
    expect(mineGone.synced.clashes).toEqual([{ id: 'b', mine: null, theirs: p('b', '他') }])
    expect(ids(mineGone.doc)).toEqual(['a', 'c'])
    expect(toSend(mineGone.synced, mineGone.doc).deletes).toEqual([])
  })

  test('while an input method composes, nothing is taken in and the basis stays', () => {
    expect(fold(s, doc, now(2, p('a'), p('b', '他'), p('c')), { ...editing, composing: true })).toEqual({
      kind: 'wait',
    })
  })

  test('the block being typed in is not replaced: everything waits', () => {
    const typing = { ...editing, busy: 'b' }
    expect(fold(s, doc, now(2, p('a', '改'), p('b', '他'), p('c')), typing)).toEqual({ kind: 'wait' })
    expect(fold(s, doc, now(2, p('a', '改'), p('c')), typing)).toEqual({ kind: 'wait' })
    // Changes elsewhere need not wait.
    expect(fold(s, doc, now(2, p('a', '改'), p('b'), p('c')), typing)).toMatchObject({ kind: 'folded' })
  })

  test('a version that differs without its content asks for the whole doc', () => {
    expect(fold(s, doc, { ...now(9, p('a'), p('b'), p('c')), blocks: new Map() }, editing)).toEqual({ kind: 'reload' })
  })

  test('a save whose answer was lost is this person’s own, also after typing on', () => {
    const typed = [p('a'), p('b', '我'), p('new', '新')]
    const sent = sending(s, toSend(s, typed))
    const landed = now(2, p('a'), p('b', '我'), p('new', '新'))
    expect(folded(fold(sent, typed, landed, editing)).synced.clashes).toEqual([])
    const on = [p('a'), p('b', '我又寫'), p('new', '新的')]
    const r = folded(fold(sent, on, landed, editing))
    expect(r.synced.clashes).toEqual([])
    expect(words(r.doc)).toBe('a|我又寫|新的')
    expect(toSend(r.synced, r.doc)).toMatchObject({ puts: [{ blockId: 'b' }, { blockId: 'new' }], deletes: [] })
    // Someone wrote over it before it was read back: that is theirs.
    const later = { ...now(3, p('a'), p('b', '他'), p('new', '新')), revs: [1, 3, 2] }
    const over = folded(fold(sent, on, later, editing))
    expect(over.synced.clashes).toEqual([{ id: 'b', mine: p('b', '我又寫'), theirs: p('b', '他') }])
  })

  test('someone else saving what a lost save said does not make a paragraph vanish', () => {
    const nested = at1(li('a', 'a', [p('x')]))
    const doc = [li('a', 'a', [p('x')])]
    // Taken out of the list and sent, never answered (it did not arrive), then put back. Someone else
    // takes it out too, and changes the list item after.
    const sent = sending(nested, toSend(nested, [li('a'), p('x')]))
    const r = folded(fold(sent, doc, { ...now(3, li('a', '改'), p('x')), revs: [3, 2] }, editing))
    expect(words(r.doc)).toBe('改|x')
    expect(r.synced.clashes).toEqual([])
  })

  test('a lost save that can no longer be taken is forgotten', () => {
    const undone = sending(s, toSend(s, [p('a'), li('b', 'b', [p('c')])]))
    expect(undone.inDoubt).toHaveLength(1)
    const changed = folded(fold(undone, doc, now(2, p('a'), p('b'), p('c', '改')), editing))
    expect(changed.synced.inDoubt).toEqual([])
  })

  test('both orders survive: theirs, with new blocks after what they followed here', () => {
    const r = folded(fold(s, [p('a'), p('n1'), p('n2'), p('b'), p('c')], now(2, p('c'), p('a'), p('b')), editing))
    expect(ids(r.doc)).toEqual(['c', 'a', 'n1', 'n2', 'b'])
  })

  test('the blank paragraph the editor keeps at the end is no content and stays last', () => {
    const r = folded(fold(s, [...doc, p('blank', '')], now(2, p('a'), p('b'), p('c'), p('d')), editing))
    expect(ids(r.doc)).toEqual(['a', 'b', 'c', 'd', 'blank'])
    expect(toSend(r.synced, r.doc)).toEqual({ puts: [], deletes: [] })
  })

  test('a block two people moved into different lists stays in both, once under a new id', () => {
    const start = at1(li('a'), li('b'), li('c'))
    const here = [li('a'), li('c', 'c', [li('b', '我改過')])]
    const r = folded(fold(start, here, now(2, li('a', 'a', [li('b')]), li('c')), editing))
    const [a, c] = r.doc
    expect(a).toEqual(li('a', 'a', [li('b')]))
    const [kid] = kidsOf(c)
    expect(kid?.id).not.toBe('b')
    expect(words(kid ? [kid] : [])).toBe('我改過')
    expect(r.synced.clashes).toEqual([])
  })

  test('typing in a block someone else moved into a list keeps what was typed as its own block', () => {
    const start = at1(li('a'), li('b'))
    const r = folded(fold(start, [li('a'), li('b', '我正在改')], now(2, li('a', 'a', [li('b')])), editing))
    expect(words(r.doc)).toBe('a|我正在改')
    expect(r.doc[1]?.id).not.toBe('b')
    expect(r.synced.clashes).toEqual([])
    expect(toSend(r.synced, r.doc)).toMatchObject({ puts: [{ after: 'a' }], deletes: [] })
  })
})

describe('toSend', () => {
  const s = at1(p('a'), p('b'), p('c'), p('d'))

  test('only what is new, changed, moved or gone', () => {
    const doc = [p('a'), p('x'), p('d'), p('b', '改')]
    expect(brief(toSend(s, doc))).toEqual([
      ['x', true, 'a'],
      ['d', false, 'x'],
      ['b', true, undefined],
    ])
    expect(toSend(s, doc).deletes).toEqual(['c'])
  })

  test('a block is put after one the server will have, not after one held back by a clash', () => {
    const clash = folded(
      fold(s, [p('a'), p('b', '我'), p('n'), p('c'), p('d')], now(2, p('a'), p('c'), p('d')), editing),
    )
    expect(brief(toSend(clash.synced, clash.doc))).toEqual([['n', true, 'a']])
  })

  test('a clash holds back the blocks that share an id with it, in both directions', () => {
    const start = at1(li('a'), li('b'), li('z'))
    // b was put under a here and changed there: neither a's new content nor b's deletion may go alone.
    const r = folded(
      fold(start, [li('a', 'a', [li('b')]), li('z', '改')], now(2, li('a'), li('b', '他'), li('z')), editing),
    )
    expect(r.synced.clashes.map((c) => c.id)).toEqual(['b'])
    expect(toSend(r.synced, r.doc)).toMatchObject({ puts: [{ blockId: 'z' }], deletes: [] })
    const mine = resolved(r.synced, r.doc, 'b', 'mine', editing.newId)
    expect(toSend(mine.synced, mine.doc)).toMatchObject({ puts: [{ blockId: 'a' }, { blockId: 'z' }], deletes: ['b'] })
    const theirs = resolved(r.synced, r.doc, 'b', 'theirs', editing.newId)
    expect(ids(theirs.doc)).toEqual(['a', 'b', 'z'])
    expect(kidsOf(theirs.doc[0])[0]?.id).not.toBe('b')
  })

  test('a paste too large for one save goes in parts, each right after the last', () => {
    const paste = Array.from({ length: 4000 }, (_, i) => p(`n${i}`))
    const doc = [p('a'), ...paste, p('b', '改'), p('d')]
    let synced = s
    const sizes: number[] = []
    for (let rev = 2; ; rev++) {
      const save = toSend(synced, doc)
      if (!save.puts.length && !save.deletes.length) break
      sizes.push(save.puts.length)
      synced = saved(synced, save, rev)
    }
    expect(sizes).toEqual([1500, 1500, 1001])
    expect(synced.order).toEqual(ids(doc))
  })
})

test('after a save, what the server has is known exactly', () => {
  const s = at1(p('a'), p('b'), p('c'), p('d'))
  const doc = [p('d'), p('x'), p('a', '改'), p('c')]
  const save = toSend(s, doc)
  const next = saved(sending(s, save), save, 2)
  expect(next.order).toEqual(ids(doc))
  expect([...next.server.values()].map((k) => [k.block.id, k.rev]).sort()).toEqual([
    ['a', 2],
    ['c', 1],
    ['d', 2],
    ['x', 2],
  ])
  expect(next.inDoubt.length).toBe(0)
  // Not the next version: someone wrote in between, so nothing is assumed.
  const sent = sending(s, save)
  expect(saved(sent, save, 3)).toBe(sent)
})

test('typing what the other side says settles a clash', () => {
  const s = at1(p('a'))
  const r = folded(fold(s, [p('a', '我')], now(2, p('a', '他')), editing))
  expect(settled(r.synced, r.doc)).toBe(r.synced)
  expect(settled(r.synced, [p('a', '他')]).clashes).toEqual([])
})

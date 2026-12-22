/**
 * What an open sheet knows about its own edits, as one value changed only by the functions below. They
 * are pure, so every order of typing, answers, reloads and lost connections can be tried in a test.
 *
 * The screen always shows the server's sheet as of `basis`, plus this screen's own writes in `own`,
 * plus every edit in `sending` and `queue`. Everything here keeps that sentence true:
 *
 * - An edit is sent with the basis of the screen it was made on. `basis` moves only when the screen's
 *   content does (`shown`), or past an own write when nobody else wrote (`written`).
 * - An edit leaves `queue` and `sending` only when the server has it, or into `lost`, which the person
 *   sees with its content.
 * - The screen's content is replaced only while no edit is waiting (`canShow`).
 */
import { kindOf, limits, type WireMutation } from '../../../../../server/src/kinds/sheet/wire'

/** What one gesture changed: taken or refused as a whole. */
export type Edit = {
  readonly mutations: readonly WireMutation[]
  /** The tab's name when it was made, for telling the person which edit was lost. */
  readonly tab: string
}

export type Lost = {
  readonly edit: Edit
  /** `conflict`: someone changed it first. `moved`: it followed a refused change of order. */
  readonly why: { readonly code: 'conflict' | 'moved' } | { readonly code: 'refused'; readonly message: string }
}

export type Sync = {
  readonly basis: number
  /** Own writes after `basis`. Not empty only while someone else's write is not on the screen yet. */
  readonly own: readonly number[]
  /** The newest version of the sheet the server has mentioned. */
  readonly latest: number
  /** The screen shows something the server has not, or lacks something it has. */
  readonly behind: boolean
  /** Made on this screen and not sent, in order. */
  readonly queue: readonly Edit[]
  readonly sending: {
    readonly batch: number
    readonly edits: readonly Edit[]
    /** How often it failed without an answer. The same batch is sent again under the same number. */
    readonly failures: number
  } | null
  /** The last batch number used. */
  readonly batch: number
  /** How many edits at the front of the queue go one by one, to find the one the server refuses. */
  readonly alone: number
  /** A refused edit had changed the order of rows, columns or tabs: positions on the screen mean nothing. */
  readonly stranded: boolean
  readonly lost: readonly Lost[]
}

export const opened = (basis: number, version: number): Sync => ({
  basis,
  own: [],
  latest: version,
  behind: false,
  queue: [],
  sending: null,
  batch: 0,
  alone: 0,
  stranded: false,
  lost: [],
})

export const unsaved = (s: Sync): boolean => s.queue.length > 0 || s.sending !== null

const moving = new Set([
  'sheet.mutation.move-range',
  'sheet.mutation.reorder-range',
  'sheet.mutation.set-worksheet-name',
])

/** Whether what the person sees in later positions depends on this edit having happened. */
export const reorders = (e: Edit): boolean =>
  e.mutations.some((m) => {
    const kind = kindOf(m.id)
    return kind === 'structure' || kind === 'tabs' || moving.has(m.id)
  })

export function edited(s: Sync, edit: Edit): Sync {
  if (s.stranded) return { ...s, lost: [...s.lost, { edit, why: { code: 'moved' } }] }
  return { ...s, queue: [...s.queue, edit] }
}

const cellsOf = (e: Edit) => e.mutations.reduce((n, m) => n + (m.cells?.length ?? 0), 0)

/** Moves the next batch from the queue to `sending`: as many edits as one request may hold. */
export function sent(s: Sync): Sync {
  if (s.sending || s.queue.length === 0) return s
  let count = 0
  let mutations = 0
  let cells = 0
  for (const e of s.queue) {
    mutations += e.mutations.length
    cells += cellsOf(e)
    if (count > 0 && (s.alone > 0 || mutations > limits.mutations || cells > limits.touchedCells)) break
    count += 1
  }
  return {
    ...s,
    queue: s.queue.slice(count),
    sending: { batch: s.batch + 1, edits: s.queue.slice(0, count), failures: 0 },
    batch: s.batch + 1,
    alone: Math.max(0, s.alone - 1),
  }
}

/** The server has the batch. `current`: nobody else had written since `basis`, so the screen is up to date. */
export function written(s: Sync, r: { readonly rev: number; readonly current: boolean }): Sync {
  if (!s.sending) return s
  const next = { ...s, sending: null, latest: Math.max(s.latest, r.rev) }
  if (r.current && s.own.length === 0) return { ...next, basis: Math.max(s.basis, r.rev) }
  return { ...next, own: r.rev > s.basis ? [...s.own, r.rev] : s.own, behind: true }
}

/** No answer: it may or may not have been written. It stays, to be sent again. */
export function unanswered(s: Sync): Sync {
  return s.sending ? { ...s, sending: { ...s.sending, failures: s.sending.failures + 1 } } : s
}

/**
 * The server refused the batch and wrote none of it. Several edits are tried again one by one, so only
 * the one it refuses is lost; `final` skips that when no edit can succeed (the sheet is gone).
 */
export function refused(s: Sync, why: Lost['why'], final = false): Sync {
  if (!s.sending) return s
  const { edits } = s.sending
  if (final) {
    const lost = [...edits, ...s.queue].map((edit) => ({ edit, why }))
    return { ...s, sending: null, queue: [], alone: 0, behind: true, lost: [...s.lost, ...lost] }
  }
  if (edits.length > 1) return { ...s, sending: null, queue: [...edits, ...s.queue], alone: edits.length }
  const lost = edits.map((edit) => ({ edit, why }))
  const next = { ...s, sending: null, behind: true, lost: [...s.lost, ...lost] }
  if (!edits.some(reorders)) return next
  // Everything after it was made on rows the server does not have.
  const after = s.queue.map((edit) => ({ edit, why: { code: 'moved' } as const }))
  return { ...next, queue: [], alone: 0, stranded: true, lost: [...next.lost, ...after] }
}

/** The server's newest version of the sheet, from a poll. */
export function heard(s: Sync, version: number): Sync {
  const known = Math.max(s.basis, ...s.own)
  return { ...s, latest: Math.max(s.latest, version), behind: s.behind || version > known }
}

/** Whether content read at `basis` may replace the screen: it has all of ours, and nothing is waiting. */
export const canShow = (s: Sync, basis: number): boolean => !unsaved(s) && basis >= Math.max(s.basis, ...s.own)

/** The screen now shows the server's sheet as of `basis`. */
export function shown(s: Sync, basis: number): Sync {
  if (!canShow(s, basis)) throw new Error('replaced the screen while edits on it were waiting')
  return { ...s, basis, own: [], behind: s.latest > basis, stranded: false }
}

export const dismissed = (s: Sync): Sync => ({ ...s, lost: [] })

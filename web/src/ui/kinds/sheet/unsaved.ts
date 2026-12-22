/**
 * Edits that outlive the screen they were made on: sheets that were closed while something was still
 * being sent, and edits that were lost and that the person has not looked at yet.
 */
import { a1, kindOf } from '../../../../../server/src/kinds/sheet/wire'
import type { NodeId } from '../../../domain'
import { notify } from '../../../state/feedback'
import { getWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import type { Edit, Lost } from './sync-state'

/** A sheet as one person has it open. Someone else signing in on this page must not send or see their edits. */
export type Place = string & { readonly __brand: 'Place' }

/** The account name never changes, unlike the name on display. */
const who = () => getWorkspace().me?.username ?? ''

export const placeOf = (nodeId: NodeId): Place => `${who()} ${nodeId}` as Place

/** Whether requests go out as the person this place belongs to: not while signed out or signing in. */
export const signedInAt = (place: Place): boolean => getWorkspace().status === 'ready' && place.startsWith(`${who()} `)

type Sender = {
  unsaved(): boolean
  /** Turns what is being typed into an edit and sends it without waiting for more. */
  sendNow(): void
  drained(): Promise<void>
}

const senders = new Map<Place, Set<Sender>>()

/** Asks before the page closes while an edit has not reached the server. */
function onBeforeUnload(e: BeforeUnloadEvent) {
  const all = [...senders.values()].flatMap((s) => [...s])
  for (const s of all) s.sendNow()
  if (all.some((s) => s.unsaved())) e.preventDefault()
}

/** Keeps the page from closing silently on this sheet's edits, from now until `release` finds them all sent. */
export function holdPage(place: Place, sender: Sender): { release(): void } {
  if (senders.size === 0) window.addEventListener('beforeunload', onBeforeUnload)
  const here = senders.get(place) ?? new Set()
  senders.set(place, here.add(sender))
  return {
    async release() {
      await sender.drained()
      here.delete(sender)
      if (here.size === 0) senders.delete(place)
      if (senders.size === 0) window.removeEventListener('beforeunload', onBeforeUnload)
    },
  }
}

/** Resolves when an earlier screen of this sheet has nothing left to send, so a load includes it all. */
export const earlierEditsSent = async (place: Place) => {
  await Promise.all(
    [...(senders.get(place) ?? [])].map((s) => {
      s.sendNow()
      return s.drained()
    }),
  )
}

const losses = new Map<Place, readonly Lost[]>()
const watchers = new Map<Place, Set<() => void>>()
const none: readonly Lost[] = []

export const lossesOf = (place: Place): readonly Lost[] => losses.get(place) ?? none

function setLosses(place: Place, lost: readonly Lost[]) {
  if (lost.length) losses.set(place, lost)
  else losses.delete(place)
  for (const w of watchers.get(place) ?? []) w()
}

export function addLosses(place: Place, lost: readonly Lost[]) {
  setLosses(place, [...lossesOf(place), ...lost])
  if (!watchers.get(place)?.size)
    notify(text.sheet.lost.title, { type: 'warning', description: text.sheet.lost.elsewhere, duration: 0 })
}

export const forgetLosses = (place: Place) => setLosses(place, none)

export function watchLosses(place: Place, onChange: () => void): () => void {
  const here = watchers.get(place) ?? new Set()
  watchers.set(place, here.add(onChange))
  return () => {
    here.delete(onChange)
  }
}

export type LostLine = { readonly where: string; readonly what: string }

/** What an edit would have changed, in words the person can check and type again. */
export function describeEdit(edit: Edit): LostLine[] {
  const t = text.sheet.lost
  const lines = new Map<string, LostLine>()
  // Formulas Univer rewrote because rows moved are part of moving the rows, not something typed.
  const moves = new Set(edit.mutations.filter((m) => kindOf(m.id) === 'structure').map((m) => m.params.trigger))
  for (const m of edit.mutations) {
    const kind = kindOf(m.id)
    if (kind === 'cells' && !moves.has(m.params.trigger)) {
      for (const [, row, col, cell] of m.cells ?? []) {
        const rich = cell?.p as { body?: { dataStream?: string } } | undefined
        const value = cell?.f ?? cell?.v ?? rich?.body?.dataStream?.trim() ?? null
        const where = `${edit.tab}!${a1(row, col)}`
        lines.set(where, { where, what: value === null ? t.cleared : String(value) })
      }
    } else if (kind === 'note') {
      const note = (m.params.note as { note?: string } | undefined)?.note
      lines.set(`note ${lines.size}`, { where: edit.tab, what: note === undefined ? t.kinds.note : t.note(note) })
    } else if (kind !== null && kind !== 'cells' && kind !== 'ignore') {
      lines.set(kind, { where: edit.tab, what: t.kinds[kind] })
    }
  }
  return [...lines.values()]
}

/**
 * What a doc's page keeps for the databases shown in it. A block is drawn anew whenever it is moved, and the
 * window of a row has to outlive its block, so neither is the block's to hold.
 */
import { createContext } from 'react'
import type { NodeId, ProjectId, RestorePointId } from '../../../domain'
import { chunk } from '../../OnDemand'
import type { TableLook } from '../database/look'
import type { TableSession } from '../database/session'

/** How one block is being looked at. */
export type BlockMemory = {
  /** How many rows are shown; unset until asked for more. */
  shown?: number
  /** Rows made from this block, which it shows however far down they are. */
  readonly added: Set<string>
  /** How far it is scrolled sideways. */
  left?: number
  /** The calendar's month and chosen day. */
  month?: string
  picked?: string
  /** The timeline's scale, and the day it was taken to. */
  scale?: 'day' | 'week' | 'month'
  day?: number
}

/** A row to open in a window of the page's. */
export type RowAsked = {
  readonly projectId: ProjectId
  readonly look: TableLook
  readonly rowId: string
  /** The column to start typing in, as for a row just made. */
  readonly columnId?: string | undefined
}

export function createEmbeds(projectId: ProjectId, at: RestorePointId | null, openRow: (row: RowAsked) => void) {
  const memories = new Map<string, BlockMemory>()
  const looks = new Map<string, TableLook>()
  const pasts = new Map<string, TableSession>()
  const made = <V>(map: Map<string, V>, key: string, make: () => V): V => {
    const had = map.get(key)
    if (had !== undefined) return had
    const next = make()
    map.set(key, next)
    return next
  }
  return {
    /** The doc's own project, and the restore point it is seen in. */
    projectId,
    at,
    openRow,
    /** A block's look, if it has one already. */
    had: (key: string) => looks.get(key),
    memory: (key: string) => made(memories, key, () => ({ added: new Set<string>() })),
    look: (key: string, make: () => TableLook) => made(looks, key, make),
    /** A table as the restore point has it: one for the doc, however many blocks show it. */
    past: (tableId: string, make: () => TableSession) => made(pasts, tableId, make),
    close() {
      for (const look of looks.values()) look.close()
      looks.clear()
      pasts.clear()
    },
  }
}

export type Embeds = ReturnType<typeof createEmbeds>

/** Null where a doc is drawn by something that has nowhere to keep these: a database there is only its card. */
export const EmbedsContext = createContext<Embeds | null>(null)

export type EmbedProps = {
  readonly blockId: string
  readonly nodeId: NodeId
  readonly projectId: ProjectId
  /** What the address says after `?view=`. */
  readonly view: string
}

/** The database's code, fetched when a doc first shows one. */
export const databaseEmbed = chunk<EmbedProps>(() =>
  import('../database/Embed').then((m) => ({ default: m.DatabaseEmbed })),
)
export const embeddedRow = chunk<{ asked: RowAsked }>(() =>
  import('../database/Embed').then((m) => ({ default: m.EmbeddedRow })),
)

const heightKey = (nodeId: string, view: string) => `aina-embed-height:${nodeId}:${view}`
/** How tall it was here the last time, kept so the words under it stay put while it loads. */
export function rememberedHeight(nodeId: string, view: string): number | null {
  try {
    return Number(localStorage.getItem(heightKey(nodeId, view))) || null
  } catch {
    return null
  }
}
export function rememberHeight(nodeId: string, view: string, height: number) {
  try {
    localStorage.setItem(heightKey(nodeId, view), String(Math.round(height)))
  } catch {
    // Without storage it takes its usual room while loading.
  }
}

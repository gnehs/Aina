/**
 * What a doc's page keeps for the databases shown in it. A block is drawn anew whenever it is moved, and the
 * window of a row has to outlive its block, so neither is the block's to hold.
 */
import { createContext, type RefObject, useCallback, useEffect, useState } from 'react'
import { api } from '../../../api/client'
import type { NodeId, ProjectId, RestorePointId, TreeNode } from '../../../domain'
import { failureOf } from '../../../state/feedback'
import { useTryAgain } from '../../hooks'
import { chunk } from '../../OnDemand'
import type { TableLook } from '../database/look'
import type { StartDate } from '../database/rows'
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

/** A row to open in a window of the page's, or a new one to fill in there. */
export type RowAsked = {
  readonly projectId: ProjectId
  readonly nodeId: NodeId
  readonly look: TableLook
  readonly what: { readonly rowId: string } | { readonly date: StartDate; readonly onAdded: (rowId: string) => void }
}

/** What a database is called and looks like, now or in the restore point the doc is seen in. */
export type Named = Pick<TreeNode, 'title' | 'icon'>
/** `gone`: it was not there then, or is not for this reader, which the server does not tell apart. */
export type PastNode = { readonly status: 'ready'; readonly node: Named } | { readonly status: 'gone' | 'failed' }

async function readPastNode(projectId: ProjectId, pointId: RestorePointId, nodeId: string): Promise<PastNode> {
  try {
    const { title, icon } = await api.call('timemachine.node_at', { projectId, pointId, nodeId })
    return { status: 'ready', node: { title, icon } }
  } catch (error) {
    const { code } = failureOf(error)
    const answered = code === 'not_found' || code === 'forbidden' || code === 'not_allowed' || code === 'invalid'
    return { status: answered ? 'gone' : 'failed' }
  }
}

export function createEmbeds(projectId: ProjectId, at: RestorePointId | null, openRow: (row: RowAsked) => void) {
  const memories = new Map<string, BlockMemory>()
  const looks = new Map<string, TableLook>()
  const pasts = new Map<string, TableSession>()
  const nodes = new Map<string, Promise<PastNode>>()
  let refocus: string | null = null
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
    /** Asks the view's button of this block, when it is next drawn, to take the focus. */
    refocus(blockId: string) {
      refocus = blockId
    },
    takeRefocus(blockId: string) {
      if (refocus !== blockId) return false
      refocus = null
      return true
    },
    /** A block's look, if it has one already. */
    had: (key: string) => looks.get(key),
    memory: (key: string) => made(memories, key, () => ({ added: new Set<string>() })),
    look: (key: string, make: () => TableLook) => made(looks, key, make),
    /** A table as the restore point has it: one for the doc, however many blocks show it. */
    past: (tableId: string, make: () => TableSession) => made(pasts, tableId, make),
    /** A node as the restore point has it, read once; one that could not be read is asked for again. */
    async pastNode(nodeId: string, pointId: RestorePointId): Promise<PastNode> {
      const read = await made(nodes, nodeId, () => readPastNode(projectId, pointId, nodeId))
      if (read.status === 'failed') nodes.delete(nodeId)
      return read
    },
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

/**
 * Changing which view a block shows, which is changing the doc. Null where the doc is only read: there is no
 * button for it then.
 */
export const ViewSetter = createContext<{
  choose(blockId: string, view: string): void
  travel(blockId: string, way: 'undo' | 'redo'): void
} | null>(null)

/** Whether the block is on screen or about to be: what is far down is neither read nor kept up to date. */
export function useNear(ref: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const watch = new IntersectionObserver(([seen]) => setNear(seen?.isIntersecting ?? false), {
      // The doc scrolls inside the page, which a margin only reaches past from that box.
      root: el.closest('.page-scroll, main'),
      rootMargin: '400px',
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [ref])
  return near
}

/** `Embeds.pastNode` once `wanted`: null while it is being read. */
export function usePastNode(embeds: Embeds, nodeId: string, at: RestorePointId, wanted: boolean) {
  const [read, setRead] = useState<PastNode | null>(null)
  const ask = useCallback(() => embeds.pastNode(nodeId, at).then(setRead), [embeds, nodeId, at])
  useEffect(() => {
    if (wanted) void ask()
  }, [wanted, ask])
  useTryAgain(wanted && read?.status === 'failed', ask)
  const again = () => {
    setRead(null)
    void ask()
  }
  return { read, again }
}

export type EmbedProps = {
  readonly blockId: string
  readonly nodeId: NodeId
  readonly projectId: ProjectId
  readonly node: Named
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

export type PickerProps = {
  readonly projectId: ProjectId
  readonly onClose: () => void
  readonly onChoose: (nodeId: NodeId, viewId: string) => void
}
export const databasePicker = chunk<PickerProps>(() =>
  import('../database/Picker').then((m) => ({ default: m.DatabasePicker })),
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

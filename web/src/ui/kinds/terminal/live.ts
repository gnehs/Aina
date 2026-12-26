/**
 * One project's terminal as this page sees it: what is there, which of it is picked, and the bytes of the
 * one on screen. The node's own view and the details column share it, so there is one socket for both.
 */
import { useSyncExternalStore } from 'react'
import type { FrameHead, TerminalCommand, TerminalDesk } from '../../../../../server/src/actions/terminal'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { terminalActivity } from '../../../state/terminals'
import { type LinkState, LiveSocket, sharedViews, useShared } from '../live-socket'
import { keepPlaces, type Refused } from './blocked'
import { pieces } from './input'

export type Inside = NonNullable<TerminalDesk['inside']>
export type Command = Inside['commands'][number]

/**
 * Where output goes. `gap`: something before it is missing. `old`: it was all written before this screen
 * was there. `done` once it is drawn: only then does the next piece come.
 */
export type Screen = {
  begin(): void
  write(bytes: Uint8Array, is: Pick<FrameHead, 'gap' | 'old'>, done: () => void): void
}

const idsOf = (agents: TerminalDesk['running'] | undefined) => agents?.map((a) => a.id).join()

/** A page of the details, under the first one. */
export type Page = 'agents' | 'sites' | 'addresses' | 'folder' | 'older'

type State = {
  readonly link: LinkState
  readonly desk: TerminalDesk | null
  readonly picked: string | null
  /** The desk's, each in the place it was first shown at. */
  readonly blocked: readonly Refused[]
  /** The page of its details that is shown. null: the first one. */
  readonly page: Page | null
}

class TerminalView {
  private state: State = { link: 'connecting', desk: null, picked: null, blocked: [], page: null }
  private readonly listeners = new Set<() => void>()
  private readonly socket: LiveSocket
  private watching: { readonly id: string; readonly screen: Screen; begun: boolean } | null = null

  constructor(readonly projectId: ProjectId) {
    this.socket = new LiveSocket({
      path: `/api/terminal/live/${projectId}`,
      ask: () => api.call('terminal.state', { projectId }),
      link: (link) => {
        this.set({ link })
        if (link === 'open' && this.watching) this.watch(this.watching.id, this.watching.screen)
      },
      text: (m) => {
        const { state } = m as { state: TerminalDesk }
        if (idsOf(state.running) !== idsOf(this.state.desk?.running)) terminalActivity.refresh()
        this.set({ desk: state, blocked: keepPlaces(this.state.blocked, state.inside?.blocked ?? []) })
      },
      bytes: (head, bytes) => this.draw(head as FrameHead, bytes),
    })
  }

  readonly get = () => this.state
  readonly subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  private set(change: Partial<State>) {
    this.state = { ...this.state, ...change }
    for (const l of this.listeners) l()
  }

  pick(id: string | null) {
    this.set({ picked: id })
  }
  show(page: Page | null) {
    this.set({ page })
  }

  /** Shows one from its beginning, on a screen of its own. */
  watch(id: string, screen: Screen) {
    this.watching = { id, screen, begun: false }
    this.send({ type: 'watch', id })
  }
  unwatch(screen: Screen) {
    if (this.watching?.screen !== screen) return
    this.watching = null
    this.send({ type: 'watch', id: null })
  }

  private draw({ id, from, gap, old }: FrameHead, bytes: Uint8Array) {
    const w = this.watching
    // What was still on its way from before the last `watch`.
    if (w?.id !== id || (!w.begun && from > 0)) return
    if (!w.begun) {
      w.begun = true
      w.screen.begin()
    }
    w.screen.write(bytes, { gap, old }, () => this.watching === w && this.send({ type: 'drawn' }))
  }

  /** What a person types or pastes. In pieces, because the server drops a message that is too long. */
  type(id: string, data: string) {
    for (const piece of pieces(data)) this.send({ type: 'input', id, data: piece })
  }
  send(command: TerminalCommand) {
    this.socket.send(command)
  }
  close() {
    this.socket.close()
  }
}

export type { TerminalView }

/** The page and its details share one. */
const views = sharedViews((projectId) => new TerminalView(projectId))
export const useTerminal = (projectId: ProjectId) => useShared(views, projectId)
export const useTerminalState = (view: TerminalView) => useSyncExternalStore(view.subscribe, view.get)

/** Ended commands with a tab of their own. The rest are listed in the details column. */
const recentTabs = 6

/** What has a tab, newest last: every shell, all that runs, the last few that ended, and what was picked. */
export function tabsOf({ commands }: Inside, picked: string | null): Command[] {
  const recent = new Set(commands.filter((c) => c.kind === 'command' && c.end).slice(0, recentTabs))
  return commands.filter((c) => c.id === picked || recent.has(c) || c.end === null).reverse()
}
/** The person's pick, else what runs, else the last one. */
export const shownOf = (tabs: readonly Command[], picked: string | null): Command | undefined =>
  tabs.find((c) => c.id === picked) ?? tabs.findLast((c) => c.end === null) ?? tabs.at(-1)

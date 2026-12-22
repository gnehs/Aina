/** The socket under a live view: opened again when it drops, and told apart from not being let in any more. */
import { useEffect, useState } from 'react'
import { ApiError } from '../../api/client'
import type { ProjectId } from '../../domain'

export type LinkState = 'connecting' | 'open' | 'lost' | 'ended'

const firstRetryMs = 500
const longestRetryMs = 5000
/** The server's code for "you may not watch any more"; see server/src/adapters/live.ts. */
const NO_LONGER_ALLOWED = 4401

export class LiveSocket {
  private socket: WebSocket | null = null
  private retryMs = firstRetryMs
  private retry: ReturnType<typeof setTimeout> | undefined
  private closed = false

  constructor(
    private readonly on: {
      readonly path: string
      /** An ordinary request for the same thing. A refused WebSocket never says why; this one does. */
      readonly ask: () => Promise<unknown>
      readonly link: (state: LinkState) => void
      readonly text: (message: unknown) => void
      readonly bytes: (head: unknown, bytes: Uint8Array<ArrayBuffer>) => void
    },
  ) {
    this.connect()
  }

  send(message: object) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message))
  }

  close() {
    this.closed = true
    clearTimeout(this.retry)
    this.socket?.close()
  }

  private connect() {
    const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}${this.on.path}`)
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    socket.onopen = () => {
      this.retryMs = firstRetryMs
      this.on.link('open')
    }
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (typeof data === 'string') return this.on.text(JSON.parse(data))
      const length = new DataView(data).getUint32(0)
      const head: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length)))
      this.on.bytes(head, new Uint8Array(data, 4 + length))
    }
    socket.onclose = (e) => {
      if (this.closed || this.socket !== socket) return
      this.socket = null
      if (e.code === NO_LONGER_ALLOWED) return this.ended()
      this.on.link('lost')
      this.retry = setTimeout(() => void this.reconnect(), this.retryMs)
      this.retryMs = Math.min(this.retryMs * 2, longestRetryMs)
    }
  }

  /** Asking first shows the login page if that is what is missing. */
  private async reconnect() {
    try {
      await this.on.ask()
    } catch (error) {
      if (error instanceof ApiError && error.code !== 'network') return this.on.link('ended')
    }
    if (!this.closed) this.connect()
  }
  private ended() {
    this.on.link('ended')
    this.on.ask().catch(() => undefined)
  }
}

type Views<View> = {
  readonly open: (projectId: ProjectId) => View
  readonly used: Map<ProjectId, { readonly view: View; users: number }>
}
export const sharedViews = <View extends { close(): void }>(open: (projectId: ProjectId) => View): Views<View> => ({
  open,
  used: new Map(),
})
/** One view of a project for everything on the page, open for as long as something uses it. */
export function useShared<View extends { close(): void }>({ open, used }: Views<View>, projectId: ProjectId) {
  const [view, setView] = useState<View | null>(null)
  useEffect(() => {
    const shared = used.get(projectId) ?? { view: open(projectId), users: 0 }
    used.set(projectId, shared)
    shared.users++
    setView(shared.view)
    return () => {
      shared.users--
      if (shared.users > 0) return
      used.delete(projectId)
      shared.view.close()
    }
  }, [open, used, projectId])
  return view
}

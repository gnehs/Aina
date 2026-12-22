/** The live view: one WebSocket that brings pictures and the state of the person's browser, and takes input. */
import { useEffect, useState } from 'react'
import type { DeskState, FrameHead, LiveCommand, LiveMessage } from '../../../../../server/src/actions/browser'
import type { Spot } from '../../../../../server/src/browser/protocol'
import { ApiError, api } from '../../../api/client'
import type { ProjectId } from '../../../domain'

export type Dialog = Extract<LiveMessage, { type: 'dialog' }>
export type Point = { readonly id: number; readonly tab: string; readonly x: number; readonly y: number }
export type LiveState = {
  readonly link: 'connecting' | 'open' | 'lost' | 'ended'
  readonly desk: DeskState | null
  /** The page's size in its own pixels, as of the last picture. */
  readonly frame: FrameHead | null
  /** Where an agent pressed last. */
  readonly point: Point | null
  readonly dialog: Dialog | null
  readonly chooser: { readonly tab: string; readonly multiple: boolean } | null
}

const firstRetryMs = 500
const longestRetryMs = 5000
/** The server's code for "you may not watch any more"; see server/src/adapters/live.ts. */
const NO_LONGER_ALLOWED = 4401

export class LiveView {
  private state: LiveState = { link: 'connecting', desk: null, frame: null, point: null, dialog: null, chooser: null }
  /** The last press asked for a new tab behind this one. */
  openBehind = false
  private readonly listeners = new Set<() => void>()
  private socket: WebSocket | null = null
  private canvas: HTMLCanvasElement | null = null
  private tab: string | null = null
  private retryMs = firstRetryMs
  private retry: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private points = 0
  /** Questions on their way, by number: what is under the pointer, what is selected. */
  private readonly asked = new Map<number, (answer: Extract<LiveMessage, { ask: number }> | null) => void>()
  private asks = 0

  constructor(private readonly projectId: ProjectId) {
    this.connect()
  }

  readonly get = () => this.state
  readonly subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  readonly drawOn = (canvas: HTMLCanvasElement | null) => {
    this.canvas = canvas
  }

  /** The tab to show, or none while nobody looks: then the server stops making pictures of it. */
  watch(tab: string | null) {
    if (tab !== this.tab) this.set({ frame: null, point: null, dialog: null, chooser: null })
    this.tab = tab
    this.send({ type: 'watch', tab })
  }

  send(command: LiveCommand) {
    if (command.type === 'input' && command.input.type === 'pointer' && command.input.kind === 'down') {
      const { button, modifiers } = command.input
      this.openBehind = button === 'middle' || (modifiers & 6) !== 0
    }
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(command))
  }

  /** A key pressed and let go. */
  press(key: string, keyCode: number, modifiers = 0, text = '') {
    const code = key.length === 1 ? `Key${key.toUpperCase()}` : key
    for (const kind of ['down', 'up'] as const) {
      const typed = kind === 'down' ? text : ''
      this.send({ type: 'input', input: { type: 'key', kind, key, code, keyCode, text: typed, modifiers } })
    }
  }

  /** Presses the right button there and says what a menu could offer. null: nothing, or the page has its own. */
  async lookAt(at: { x: number; y: number } | null, modifiers: number, word: boolean): Promise<Spot | null> {
    const r = await this.ask((ask) => ({ type: 'menu', ask, at, modifiers, word }))
    return r?.type === 'menu' ? r.spot : null
  }
  /** The text selected in the page. */
  async selected(): Promise<string> {
    const r = await this.ask((ask) => ({ type: 'copy', ask }))
    return r?.type === 'copied' ? r.text : ''
  }
  private ask(command: (ask: number) => LiveCommand): Promise<Extract<LiveMessage, { ask: number }> | null> {
    const ask = ++this.asks
    return new Promise((resolve) => {
      const done = (answer: Extract<LiveMessage, { ask: number }> | null) => {
        clearTimeout(timer)
        this.asked.delete(ask)
        resolve(answer)
      }
      const timer = setTimeout(() => done(null), 3000)
      this.asked.set(ask, done)
      this.send(command(ask))
    })
  }

  answer(accept: boolean, text: string) {
    this.send({ type: 'dialog', accept, text })
    this.set({ dialog: null })
  }
  dropChooser() {
    this.set({ chooser: null })
  }

  close() {
    this.closed = true
    clearTimeout(this.retry)
    this.socket?.close()
    this.listeners.clear()
  }

  private set(change: Partial<LiveState>) {
    this.state = { ...this.state, ...change }
    for (const l of this.listeners) l()
  }

  private connect() {
    const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/browser/live/${this.projectId}`)
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    socket.onopen = () => {
      this.retryMs = firstRetryMs
      this.set({ link: 'open' })
      if (this.tab !== null) this.send({ type: 'watch', tab: this.tab })
    }
    socket.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      if (typeof e.data === 'string') this.hear(JSON.parse(e.data) as LiveMessage)
      else void this.draw(e.data)
    }
    socket.onclose = (e) => {
      if (this.closed || this.socket !== socket) return
      this.socket = null
      if (e.code === NO_LONGER_ALLOWED) void this.ended()
      else {
        this.set({ link: 'lost' })
        this.retry = setTimeout(() => void this.reconnect(), this.retryMs)
        this.retryMs = Math.min(this.retryMs * 2, longestRetryMs)
      }
    }
  }

  /** A refused WebSocket never says why, so an ordinary request asks first: it shows the login page if that is it. */
  private async reconnect() {
    try {
      await api.call('browser.state', { projectId: this.projectId })
    } catch (error) {
      if (error instanceof ApiError && error.code !== 'network') return void this.ended()
    }
    if (!this.closed) this.connect()
  }
  private async ended() {
    this.set({ link: 'ended', frame: null, dialog: null, chooser: null })
    await api.call('browser.state', { projectId: this.projectId }).catch(() => undefined)
  }

  private hear(m: LiveMessage) {
    switch (m.type) {
      case 'state':
        this.set({ desk: m.state })
        return
      case 'point':
        this.points++
        this.set({ point: { id: this.points, tab: m.tab, x: m.x, y: m.y } })
        return
      case 'dialog':
        this.set({ dialog: m })
        return
      case 'chooser':
        this.set({ chooser: { tab: m.tab, multiple: m.multiple } })
        return
      case 'menu':
      case 'copied':
        this.asked.get(m.ask)?.(m)
        return
    }
  }

  private async draw(data: ArrayBuffer) {
    const length = new DataView(data).getUint32(0)
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length))) as FrameHead
    try {
      const picture = await createImageBitmap(new Blob([new Uint8Array(data, 4 + length)], { type: 'image/jpeg' }))
      const { canvas } = this
      if (canvas && head.tab === this.tab) {
        if (canvas.width !== picture.width || canvas.height !== picture.height) {
          canvas.width = picture.width
          canvas.height = picture.height
        }
        canvas.getContext('2d', { alpha: false })?.drawImage(picture, 0, 0)
        const { frame } = this.state
        if (frame?.tab !== head.tab || frame.width !== head.width || frame.height !== head.height) {
          this.set({ frame: head })
        }
      }
      picture.close()
    } catch {
      // A broken picture: the next one replaces it.
    }
    // Only now may the next one come, so a slow screen skips pictures instead of falling behind.
    this.send({ type: 'drawn' })
  }
}

/** Views in use, and by how many: the page and its details share one. */
const views = new Map<ProjectId, { readonly view: LiveView; users: number }>()

export function useLive(projectId: ProjectId): LiveView | null {
  const [live, setLive] = useState<LiveView | null>(null)
  useEffect(() => {
    const shared = views.get(projectId) ?? { view: new LiveView(projectId), users: 0 }
    views.set(projectId, shared)
    shared.users++
    setLive(shared.view)
    return () => {
      shared.users--
      if (shared.users > 0) return
      views.delete(projectId)
      shared.view.close()
    }
  }, [projectId])
  return live
}

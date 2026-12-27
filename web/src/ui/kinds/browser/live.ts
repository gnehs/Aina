/** The live view: one WebSocket that brings pictures and the state of the person's browser, and takes input. */
import type { DeskState, FrameHead, LiveCommand, LiveMessage } from '../../../../../server/src/actions/browser'
import type { DevtoolsAnswer, DevtoolsWant } from '../../../../../server/src/browser/devtools-types'
import type { HumanInput, Spot } from '../../../../../server/src/browser/protocol'
import type { FindStep, Found, Under } from '../../../../../server/src/core/browse-view'
import { type PaceChoice, paceChoices } from '../../../../../server/src/core/pace'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { type LinkState, LiveSocket, sharedViews, useShared } from '../live-socket'
import { canFilm, Film } from './film'

export type Dialog = Extract<LiveMessage, { type: 'dialog' }>
export type Point = { readonly id: number; readonly tab: string; readonly x: number; readonly y: number }
export type LiveState = {
  readonly link: LinkState
  readonly desk: DeskState | null
  /** The page's size in its own pixels, as of the last picture. */
  readonly frame: FrameHead | null
  /** Where an agent pressed last. */
  readonly point: Point | null
  readonly dialog: Dialog | null
  readonly chooser: { readonly tab: string; readonly multiple: boolean } | null
  /** What the person picked for the pictures on this device. */
  readonly choice: PaceChoice
  /** How they are made now. null: not heard yet. */
  readonly pace: { readonly light: boolean; readonly own: boolean } | null
}

/** Each device has its own: a phone far away and a computer beside the server need different things. */
const CHOICE_KEY = 'aina.browser.pictures'
const kept = (): PaceChoice => {
  try {
    const value = localStorage.getItem(CHOICE_KEY)
    return paceChoices.find((x) => x === value) ?? 'auto'
  } catch {
    return 'auto'
  }
}

export class LiveView {
  private state: LiveState = {
    ...{ link: 'connecting', desk: null, frame: null, point: null, dialog: null, chooser: null },
    ...{ choice: kept(), pace: null },
  }
  /** The last press asked for a new tab behind this one. */
  openBehind = false
  /** The developer tools of a tab have something new. */
  onDevtools: (tab: string) => void = () => undefined
  /** What the pointer is over. It changes as the pointer moves, so it is drawn without going through the state. */
  onUnder: (under: Under) => void = () => undefined
  private readonly listeners = new Set<() => void>()
  private readonly socket: LiveSocket
  private canvas: HTMLCanvasElement | null = null
  private tab: string | null = null
  private points = 0
  /** The newest picture that was painted. */
  private painted = 0
  /** Whether this browser can show H.264, as far as is known. */
  private films = false
  /** The sharp pictures are one film, those of a page that scrolls another. */
  private readonly film = { 1: this.newFilm(), 2: this.newFilm() }
  /** Questions on their way, by number: what is under the pointer, what is selected. */
  private readonly asked = new Map<number, (answer: Extract<LiveMessage, { ask: number }> | null) => void>()
  private asks = 0

  constructor(projectId: ProjectId) {
    this.socket = new LiveSocket({
      path: `/api/browser/live/${projectId}`,
      ask: () => api.call('browser.state', { projectId }),
      link: (link) => {
        this.set(link === 'ended' ? { link, frame: null, dialog: null, chooser: null } : { link })
        if (link !== 'open') this.closeFilms()
        else {
          // Counted anew for each connection.
          this.painted = 0
          if (this.tab !== null) this.askFor(this.tab)
        }
      },
      text: (m) => this.hear(m as LiveMessage),
      bytes: (head, picture) => {
        const h = head as FrameHead
        if (h.film) this.film[h.dots].add(h, picture)
        else void this.draw(h, picture)
      },
    })
    void canFilm.then((can) => can && this.mayFilm(true))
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
    if (tab !== this.tab) {
      this.set({ frame: null, point: null, dialog: null, chooser: null, pace: null })
      this.onUnder({ cursor: 'default', link: null })
    }
    this.tab = tab
    this.askFor(tab)
  }
  private askFor(tab: string | null) {
    this.send({ type: 'watch', tab, film: this.films, pace: this.state.choice })
  }
  choose(choice: PaceChoice) {
    try {
      localStorage.setItem(CHOICE_KEY, choice)
    } catch {
      // Not kept, and it still counts for as long as the page is open.
    }
    this.set({ choice })
    this.send({ type: 'pace', choice })
  }
  private newFilm() {
    return new Film(
      (head, picture) => this.paint(head, picture, picture.displayWidth, picture.displayHeight),
      (why) => {
        this.closeFilms()
        this.send({ type: 'film_over', why })
        this.mayFilm(false)
      },
    )
  }
  private closeFilms() {
    this.film[1].close()
    this.film[2].close()
  }
  private mayFilm(can: boolean) {
    this.films = can
    if (this.tab !== null) this.askFor(this.tab)
  }

  send(command: LiveCommand) {
    if (command.type === 'input' && command.input.type === 'pointer' && command.input.kind === 'down') {
      const { button, modifiers } = command.input
      this.openBehind = button === 'middle' || (modifiers & 6) !== 0
    }
    this.socket.send(command)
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
  /** Marks the words in the page, and goes to the first, the next or the one before. null: nobody answered. */
  async find(text: string, step: FindStep): Promise<Found | null> {
    const r = await this.ask((ask) => ({ type: 'find', ask, text, step }), 8000)
    return r?.type === 'found' ? r : null
  }
  go(to: Extract<HumanInput, { type: 'go' }>['to']) {
    this.send({ type: 'input', input: { type: 'go', to } })
  }
  /** null: nobody answered, or it is not the person's to ask right now. */
  async devtools(tab: string, want: DevtoolsWant): Promise<DevtoolsAnswer | null> {
    const r = await this.ask((ask) => ({ type: 'devtools', ask, tab, want }), 20_000)
    return r?.type === 'devtools' ? r.answer : null
  }
  private ask(
    command: (ask: number) => LiveCommand,
    waitMs = 3000,
  ): Promise<Extract<LiveMessage, { ask: number }> | null> {
    const ask = ++this.asks
    return new Promise((resolve) => {
      const done = (answer: Extract<LiveMessage, { ask: number }> | null) => {
        clearTimeout(timer)
        this.asked.delete(ask)
        resolve(answer)
      }
      const timer = setTimeout(() => done(null), waitMs)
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
    this.socket.close()
    this.closeFilms()
    this.listeners.clear()
  }

  private set(change: Partial<LiveState>) {
    this.state = { ...this.state, ...change }
    for (const l of this.listeners) l()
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
      case 'under':
        if (m.tab === this.tab) this.onUnder(m)
        return
      case 'menu':
      case 'copied':
      case 'found':
      case 'devtools':
        this.asked.get(m.ask)?.(m)
        return
      case 'devtools_new':
        this.onDevtools(m.tab)
        return
      case 'pace':
        if (m.tab === this.tab) this.set({ pace: { light: m.light, own: m.own } })
        return
    }
  }

  private async draw(head: FrameHead, jpeg: Uint8Array<ArrayBuffer>) {
    try {
      const picture = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }))
      this.paint(head, picture, picture.width, picture.height)
      picture.close()
    } catch {
      // A broken picture: the next one replaces it.
      this.send({ type: 'drawn', n: head.n })
    }
  }

  private paint(head: FrameHead, picture: CanvasImageSource, width: number, height: number) {
    const { canvas } = this
    if (canvas && head.tab === this.tab && head.n > this.painted) {
      this.painted = head.n
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      canvas.getContext('2d', { alpha: false })?.drawImage(picture, 0, 0)
      const { frame } = this.state
      if (frame?.tab !== head.tab || frame.width !== head.width || frame.height !== head.height) {
        this.set({ frame: head })
      }
    }
    // Only now may the next one come, so a slow screen skips pictures instead of falling behind.
    this.send({ type: 'drawn', n: head.n })
  }
}

/** The page and its details share one. */
const views = sharedViews((projectId) => new LiveView(projectId))
export const useLive = (projectId: ProjectId) => useShared(views, projectId)

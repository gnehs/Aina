/** A browser program that opens nothing, for tests of what aina answers the pages agents try out. */
import type { AppAnswer, AppRequest, AppTicket } from '../browser/app-requests'
import type { Link } from '../browser/link'
import { type BrowserEvent, BrowserFailure, type Events, type RequestName, type Requests } from '../browser/protocol'

/** One tab. `token` is what its page was given, once it has loaded. */
export type AgentTab = {
  readonly profile: string
  readonly app: AppTicket
  readonly tab: string
  token?: string | undefined
}
type Asks = Partial<AppRequest> & {
  /** The path as it is, and not one under the app's own. */
  readonly whole?: boolean
}

/** Stands in for the browser program: takes the ticket for a tab, and asks as the page in it would. */
export function createBrowserProgram() {
  let tell: (e: BrowserEvent, body: Buffer) => void = () => undefined
  let gone: () => void = () => undefined
  const opened: AgentTab[] = []
  const waiting = new Map<number, (a: { head: AppAnswer | null; body: Buffer }) => void>()
  let asks = 0
  /**
   * How the next opening ends, and whether its tab stays. `lost`: what happens meanwhile, before the program goes
   * away instead of answering. `closed`: when, or whether, closing a tab is answered.
   */
  const next: { fails: { stays: boolean; lost?: () => Promise<unknown> } | null; closed: Promise<void> | null } = {
    fails: null,
    closed: null,
  }
  let away = false
  const dropped: string[] = []
  const listed: string[] = []
  const link: Link = {
    rest: () => undefined,
    wake: () => undefined,
    async ask(name, input, body) {
      const i = input as Requests['navigate']['in'] & Requests['app_answer']['in'] & Requests['take_file']['in']
      const tab = `t${opened.length + 1}`
      if (name === 'drop_file') {
        dropped.push(i.id)
        // What the program said before it hears this is still on its way.
        await new Promise(() => undefined)
      }
      if (name === 'close_tab') await next.closed
      if (name === 'tabs' && away) {
        away = false
        throw new BrowserFailure('crashed', 'program')
      }
      if (name === 'app_answer') waiting.get(i.ask)?.({ head: i.head, body: Buffer.from(body ?? []) })
      if (name === 'navigate' && i.app) opened.push({ profile: i.profile, app: i.app, tab })
      const at = { id: tab, lane: i.lane, url: 'http://a.test/', title: '', loading: false, opener: null, app: null }
      const answers: Partial<Record<RequestName, unknown>> = {
        read: { tab: at, text: '', next: null, captcha: false },
        hello: {
          version: '/chromium',
          graphics: { asked: 'off', using: 'cpu', features: {}, device: '', note: 'none' },
        },
        tabs: { running: true, tabs: listed.map((app) => ({ id: 't0', lane: '', url: '', title: '', app })) },
        navigate: { ...at, url: i.url, app: i.app?.ticket },
      }
      const { fails } = next
      if (name === 'navigate' && i.app && fails) {
        next.fails = null
        if (fails.lost) {
          await fails.lost()
          away = true
          gone()
          throw new BrowserFailure('crashed', 'program')
        }
        if (fails.stays) listed.push(i.app.ticket)
        throw new BrowserFailure(fails.stays ? 'interrupted' : 'unreachable')
      }
      return { value: answers[name] ?? {}, body: Buffer.from(name === 'take_file' && !i.offset ? 'x' : '') } as never
    },
    connected: true,
    stop: async () => undefined,
  }
  return {
    opened,
    next,
    dropped,
    download(at: { profile: string; app: AppTicket; tab: string }, lane: string, of: Partial<Events['download']>) {
      const file = { id: 'd', name: 'a.txt', size: 1, state: 'started' as const }
      const value = { profile: at.profile, lane, tab: at.tab, app: at.app.ticket, ...file, ...of }
      tell({ event: 'download', value }, Buffer.alloc(0))
    },
    connect: (onEvent: typeof tell, onClose?: typeof gone) => {
      tell = onEvent
      gone = onClose ?? gone
      return link
    },
    /** Says which tabs there are now, as after any change. */
    tabs(profile: string, lane: string, tabs: readonly AgentTab[], running = true) {
      const rest = { icon: null, back: false, forward: false, zoom: 1, trouble: null, size: 'desktop' as const }
      const shown = { lane, url: 'http://a.test/', title: '', loading: false, opener: null, ...rest }
      const all = tabs.map((t) => ({ ...shown, id: t.tab, app: t.app.ticket }))
      tell({ event: 'tabs', value: { profile, running, tabs: all } }, Buffer.alloc(0))
    },
    /** The program itself went away. */
    leave: () => gone(),
    /** As the page in the tab asks: with its token, and from no origin. */
    ask(at: AgentTab, { whole = false, path = '/_aina/me', ...request }: Asks, body: string | Buffer = '') {
      const ask = ++asks
      const given = [
        ['origin', 'null'],
        ...(at.token ? [['authorization', `Bearer ${at.token}`] as const] : []),
      ] as const
      const under = whole ? path : `${new URL(at.app.base).pathname}${path.slice(1)}`
      const said = { method: 'GET', headers: given, ...request, path: under }
      return new Promise<{ status: number; headers: Headers; text: string } | null>((resolve) => {
        waiting.set(ask, ({ head, body: got }) =>
          resolve(
            head && {
              status: head.status,
              headers: new Headers(head.headers.map(([k, v]): [string, string] => [k, v])),
              text: got.toString(),
            },
          ),
        )
        const value = { profile: at.profile, ask, app: at.app.ticket, request: said }
        tell({ event: 'app_request', value }, Buffer.from(body))
      })
    },
  }
}

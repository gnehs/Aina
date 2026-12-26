/**
 * Where a tab is, where it is going and how that goes. The person sends it somewhere without waiting, wakes it
 * by looking at it and an agent takes it elsewhere, all at the same time: so what they change is changed here
 * only. Everyone else reads it, which `Tab` in chrome.ts holds them to.
 */
import type { Trouble } from '../core/browse-view'
import { longest } from '../core/browse-view'
import { entryBeside } from './acting'
import type { Json } from './cdp'
import type { Page, Tab } from './chrome'
import type { createIcons, FileName } from './icons'
import { cut, plain } from './shown'
import { codeInPage, type createTurnedAway, targetOf, troubleFrom } from './trouble'
import { siteOf } from './zooms'

export type Whereabouts = {
  url: string
  title: string
  loading: boolean
  loadingSince: number
  /** Made here and never been anywhere: Chromium calls it about:blank, which is not where it is. */
  blank: boolean
  /** Where the person sent it, until something comes of that. */
  pending: string | null
  /** Counts the times it was sent somewhere: only the last one matters. */
  visits: number
  /** The last document Chromium said is on its way, and the visit it is of. Nothing keeps it from arriving. */
  coming: { readonly loader: string; readonly visit: number } | null
  /** Counts the documents it has had. Its address may change without a new one. */
  documents: number
  trouble: Trouble | null
  beside: { readonly back: boolean; readonly forward: boolean }
  /** And the site it is of. */
  icon: { readonly name: FileName; readonly site: string } | null
  /** The address last counted as a visit: a reload, a wake and a restart come to the same one. */
  recorded: string
  /** The document it shows did not open. */
  failed: boolean
}
/** The same tab, to the one file that may change where it is. */
type Traveller = Omit<Tab, keyof Whereabouts> & Whereabouts

export const whereabouts = (url: string, title: string): Whereabouts => ({
  url,
  title,
  loading: false,
  loadingSince: 0,
  blank: true,
  pending: null,
  visits: 0,
  coming: null,
  documents: 0,
  trouble: null,
  beside: { back: false, forward: false },
  icon: null,
  recorded: '',
  failed: false,
})

export const webUrl = (url: string) => /^https?:\/\//i.test(url)
/** Longer ones are not kept: cut short, an address leads somewhere else. */
const longestUrl = 32_000
const keptUrl = (url: string) =>
  url.length <= longestUrl ? url : webUrl(url) && URL.canParse(url) ? `${new URL(url).origin}/` : url.slice(0, 100)
/** What a tab may show: the web, a blank page, and Chromium's own page for a site that did not answer. */
const mayShow = (url: string) => url === '' || /^(https?|blob|data|chrome-error):|^about:(blank|srcdoc)/i.test(url)

/** A page that never finishes loading is counted this long after its document was read. */
const settledMs = 3_000
/** How long an address changed within a document is let settle before it counts. */
const withinMs = 200
/** Chromium may say nothing when a page renames itself, so one just come to is asked about again. */
const namedMs = [1_000, 5_000]

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

type TravelDeps = {
  readonly settleMs: number
  /** The page of a tab, made if there is none. */
  readonly createPage: (t: Tab) => Promise<Page>
  /** What Chromium says of a page now, or null when it is not there to ask. */
  readonly targetInfo: (target: string) => Promise<Json | null>
  readonly turnedAway: ReturnType<typeof createTurnedAway>
  readonly icons: Pick<ReturnType<typeof createIcons>, 'of'>
  /** The person has come to a page in a tab of their own, or learnt more of one. */
  readonly places: {
    readonly visit: (url: string, title: string, icon: FileName | null) => void
    readonly name: (url: string, title: string) => void
    readonly icon: (url: string, icon: FileName) => void
  }
  /** The tab shows another site now. */
  readonly moved: (t: Tab, url: string) => void
  readonly changed: () => void
}

export function createTravel(deps: TravelDeps) {
  const { createPage, changed } = deps

  /** The tab's page, started and showing its address if it was asleep. */
  function wake(t: Traveller): Promise<Page> {
    if (t.waking) return t.waking
    if (t.page) return Promise.resolve(t.page)
    const waking = startPage(t).finally(() => {
      if (!t.page) t.loading = false
      if (t.waking === waking) t.waking = null
    })
    t.waking = waking
    return waking
  }
  async function startPage(t: Traveller): Promise<Page> {
    const { url, visits, pending } = t
    // Sent somewhere already: whoever did that takes the page there, and where it was is over.
    const back = pending === null && webUrl(url)
    if (back) t.loading = true
    changed()
    const page = await createPage(t)
    if (back && t.visits === visits) {
      await take(t, page, url)
      await settle(t)
    }
    return page
  }

  async function settle(t: Traveller, signal?: AbortSignal) {
    const until = Date.now() + deps.settleMs
    await sleep(250)
    while (t.loading && Date.now() < until && t.page && !signal?.aborted) await sleep(50)
    await sleep(150)
    await lookAgain(t)
  }

  /** Chromium announces a new address with the title it has then, often none, and is silent once it is known. */
  async function lookAgain(t: Traveller): Promise<void> {
    const now = t.page && (await deps.targetInfo(t.page.target))
    if (now) told(t, now)
  }

  /** Sends the page there, and says what comes of it. */
  async function take(t: Traveller, page: Page, url: string, waitMs?: number) {
    const visit = t.visits
    const r = await page
      .send('Page.navigate', { url }, page.session, waitMs)
      .catch((e: unknown) => ({ errorText: String(e), loaderId: undefined }))
    // Without one it is a place in the same document. A download and a page that was stopped have one all the same.
    if (r.loaderId === undefined) return r.errorText === undefined ? 'moved' : 'nothing'
    if (r.errorText === 'net::ERR_ABORTED') return 'nothing'
    t.coming = { loader: String(r.loaderId), visit }
    return 'document'
  }

  /** For the person. Answered once there is a page to send there. */
  async function sendTo(t: Traveller, url: string) {
    const mine = ++t.visits
    Object.assign(t, { pending: url, loading: true, trouble: null })
    changed()
    try {
      const page = await createPage(t)
      if (t.visits === mine) void goTo(t, page, url)
    } catch (e) {
      if (t.visits === mine) Object.assign(t, { loading: false, url: keptUrl(url), pending: null })
      changed()
      throw e
    }
  }
  async function goTo(t: Traveller, page: Page, url: string) {
    const mine = t.visits
    // As long as the site keeps it waiting: the person can stop it.
    const comes = await take(t, page, url, 600_000)
    // A document is said to come a moment before it does. Until then the tab is still on its way.
    if (t.visits !== mine || t.page !== page || comes === 'document') return
    if (comes === 'moved') t.url = keptUrl(url)
    Object.assign(t, { loading: false, pending: null })
    changed()
  }

  /** An agent takes it somewhere, and waits for that itself. Where the person had sent it is over. */
  function setOff(t: Traveller) {
    t.visits++
    t.pending = null
  }

  /** A document has taken the tab: what it is, or why there is none. */
  async function arrived(t: Traveller, page: Page, url: string, failed: boolean, loader: string) {
    if (t.blank && url === 'about:blank') return
    // One the person was sent on from before it had come leaves where they go now as it is.
    if (t.coming?.loader !== loader || t.coming.visit === t.visits) t.pending = null
    if (!mayShow(url)) return
    t.documents++
    if (t.icon && t.icon.site !== siteOf(url)) t.icon = null
    Object.assign(t, { blank: false, trouble: null, failed, url: keptUrl(url) })
    deps.moved(t, url)
    void lookBeside(t)
    changed()
    if (!webUrl(url)) return
    // The proxy meets a site's name a moment before the page is said to be loading. It never decides whether a
    // page an agent made opens: aina answers for that, while Chromium still connects ahead to an https address.
    const away = t.app
      ? undefined
      : deps.turnedAway.since(t.loadingSince - 1_000).findLast((x) => x.target === targetOf(url))
    if (!away && !failed) return
    t.failed = true
    const code = failed ? await inTop(page, codeInPage).catch(() => '') : ''
    if (t.page !== page || t.pending !== null) return
    t.trouble = troubleFrom(url, away?.why ?? null, String(code))
    changed()
  }
  const inTop = (page: Page, expression: string) =>
    page.frames.evaluate({ id: page.target, session: page.session }, expression, 2_000)

  async function lookBeside(t: Traveller) {
    const { page } = t
    if (!page) return
    const [back, forward] = await Promise.all([entryBeside(page, 'back'), entryBeside(page, 'forward')]).catch(() => [
      null,
      null,
    ])
    if (t.page !== page || (t.beside.back === (back !== null) && t.beside.forward === (forward !== null))) return
    t.beside = { back: back !== null, forward: forward !== null }
    changed()
  }

  /** Only the person's own tabs, and only a page that opened. */
  const counts = (t: Traveller) =>
    t.lane === 'owner' && !t.app && !t.blank && !t.failed && t.pending === null && webUrl(t.url)

  /** A page stands in the tab: a visit when the tab was not at this address already. */
  function stood(t: Traveller) {
    if (!t.page || !counts(t) || t.url === t.recorded) return
    t.recorded = t.url
    deps.places.visit(t.url, t.title, t.icon?.site === siteOf(t.url) ? t.icon.name : null)
    for (const ms of namedMs) setTimeout(() => void lookAgain(t), ms)
  }

  /** Its document has been read. */
  function parsed(t: Traveller) {
    void lookForIcon(t)
    const { page, documents } = t
    setTimeout(() => {
      if (t.page === page && t.documents === documents && t.loading) void lookAgain(t).then(() => stood(t))
    }, settledMs)
  }

  /**
   * One tab asks for one icon at a time. A page that loads itself again and again would otherwise leave a
   * request behind each time, in the line all tabs of the browser wait in: the last one takes the place of
   * those before it.
   */
  const looking = new Map<Traveller, { again: boolean }>()
  async function lookForIcon(t: Traveller) {
    const going = looking.get(t)
    if (going) {
      going.again = true
      return
    }
    const mine = { again: true }
    looking.set(t, mine)
    try {
      while (mine.again) {
        mine.again = false
        await findIcon(t)
      }
    } finally {
      looking.delete(t)
    }
  }
  async function findIcon(t: Traveller) {
    const { page, url, documents } = t
    // A page an agent made asks aina for everything, and this would not go that way.
    if (!page || t.app || t.trouble || !webUrl(url)) return
    const isThere = () => t.page === page && t.documents === documents
    const name = await deps.icons.of(url, (expression) => inTop(page, expression), isThere).catch(() => null)
    if (!isThere()) return
    if (name && counts(t)) deps.places.icon(t.url, name)
    if (name === (t.icon?.name ?? null)) return
    t.icon = name === null ? null : { name, site: siteOf(url) }
    changed()
  }

  /** What Chromium says of its page. */
  function told(t: Traveller, info: Json) {
    const url = String(info.url)
    if (!mayShow(url)) {
      void t.page?.send('Page.navigate', { url: 'about:blank' }).catch(() => undefined)
      return
    }
    if (!url.startsWith('chrome-error:') && !t.blank) {
      t.url = keptUrl(url)
      t.title = plain(String(info.title ?? ''), longest.title)
      if (t.url === t.recorded && counts(t)) deps.places.name(t.url, t.title)
    }
    changed()
  }

  function loading(t: Traveller, begins: boolean) {
    // The page it had stops as well when it is sent elsewhere.
    if (t.pending !== null && !begins) return
    t.loading = begins
    if (begins) t.loadingSince = Date.now()
    else {
      void lookAgain(t).then(() => {
        stood(t)
        return lookForIcon(t)
      })
      void lookBeside(t)
    }
    changed()
  }

  /** A page can change its address without end: it is asked about at most this often. */
  const waitingFor = new Set<Traveller>()
  function movedWithin(t: Traveller) {
    if (waitingFor.has(t)) return
    waitingFor.add(t)
    setTimeout(() => {
      waitingFor.delete(t)
      void lookBeside(t)
      // While it loads, the end of that says where it is.
      if (!t.loading) void lookAgain(t).then(() => stood(t))
    }, withinMs)
  }

  return {
    wake,
    settle,
    sendTo,
    setOff,
    arrived,
    told,
    loading,
    movedWithin,
    parsed,
    /** A page opened this one, and knows where. */
    openedAt(t: Traveller) {
      t.blank = false
    },
    /** Its page is gone. Where it is, or was going, is where it opens again. */
    asleep(t: Traveller) {
      const url = t.pending === null ? t.url : keptUrl(t.pending)
      Object.assign(t, { url, loading: false, pending: null, blank: true, beside: { back: false, forward: false } })
    },
    /** While it has no page: where it opens next. */
    putAt(t: Traveller, url: string) {
      Object.assign(t, { url, title: '' })
    },
    crashed(t: Traveller) {
      t.trouble = { kind: 'crashed', url: cut(t.pending ?? t.url, longest.url), code: '' }
    },
  }
}

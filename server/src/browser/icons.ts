/**
 * The icons of sites. Chromium fetches them, so they take the proxy like everything else: this program's own
 * fetch() would not, since NO_PROXY in its environment leads around any proxy it is given. A blank page in a
 * browser context of its own fetches and paints, with no cookies and nothing of the person's in it. Only
 * pixels come back.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Json } from './cdp'
import { iconBytes, iconLimits, iconSize, pngOf, readyToPaint } from './image'

export const iconPolicy = {
  kept: 300,
  fetchMs: 8_000,
  paintMs: 2_000,
  idleMs: 20_000,
  freshMs: 7 * 86_400_000,
  /** Longest address of a picture, and longest picture in place of one. */
  link: 4_000,
  data: 32_000,
} as const

/**
 * What a page of aina asks for an icon by. Another one each time this program starts, or one who knows how it is
 * made could try the addresses of sites and learn which the person has been to.
 */
export type IconKey = string
/** The file's name. It stays on the disk. */
type FileName = string
/** The blank page. `hear` is told its events. */
export type Painter = {
  readonly send: (method: string, params?: Json, timeoutMs?: number) => Promise<Json>
  hear: (method: string, params: Json) => void
  readonly close: () => void
  /** It crashed, and answers nothing any more. */
  isDead: boolean
}

type Link = { readonly url: string; readonly type: string; readonly sizes: string }
const isLink = (l: unknown): l is Link =>
  typeof l === 'object' && l !== null && ['url', 'type', 'sizes'].every((k) => typeof Reflect.get(l, k) === 'string')
/** Runs in the page, in a world its scripts cannot reach. */
const linksInPage = `[...document.querySelectorAll('link[rel]')].filter((l) => /(^|\\s)icon(\\s|$)/i.test(l.rel) && l.href && l.href.length <= (/^data:/i.test(l.href) ? ${iconPolicy.data} : ${iconPolicy.link})).slice(0, 8).map((l) => ({ url: l.href, type: l.type.slice(0, 60), sizes: l.sizes.value.slice(0, 60) }))`

const nameOf = (url: string): FileName => createHash('sha256').update(url).digest('hex').slice(0, 24)

/** Best first: a picture near the size it is shown at, then any, and a drawing last. */
function inOrder(links: readonly Link[], page: string): string[] {
  const rank = ({ url, type, sizes }: Link) => {
    if (/svg/i.test(type) || /\.svg(\?|$)/i.test(url)) return 3000
    const sides = [...sizes.matchAll(/(\d{1,4})x\d/gi)].map((m) => Number(m[1]))
    if (!sides.length) return 1000
    return Math.min(...sides.map((s) => (s >= iconSize ? s - iconSize : 1500 - s)))
  }
  const usable = links.filter(({ url }) => /^(data|https?):/i.test(url))
  const best = usable.toSorted((a, b) => rank(a) - rank(b)).map((l) => l.url)
  return [...new Set([...best.slice(0, 3), new URL('/favicon.ico', page).href])]
}

function fromData(url: string): Buffer | null {
  const [, head, data] = url.match(/^data:([^,]{0,200}),([\s\S]*)$/i) ?? []
  if (head === undefined || data === undefined) return null
  try {
    return Buffer.from(decodeURIComponent(data), /;\s*base64$/i.test(head) ? 'base64' : 'utf8')
  } catch {
    return null
  }
}

/** Stops reading at the limit, however much there is. */
async function bodyOf(p: Painter, requestId: unknown): Promise<Buffer | null> {
  const { stream } = await p.send('Fetch.takeResponseBodyAsStream', { requestId })
  const pieces: Buffer[] = []
  let size = 0
  let whole = false
  try {
    while (!whole && size <= iconLimits.bytes) {
      const r = await p.send('IO.read', { handle: stream, size: 65_536 })
      const piece = Buffer.from(String(r.data), r.base64Encoded ? 'base64' : 'utf8')
      pieces.push(piece)
      size += piece.length
      whole = r.eof === true
    }
  } finally {
    await p.send('IO.close', { handle: stream }).catch(() => undefined)
    await p.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => undefined)
  }
  return size <= iconLimits.bytes ? Buffer.concat(pieces) : null
}

function fetchIcon(p: Painter, url: string): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('late')), iconPolicy.fetchMs)
    const done = (body: Buffer | null) => {
      clearTimeout(timer)
      p.hear = () => undefined
      resolve(body)
    }
    p.hear = (method, params) => {
      if (p.isDead) return done(null)
      if (method !== 'Fetch.requestPaused') return
      const { requestId, responseStatusCode: status } = params
      if (typeof status === 'number' && status >= 300 && status < 400) {
        void p.send('Fetch.continueRequest', { requestId }).catch(() => done(null))
      } else if (status === 200) void bodyOf(p, requestId).then(done, () => done(null))
      else {
        void p.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => undefined)
        done(null)
      }
    }
    const expression = `void (new Image().src = ${JSON.stringify(url)})`
    void p.send('Runtime.evaluate', { expression }).catch(() => done(null))
  })
}

async function paint(p: Painter, url: string): Promise<Buffer | null> {
  const expression = `(async () => {
    const side = ${iconSize}, i = new Image(); i.src = ${JSON.stringify(url)}; await i.decode()
    const w = i.naturalWidth || side, h = i.naturalHeight || side, k = Math.min(side / w, side / h)
    const g = new OffscreenCanvas(side, side).getContext('2d'); g.imageSmoothingQuality = 'high'
    g.drawImage(i, (side - w * k) / 2, (side - h * k) / 2, w * k, h * k)
    return btoa(String.fromCharCode(...g.getImageData(0, 0, side, side).data))
  })()`
  const r = await p.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    iconPolicy.paintMs,
  )
  const value = typeof r.result === 'object' && r.result ? Reflect.get(r.result, 'value') : null
  if (typeof value !== 'string' || value.length > iconBytes * 2) return null
  const pixels = Buffer.from(value, 'base64')
  return pixels.length === iconBytes ? pngOf(pixels) : null
}

export function createIcons(dir: string, open: () => Promise<Painter>) {
  const pathOf = (name: FileName) => join(dir, `${name}.png`)
  const salt = randomBytes(16)
  const keyOf = (name: FileName): IconKey => createHmac('sha256', salt).update(name).digest('hex').slice(0, 24)
  /** Not asked for again until Chromium starts anew. */
  const failed = new Set<FileName>()
  /** Off once a drawing took too long: Chromium may still be at it, and a second would only add to that. */
  let drawings = true

  let painter: Promise<Painter> | null = null
  let idle: ReturnType<typeof setTimeout> | null = null
  const wait = (ms: number | null) => {
    if (idle) clearTimeout(idle)
    idle = ms === null ? null : setTimeout(putAway, ms)
  }
  function putAway() {
    wait(null)
    const was = painter
    painter = null
    void was?.then((p) => p.close()).catch(() => undefined)
  }
  let queue: Promise<unknown> = Promise.resolve()
  /** One at a time: the page has one request in the air, and that is the one it is told of. */
  function withPainter<T>(isWanted: () => boolean, work: (p: Painter) => Promise<T>): Promise<T | 'unwanted'> {
    const mine = queue.then(async () => {
      if (!isWanted()) return 'unwanted'
      wait(null)
      if ((await painter?.catch(() => null))?.isDead) putAway()
      painter ??= open()
      try {
        const out = await work(await painter)
        wait(iconPolicy.idleMs)
        return out
      } catch (e) {
        putAway()
        throw e
      }
    })
    queue = mine.catch(() => undefined)
    return mine
  }

  const pictureOf = (url: string, isWanted: () => boolean) =>
    withPainter(isWanted, async (p) => {
      const file = /^data:/i.test(url) ? fromData(url) : await fetchIcon(p, url)
      const ready = file && readyToPaint(file)
      if (!ready || (ready.type === 'svg' && !drawings)) return null
      try {
        return await paint(p, ready.url)
      } catch (e) {
        if (ready.type === 'svg') drawings = false
        throw e
      }
    }).catch(() => null)

  function keep(name: FileName, png: Buffer) {
    if (!existsSync(dirname(dir))) return
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(`${pathOf(name)}.new`, png, { mode: 0o600 })
    renameSync(`${pathOf(name)}.new`, pathOf(name))
    const all = readdirSync(dir)
    if (all.length <= iconPolicy.kept) return
    const byAge = all.map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs })).sort((a, b) => a.at - b.at)
    for (const { name } of byAge.slice(0, all.length - iconPolicy.kept)) rmSync(join(dir, name), { force: true })
  }

  /**
   * Two tabs may be at the same site. A second request for the same picture, begun while the first is still
   * ending, would be taken for it and never heard of. It is fetched when its turn comes if one of them still
   * shows that site.
   */
  type Asked = { readonly by: (() => boolean)[]; readonly name: Promise<FileName | null> }
  const asking = new Map<FileName, Asked>()
  function one(url: string, isThere: () => boolean): Promise<FileName | null> {
    const name = nameOf(url)
    const asked = asking.get(name)
    if (asked) {
      asked.by.push(isThere)
      return asked.name
    }
    if (existsSync(pathOf(name)) && Date.now() - statSync(pathOf(name)).mtimeMs < iconPolicy.freshMs)
      return Promise.resolve(name)
    if (failed.has(name)) return Promise.resolve(null)
    const by = [isThere]
    const isWanted = () => {
      const wanted = by.some((there) => there())
      if (!wanted) asking.delete(name)
      return wanted
    }
    const made = pictureOf(url, isWanted).then((png) => {
      if (png === 'unwanted') return null
      asking.delete(name)
      if (png) keep(name, png)
      else if (failed.size < 2000) failed.add(name)
      return png && name
    })
    asking.set(name, { by, name: made })
    return made
  }

  return {
    /**
     * The icon of a page, by the links in it. `inPage` runs an expression in the page. Given up as soon as
     * `isThere` says that the tab shows something else.
     */
    async of(
      page: string,
      inPage: (expression: string) => Promise<unknown>,
      isThere: () => boolean,
    ): Promise<IconKey | null> {
      if (!/^https?:/i.test(page) || !URL.canParse(page)) return null
      const links = await inPage(linksInPage).catch(() => null)
      for (const url of inOrder(Array.isArray(links) ? links.filter(isLink) : [], page)) {
        if (!isThere()) return null
        const name = await one(url, isThere)
        if (name) return keyOf(name)
      }
      return null
    },
    read(key: IconKey): Buffer | null {
      if (!/^[0-9a-f]{24}$/.test(key) || !existsSync(dir)) return null
      const file = readdirSync(dir).find((f) => f.endsWith('.png') && keyOf(f.slice(0, -4)) === key)
      return file === undefined ? null : readFileSync(join(dir, file))
    },
    /** Chromium is gone, and its blank page with it. */
    drop() {
      wait(null)
      painter = null
      drawings = true
      failed.clear()
    },
  }
}

/**
 * Whether the words of each language fit where they stand (docs/decisions/59). For each language a real server
 * of its own, so the sample projects are in it too, at 390 and 1280 pixels: every main screen, every section
 * of the settings, and each menu, dialog and part that a button of theirs opens. The servers are at VERIFY_PORT and the
 * three after it. A program looks for text that leaves its button, is cut off or leaves the screen, and for controls that lie on each other. What Traditional
 * Chinese has too is not about language, and is left out.
 *
 * What is only worth a look, buttons whose words take two lines or end in an ellipsis, is listed and does not
 * fail. Screenshots go to web/out/languages-layout/<language>-<width>-<screen>.png.
 *
 *   VERIFY_PORT=4000 bun scripts/verify-languages-layout.ts [en ja …]   (after build:web)
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type BrowserContext, chromium, type Page } from 'playwright'
import { isLanguage, type Language, languages } from '../../server/src/core/languages'
import { inLanguage } from '../../server/src/core/speaking'
import { text as server } from '../../server/src/core/text'
import { text as en } from '../src/languages/en'
import { text as ja } from '../src/languages/ja'
import { text as zhCN } from '../src/languages/zh-CN'
import type { settingsPaths } from '../src/state/router'
import { type WebWords, text as zhTW } from '../src/text'
import { assert, call, createScript, setupLink, startServer, stopServer } from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3997)
const words: Record<Language, WebWords> = { 'zh-TW': zhTW, en, ja, 'zh-CN': zhCN }
const asked = process.argv.slice(2).filter(isLanguage)
/** Traditional Chinese first: the others are held against it. */
const checked = asked.length ? (['zh-TW', ...asked.filter((l) => l !== 'zh-TW')] as const) : languages
/** As the router has them, whose file needs a browser to load. The type has the addresses too. */
const sections: typeof settingsPaths = {
  profile: '/settings',
  login: '/settings/login',
  devices: '/settings/devices',
  agents: '/agents',
  secrets: '/settings/secrets',
  people: '/admin',
  general: '/admin/general',
  site: '/admin/login',
  address: '/admin/address',
  storage: '/admin/files',
  browser: '/admin/browser',
  terminal: '/admin/terminal',
  network: '/admin/network',
  other: '/admin/other',
}
const widths = [1280, 390] as const
const { step, openTab, shot, finish } = createScript({
  name: 'languages-layout',
  expected: /status of 40[134]/,
  pictures: {},
})

type State = Awaited<ReturnType<BrowserContext['storageState']>>
type Finding = {
  readonly kind: 'outside' | 'sideways' | 'spills' | 'cut' | 'overlaps' | 'wraps' | 'shortened' | 'touches'
  readonly at: string
  readonly words: string
}

/** Runs in the page. `at` says which element without saying its words, so that languages can be compared. */
function look(): { found: Finding[]; seenAny: boolean } {
  const found: Finding[] = []
  let texts = 0
  const seen = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  /** What others draw, and what people wrote. */
  const theirs = '.sheet-host, .doc-editor, .bn-editor, iframe, canvas, svg, .sr-only, .visually-hidden, pre, code'
  // One with no words of ours is not what to look at: the place for toasts is always open and mostly empty, and
  // a sheet has layers its maker draws.
  const speaks = (el: Element) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode())
      if (n.nodeValue?.trim() && n.parentElement && !n.parentElement.closest(theirs)) return true
    return false
  }
  const layers = [
    ...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[popover]'),
  ].filter((el) => seen(el) && !el.matches('.aina-toasts') && speaks(el))
  // Only what is on top can be used, and what it covers is not lying on it.
  const root = layers.at(-1) ?? document.body
  const name = (el: Element) => {
    const id = el.getAttribute('class')?.split(/\s+/).slice(0, 2).join('.') ?? ''
    return `${el.tagName.toLowerCase()}${id ? `.${id}` : ''}`
  }
  const where = (el: Element) => `${el.parentElement ? `${name(el.parentElement)} > ` : ''}${name(el)}`
  const say = (kind: Finding['kind'], el: Element, words = el.textContent ?? '') =>
    found.push({ kind, at: where(el), words: words.trim().replace(/\s+/g, ' ').slice(0, 60) })
  const scrolls = (el: Element | null): boolean => {
    for (let at = el; at && at !== document.documentElement; at = at.parentElement) {
      const o = getComputedStyle(at).overflowX
      if ((o === 'auto' || o === 'scroll') && at.scrollWidth > at.clientWidth) return true
    }
    return false
  }
  const holder =
    'button, a[class], [role="tab"], [role="button"], [role="menuitem"], [role="option"], label, th, .badge, select'
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const el = node.parentElement
    if (!node.nodeValue?.trim() || !el || el.closest(theirs) || !seen(el)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    if (box.width < 2 || box.height < 2) continue
    texts++
    const style = getComputedStyle(el)
    // Hidden from sight for those who listen.
    if (el.clientWidth <= 1 && style.position === 'absolute') continue
    const clips = style.overflowX === 'hidden' || style.overflowX === 'clip'
    const over = clips && el.scrollWidth > el.clientWidth + 1
    const control = el.closest(holder)
    if (over && style.textOverflow !== 'ellipsis' && style.webkitLineClamp === 'none') say('cut', el, node.nodeValue)
    else if (over && control) say('shortened', el, node.nodeValue)
    else if (!over && (box.right > innerWidth + 1 || box.left < -1) && !scrolls(el)) say('outside', el, node.nodeValue)
    // A label in a column that is too narrow for it runs into what is beside it.
    const bare = style.display !== 'inline' && style.overflowX === 'visible' && !control
    if (bare && box.right > el.getBoundingClientRect().right + 1) say('spills', el, node.nodeValue)
    if (!control || over) continue
    const held = control.getBoundingClientRect()
    if (box.right > held.right + 1 || box.left < held.left - 1 || box.bottom > held.bottom + 2)
      say('spills', control, node.nodeValue)
    const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top / 4)))
    if (lines.size > 1 && control.matches('button, [role="tab"], .badge')) say('wraps', control, node.nodeValue)
  }
  // Two sentences put together with nothing between them, which only a language with spaces shows.
  if (document.documentElement.lang === 'en')
    for (const el of root.querySelectorAll('p, span, small, li, dd, td'))
      if (
        seen(el) &&
        !el.closest(theirs) &&
        /[a-z][.!?;:,][A-Z][a-z ]/.test(el.textContent ?? '') &&
        ![...el.children].some((c) => getComputedStyle(c).display !== 'inline')
      )
        say('touches', el)
  // A strip of tabs or a table may move sideways. A page or a dialog that does is wider than it was made to be.
  for (const el of [root, ...root.querySelectorAll('*')]) {
    const o = getComputedStyle(el).overflowX
    const moves = (o === 'auto' || o === 'scroll') && el.scrollWidth > el.clientWidth + 1 && el.clientHeight > 160
    if (moves && seen(el) && !el.closest(theirs) && !el.querySelector('table, [role="grid"], .sheet-host'))
      say('sideways', el)
  }
  const controls = [...root.querySelectorAll('button, a[href], input, select, textarea, [role="tab"]')].filter((el) => {
    if (!seen(el) || el.closest(theirs)) return false
    const r = el.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return r.width > 4 && r.height > 4 && !!top && (el.contains(top) || top.contains(el))
  })
  // What shows of it: the rest may have scrolled away under the header or the button beside the strip it is in.
  const shows = (el: Element) => {
    const r = el.getBoundingClientRect()
    const box = { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
    // Nothing around it cuts what is fixed to the screen.
    for (let at = el; getComputedStyle(at).position !== 'fixed' && at.parentElement; at = at.parentElement) {
      const up = at.parentElement
      const { overflowX, overflowY } = getComputedStyle(up)
      const edge = up.getBoundingClientRect()
      if (overflowX !== 'visible') {
        box.left = Math.max(box.left, edge.left)
        box.right = Math.min(box.right, edge.right)
      }
      if (overflowY !== 'visible') {
        box.top = Math.max(box.top, edge.top)
        box.bottom = Math.min(box.bottom, edge.bottom)
      }
    }
    return box
  }
  for (const [i, a] of controls.entries()) {
    const p = shows(a)
    for (const b of controls.slice(i + 1)) {
      if (a.contains(b) || b.contains(a)) continue
      const q = shows(b)
      const wide = Math.min(p.right, q.right) - Math.max(p.left, q.left)
      const high = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)
      if (wide > 3 && high > 3)
        say(
          'overlaps',
          a,
          `${a.textContent || a.getAttribute('aria-label')} × ${b.textContent || b.getAttribute('aria-label')}`,
        )
    }
  }
  return { found, seenAny: texts + controls.length > 0 }
}

const all = new Map<string, Map<string, Finding>>()
const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle', { timeout: 1000 }).catch(() => undefined)
  await page.waitForTimeout(350)
}

async function check(page: Page, l: Language, width: number, screen: string) {
  const here = all.get(`${l} ${width}`) ?? new Map<string, Finding>()
  all.set(`${l} ${width}`, here)
  const { found, seenAny } = await page.evaluate(look)
  // Or it looked at the wrong thing, and would say that all is well.
  assert(seenAny, `${screen}: nothing to look at`)
  for (const f of found) here.set(`${screen}: ${f.kind} ${f.at}`, f)
}

/**
 * That the check finds what it is for, on this very page: a button with words too long for it, words off the
 * screen, and a button on top of another. Once it found nothing at all, since it looked at an empty layer.
 */
async function catches(page: Page) {
  await page.evaluate(() => {
    const planted = document.createElement('div')
    // The page allows no styles in HTML.
    const add = (tag: string, words: string, style: Partial<CSSStyleDeclaration>) =>
      Object.assign(planted.appendChild(document.createElement(tag)), { textContent: words }) &&
      Object.assign((planted.lastElementChild as HTMLElement).style, { whiteSpace: 'nowrap', ...style })
    add('button', 'Much too long for a button this small', { width: '60px' })
    add('p', 'Runs off the right of the screen', { position: 'fixed', top: '90px', left: `${innerWidth - 40}px` })
    const beside: Partial<CSSStyleDeclaration> = { position: 'fixed', top: '140px', width: '90px', zIndex: '9' }
    // Right of the sidebar, which would lie on top.
    const from = Math.max(0, document.querySelector('main')?.getBoundingClientRect().left ?? 0)
    add('button', 'Planted', { ...beside, left: `${from + 40}px` })
    add('button', 'On top', { ...beside, left: `${from + 100}px` })
    document.querySelector('main')?.prepend(planted)
  })
  const kinds = new Set(
    (await page.evaluate(look)).found.filter((f) => /too long|Runs off|Planted/.test(f.words)).map((f) => f.kind),
  )
  const missed = (['spills', 'outside', 'overlaps'] as const).filter((kind) => !kinds.has(kind))
  assert(missed.length === 0, `planted and not found: ${missed.join()}`)
}

const layer = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
/**
 * Presses each button of a screen, one after another, and looks at what that opens or unfolds. Their order is
 * the same in every language, and the data is thrown away. The sidebar is on every screen and pressed on one.
 * The toolbar inside a spreadsheet is its maker's.
 */
async function pressEach(page: Page, l: Language, width: number, screen: string, go: () => Promise<void>) {
  const outside = screen === 'project' ? '' : ':not(.sidebar *)'
  const buttons = page.locator(`:is(button, summary, [role="button"])${outside}:not(.sheet-host *):visible`)
  const count = Math.min(await buttons.count(), screen === 'project' ? 40 : 24)
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i)
    if (!(await button.isVisible().catch(() => false)) || !(await button.isEnabled().catch(() => false))) continue
    const before = await page.locator('body').innerText()
    const pressed = await button.click({ timeout: 700 }).then(
      () => true,
      () => false,
    )
    if (!pressed) continue
    await page.waitForTimeout(250)
    const opened = (await page.locator(layer).filter({ visible: true }).count()) > 0
    if (!opened && (await page.locator('body').innerText()) === before) continue
    await check(page, l, width, `${screen} pressed ${i}`)
    await shot(page, `${l}-${width}-${screen}-${i}`)
    await go()
  }
}

const browser = await chromium.launch()
/** One language, on a server at a port of its own, so that all of them are looked at side by side. */
async function lookAt(l: Language, port: number) {
  const base = `http://localhost:${port}`
  const work = mkdtempSync(join(tmpdir(), 'aina-verify-languages-layout-'))
  const running = startServer(join(work, 'data'), port, { AINA_LANGUAGE: l, AINA_BROWSER: 'on', AINA_TERMINAL: 'on' })
  const link = await setupLink(running)
  const contextOf = (width: number, storageState?: State) =>
    browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 800 },
      isMobile: width === 390,
      hasTouch: width === 390,
      locale: l,
      timezoneId: 'Asia/Taipei',
      ...(storageState && { storageState }),
    })
  const setup = await contextOf(1280)
  const page = await openTab(setup)
  const said = <T>(word: () => T) => inLanguage(l, word)
  const t = words[l]
  const paths: Record<string, string> = {}

  await step(page, `${l}: the first account, with samples of its language`, async () => {
    await page.goto(link)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('Ann')
    await page.getByRole('button', { name: said(() => server.auth.setupSubmit), exact: true }).click()
    await page.waitForURL(/\/p\/[^/]+\/n\//, { timeout: 30_000 })
    const { projects } = await call<{ projects: { id: string }[] }>(page, 'projects.list', {})
    for (const { id } of projects) {
      type Tree = { tree: { id: string; kind: string }[] }
      const { tree } = await call<Tree>(page, 'projects.get', { projectId: id })
      const whole = tree.some((n) => n.kind === 'sheet')
      for (const n of tree) paths[whole ? n.kind : `welcome-${n.kind}`] = `/p/${id}/n/${n.id}`
      if (whole)
        Object.assign(paths, { project: `/p/${id}`, files: `/p/${id}/files`, automation: `/p/${id}/automation` })
    }
    assert(paths.doc && paths.database && paths.sheet && paths.app, 'the sample trip has one of each')
  })
  const state = await setup.storageState()

  for (const width of widths) {
    await step(page, `${l} ${width}: before anyone is signed in`, async () => {
      const context = await contextOf(width)
      const stranger = await openTab(context)
      for (const [screen, path] of [
        ['login', '/'],
        ['link-gone', '/auth/login/nothing'],
        ['invite-gone', '/auth/invite/nothing'],
      ] as const) {
        await stranger.goto(base + path)
        await settle(stranger)
        await check(stranger, l, width, screen)
        await shot(stranger, `${l}-${width}-${screen}`)
      }
      await context.close()
    })
    await step(page, `${l} ${width}: the workspace and all of the settings`, async () => {
      const context = await contextOf(width, state)
      const mine = await openTab(context)
      const screens = {
        ...paths,
        ...Object.fromEntries(Object.entries(sections).map(([s, p]) => [`settings-${s}`, p])),
      }
      await mine.goto(base + (paths.project ?? '/'))
      await settle(mine)
      await catches(mine)
      for (const [screen, path] of Object.entries(screens)) {
        const go = async () => {
          await mine.goto(base + path)
          await settle(mine)
        }
        await go()
        assert((await mine.locator('html').getAttribute('lang')) === l, 'the page is in the language')
        await check(mine, l, width, screen)
        await shot(mine, `${l}-${width}-${screen}`)
        if (!screen.startsWith('welcome')) await pressEach(mine, l, width, screen, go)
      }
      await mine.goto(base + (paths.project ?? '/'))
      await settle(mine)
      await mine.getByRole('button', { name: t.share.open, exact: true }).first().click()
      await settle(mine)
      await check(mine, l, width, 'share')
      await shot(mine, `${l}-${width}-share`)
      await context.close()
    })
  }
  await setup.close()
  await stopServer(running)
  rmSync(work, { recursive: true, force: true })
}
await Promise.all(checked.map((l, i) => lookAt(l, PORT + i)))

const looks: ReadonlySet<Finding['kind']> = new Set(['wraps', 'shortened'])
await step(
  await openTab(await browser.newContext()),
  'every language fits where Traditional Chinese does',
  async () => {
    const wrong: string[] = []
    const worthALook: string[] = []
    for (const l of checked.filter((l) => l !== 'zh-TW')) {
      for (const width of widths) {
        const usual = all.get(`zh-TW ${width}`)
        for (const [key, f] of all.get(`${l} ${width}`) ?? []) {
          if (usual?.has(key)) continue
          const line = `${l} ${width} ${key}: ${f.words}`
          if (looks.has(f.kind)) worthALook.push(line)
          else wrong.push(line)
        }
      }
    }
    for (const [where, found] of all) console.log(`  ${where}: ${found.size} found, with the usual ones`)
    // What Traditional Chinese has as well is not of the languages, and still said: once, with its first words.
    const usual = new Map<string, string>()
    for (const width of widths)
      for (const f of all.get(`zh-TW ${width}`)?.values() ?? [])
        if (!usual.has(`${width} ${f.kind} ${f.at}`)) usual.set(`${width} ${f.kind} ${f.at}`, f.words)
    for (const [key, words] of usual) console.log(`  USUAL ${key}: ${words}`)
    for (const line of worthALook) console.log(`  LOOK  ${line}`)
    for (const line of wrong) console.log(`  WRONG ${line}`)
    assert(wrong.length === 0, `${wrong.length} do not fit, listed above`)
  },
)
await browser.close()
finish()

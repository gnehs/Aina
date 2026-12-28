/**
 * The pictures in the README, in each language, taken at twice the size from a real server with the sample
 * trip (docs/decisions/40): an agent asks to be connected and edits the trip over MCP, writes an app that adds
 * up the spending, and stops before it pays in a small shop on this machine. The person looks.
 * Not a check, so `verify` does not run it. Build the front end first.
 *
 *   bun run build:web && bun web/scripts/readme-shots.ts          every language
 *   bun web/scripts/readme-shots.ts en ja                         some of them
 *
 * Writes docs/images/ for the README in English and docs/images/<language>/ for the others.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContextOptions, chromium } from 'playwright'
import { isLanguage, type Language, languages } from '../../server/src/core/languages'
import { starterWords } from '../../server/src/core/starters/words'
import { ainaJson } from '../../server/src/testing/aina-json'
import { text as en } from '../src/languages/en'
import { text as ja } from '../src/languages/ja'
import { text as zhCN } from '../src/languages/zh-CN'
import { type WebWords, text as zhTW } from '../src/text'
import {
  assert,
  atRest,
  call,
  connect,
  dismissToasts,
  must,
  pressConnect,
  setupLink,
  startServer,
  stopServer,
  tool,
} from './harness'
import { type ShotWords, shotWords } from './readme-words'

const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 95
const BASE = `http://localhost:${PORT}`
const REPO = new URL('../..', import.meta.url).pathname
const webWords: Readonly<Record<Language, WebWords>> = { 'zh-TW': zhTW, en, ja, 'zh-CN': zhCN }

type Tree = { basis: number; tree: { id: string; title: string }[] }
type Rows = { basis: number; rows: { cells: Record<string, string> }[] }
type App = {
  repo: string
  folder: string
  live: { url: string; number: number } | null
  versions: { buildId: string }[]
}
type Layer = { png: Buffer; css: string }

const asked = process.argv.slice(2)
assert(asked.every(isLanguage), `languages are ${languages.join(', ')}`)

/** A shop with one thing in the cart. Nothing but this machine is opened. */
function openShop(l: Language, { name, links, cart, lines, pay, quote }: ShotWords['shop']) {
  const escaped = (s: string) => s.replaceAll('&', '&amp;')
  return Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () =>
      new Response(
        `<!doctype html><html lang="${l}"><meta charset="utf-8"><title>${cart}</title><style>
          body { margin: 0; font: 18px/1.6 system-ui, sans-serif; background: #faf6ef; color: #33291c }
          header { height: 72px; padding: 0 48px; display: flex; align-items: center; gap: 32px; background: #3c5a4a; color: #fff; font-weight: 600 }
          a { color: #3c5a4a } header a { color: #dfe9e2; font-weight: 400 }
          main { padding: 32px 48px } h1 { font-size: 30px; margin: 0 0 24px }
          section { display: flex; gap: 28px } i { width: 180px; height: 130px; border-radius: 12px; background: linear-gradient(#f3d9a4, #d99a4e) }
          button { height: 48px; margin: 28px 0; padding: 0 28px; border: 0; border-radius: 8px; background: #c2632f; color: #fff; font: 600 17px system-ui, sans-serif }
        </style><header>${escaped(name)} ${links.map((s) => `<a href="/">${s}</a>`).join(' ')}</header>
        <main><h1>${cart}</h1><section><i></i><div>${lines.join('<br>')}</div></section>
        <form method="post"><button>${pay}</button></form><a href="/">${quote}</a></main>`,
        { headers: { 'content-type': 'text/html; charset=utf-8' } },
      ),
  })
}

/** Pictures side by side on a plain ground, each with a frame, so a white page has an edge on GitHub. */
async function compose(browser: Browser, file: string, width: number, height: number, layers: Layer[]) {
  const context = await browser.newContext({ deviceScaleFactor: 2, viewport: { width, height } })
  const page = await context.newPage()
  const images = layers.map(
    ({ png, css }) => `<img style="${css}" src="data:image/png;base64,${png.toString('base64')}">`,
  )
  await page.setContent(`<style>
    body { margin: 0; height: 100vh; position: relative; overflow: hidden; background: #ece7dd }
    img { position: absolute; display: block; border-radius: 12px; box-shadow: 0 0 0 1px #d8d1c3, 0 18px 40px #4a3f2a2e }
  </style>${images.join('')}`)
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0))
  // WebP: four languages of these are about 3 MB, and 8 as PNG.
  const webp = await page.evaluate(
    async (png) => {
      const image = new Image()
      image.src = `data:image/png;base64,${png}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      canvas.getContext('2d')?.drawImage(image, 0, 0)
      return canvas.toDataURL('image/webp', 0.95).split(',')[1] ?? ''
    },
    (await page.screenshot()).toString('base64'),
  )
  writeFileSync(file, Buffer.from(webp, 'base64'))
  await context.close()
}

async function takeIn(l: Language) {
  const t = webWords[l]
  const say = shotWords[l]
  const { travel, welcome } = starterWords[l]
  const out = join(REPO, 'docs/images', l === 'en' ? '' : l)
  mkdirSync(out, { recursive: true })
  const work = mkdtempSync(join(tmpdir(), 'aina-readme-'))
  const shop = openShop(l, say.shop)
  const server = startServer(join(work, 'data'), PORT, {
    AINA_LANGUAGE: l,
    AINA_BROWSER_ALLOW_PRIVATE: `localhost:${shop.port}`,
  })
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const base: BrowserContextOptions = { locale: l, timezoneId: 'Asia/Taipei', deviceScaleFactor: 2 }
  const viewport = { width: 1280, height: 800 }
  try {
    const context = await browser.newContext({ ...base, viewport })
    const page = await context.newPage()
    const main = page.getByRole('main')

    async function askToConnect(): Promise<{ token: string; card: Buffer }> {
      const asked = (await (
        await fetch(`${BASE}/api/connect`, {
          method: 'POST',
          body: new URLSearchParams({ name: say.helper, system: 'Claude Code' }),
        })
      ).json()) as { device_code: string; verification_uri_complete: string; user_code: string }
      await page.goto(asked.verification_uri_complete)
      await page.getByText(asked.user_code).waitFor()
      await page.waitForTimeout(350)
      await page.setViewportSize({ width: 1280, height: 1000 })
      const card = await page.locator('.entry-paper').screenshot()
      await page.setViewportSize(viewport)
      await pressConnect(page, t.connect.connect)
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 1500))
        const answer = (await (
          await fetch(`${BASE}/api/connect/token`, {
            method: 'POST',
            body: new URLSearchParams({
              grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
              device_code: asked.device_code,
            }),
          })
        ).json()) as { access_token?: string }
        if (answer.access_token) return { token: answer.access_token, card }
      }
      throw new Error('the agent got no token')
    }
    /** Where an app opens with this version of it live. What the person's own agent pushes goes live by itself. */
    async function openedAt(at: { projectId: string; nodeId: string }, version: number): Promise<string> {
      for (let i = 0; i < 300; i++) {
        const { live, versions } = await call<App>(page, 'apps.get', at)
        if (live?.number === version) return live.url
        if (version === 1 && versions[0]) {
          const { basis } = await call<Tree>(page, 'projects.get', { projectId: at.projectId })
          await call(page, 'apps.publish', { ...at, basis, buildId: versions[0].buildId })
        } else await page.waitForTimeout(200)
      }
      throw new Error(`version ${version} is not live`)
    }

    await page.goto(await setupLink(server))
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill(say.person)
    await page.locator('input[name="displayName"]').press('Enter')
    await main.locator('.doc-editor').getByRole('heading', { name: /^4\. / }).waitFor()
    await page.waitForTimeout(500)
    await dismissToasts(page)
    const welcomeDoc = await page.screenshot()

    const { projects } = await call<{ projects: { id: string; name: string }[] }>(page, 'projects.list', {})
    const projectId = projects.find((p) => p.name === travel.name)?.id
    assert(projectId, `the sample trip in ${projects.map((p) => p.name).join()}`)
    const { tree } = await call<Tree>(page, 'projects.get', { projectId })
    const node = (title: string) => {
      const found = tree.find((n) => n.title === title)
      assert(found, `the trip has ${title}`)
      return found.id
    }
    const goTo = (title: string) => page.goto(`${BASE}/p/${projectId}/n/${node(title)}`)

    const { token, card } = await askToConnect()
    await page.getByText(t.connect.decided.connected.body).waitFor()

    const mcp = await connect(`${BASE}/mcp`, token)
    const data = { projectId, nodeId: node(travel.pages.data) }
    const { places, plan } = travel.columns
    const itinerary = () =>
      tool<Rows>(mcp, 'query_table', {
        ...data,
        table: travel.tables.plan,
        sort: [{ column: plan.date, direction: 'asc' }],
      }).then(must)
    const days = [...new Set((await itinerary()).rows.map((r) => r.cells[plan.date]))]
    const { night, shrine, garden } = say.edits
    const edits = [
      { ...night, city: travel.cities.osaka, day: days[3], time: '21:00' },
      { ...shrine, city: travel.cities.kyoto, day: days[2], time: '17:00' },
      { ...garden, city: travel.cities.kyoto, day: days[1], time: '17:00' },
    ]
    const schedule = { projectId, nodeId: node(travel.pages.schedule) }
    for (const [range, value] of [
      ['C10', garden.place],
      ['D10', shrine.place],
      ['E14', night.place],
    ]) {
      const { basis } = must(await tool<{ basis: number }>(mcp, 'read_sheet', schedule))
      must(await tool(mcp, 'edit_sheet', { ...schedule, basis, range, values: [[value]], reason: say.fillIn }))
    }
    for (const [i, e] of edits.entries()) {
      const rowId = `row_readmeshot${i}`
      must(
        await tool(mcp, 'write_tables', {
          ...data,
          basis: (await itinerary()).basis,
          reason: e.reason,
          writes: [
            {
              table: travel.tables.places,
              rows: [{ rowId, create: true, cells: { [places.name]: e.place, [places.city]: e.city } }],
            },
            {
              table: travel.tables.plan,
              rows: [
                { cells: { [plan.item]: e.place, [plan.date]: e.day, [plan.time]: e.time, [plan.place]: [rowId] } },
              ],
            },
          ],
        }),
      )
    }

    // A little taller, so that the row with the total is whole above the scroll bar.
    await page.setViewportSize({ width: 1280, height: 820 })
    await goTo(travel.pages.schedule)
    await page.locator('canvas').first().waitFor()
    await page.waitForTimeout(2000)
    await dismissToasts(page)
    const sheet = await page.screenshot()
    await page.setViewportSize(viewport)

    await goTo(travel.pages.overview)
    await main.getByRole('heading', { level: 2 }).first().waitFor()
    await page.waitForTimeout(500)
    const doc = await page.screenshot()
    await main.locator('.doc-editor a').first().click()
    await main.locator('.db-event').first().waitFor()
    await page.waitForTimeout(700)
    const calendar = await page.screenshot()

    await page.goto(`${BASE}/p/${projectId}`)
    await page
      .locator('.titlebar')
      .getByRole('button', { name: t.nodeMenu.actions(travel.name) })
      .click()
    await page.getByRole('menuitem', { name: t.history.title }).click()
    const history = page.getByRole('dialog', { name: t.history.title })
    await history.getByText(garden.reason).waitFor()
    await atRest(history)
    await page.waitForTimeout(350)
    const panel = await history.boundingBox()
    const last = await history.getByText(night.reason).boundingBox()
    assert(panel && last, 'the three changes are on the screen')
    const changes = await page.screenshot({ clip: { ...panel, height: last.y + last.height + 20 - panel.y } })

    const phone = await browser.newContext({
      ...base,
      viewport: { width: 390, height: 640 },
      isMobile: true,
      hasTouch: true,
      storageState: await context.storageState(),
    })
    const small = await phone.newPage()
    await small.goto(await openedAt({ projectId, nodeId: node(travel.pages.app) }, 1))
    const frame = small.frameLocator('iframe')
    await frame.getByRole('checkbox').first().click()
    await frame.getByText('1 / 4').waitFor()
    await small.waitForTimeout(500)
    const today = await small.screenshot()
    await phone.close()

    // The app that adds up the spending is the example agents are given, in this language.
    const { id: tripId } = await call<{ id: string }>(page, 'projects.create', { name: say.budget.旅行預算 })
    const create = async (kind: string, title: string) => {
      const { basis } = await call<Tree>(page, 'projects.get', { projectId: tripId })
      const input = { projectId: tripId, basis, parentId: null, kind, title }
      return (await call<{ id: string }>(page, 'tree.create_node', input)).id
    }
    const { 花費: spending, 類別: kind, 金額: amount, 日期: date } = say.budget
    const table = async (title: string, rows: Record<string, unknown>[]) => {
      const at = { projectId: tripId, nodeId: await create('database', title) }
      const basis = async () => (await call<Tree>(page, 'projects.get', { projectId: tripId })).basis
      await call(page, 'database.change_schema', {
        ...at,
        basis: await basis(),
        ops: [{ op: 'add', name: amount, type: 'number' }],
      })
      const cells = rows.map((r) => ({ cells: r }))
      await call(page, 'database.write_rows', { ...at, basis: await basis(), rows: cells, addOptions: true })
      return at.nodeId
    }
    const expenses = await table(
      spending,
      Array.from({ length: 24 }, (_, i) => ({
        [date]: `2026-04-0${1 + (i % 5)}`,
        [kind]: say.kinds[i % 4],
        [amount]: [2400, 380, 520, 300][i % 4],
      })),
    )
    const limits = [15_000, 2_000, 4_000, 3_000]
    const budgets = await table(
      say.budgets,
      say.kinds.map((name, i) => ({ [kind]: name, [amount]: limits[i] })),
    )
    const app = { projectId: tripId, nodeId: await create('app', say.budget.旅行預算) }
    const { repo, folder } = must(await tool<App>(mcp, 'get_app', app))
    const clone = join(work, 'clone')
    const git = async (...args: string[]) => {
      const env = {
        PATH: process.env.PATH ?? '',
        HOME: work,
        // Or the git of a Mac keeps the token in a keychain, which is not in this home, and asks about it.
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_AUTHOR_NAME: say.helper,
        GIT_AUTHOR_EMAIL: 'agent@example.test',
        GIT_COMMITTER_NAME: say.helper,
        GIT_COMMITTER_EMAIL: 'agent@example.test',
      }
      const proc = Bun.spawn(['git', ...args], { cwd: work, env, stdout: 'pipe', stderr: 'pipe' })
      const said = (await Promise.all([proc.stdout, proc.stderr].map((s) => new Response(s).text()))).join('')
      assert((await proc.exited) === 0, `git ${args[0]}: ${said}`)
    }
    await git('clone', '-q', repo.replace('://', `://agent:${token}@`), clone)
    const example = readFileSync(join(REPO, 'ui/examples/budget.tsx'), 'utf8')
      .replace(/ *\/\/.*/g, '')
      .replace('nd_花費', expenses)
      .replace('nd_預算', budgets)
      .replace(new RegExp(Object.keys(say.budget).join('|'), 'g'), (s) => say.budget[s as keyof typeof say.budget])
    writeFileSync(
      join(clone, folder, 'src/main.tsx'),
      `import { createRoot } from 'react-dom/client'\n${example}
document.documentElement.lang = '${l}'
const root = document.getElementById('root')
if (root) createRoot(root).render(<Budget />)
`,
    )
    writeFileSync(
      join(clone, folder, 'aina.json'),
      ainaJson({ read: [expenses, budgets], look: { style: 'tool', color: 'green' } }),
    )
    await git('-C', clone, 'commit', '-qam', say.budget.旅行預算)
    await git('-C', clone, 'push', 'origin', 'main')
    const wide = await context.newPage()
    await wide.setViewportSize({ width: 1280, height: 740 })
    await wide.goto(await openedAt(app, 2))
    await wide.frameLocator('iframe').getByText('$21,600').waitFor()
    await wide.waitForTimeout(700)
    const budget = await wide.screenshot()
    await wide.close()

    const { id: homeId } = await call<{ id: string }>(page, 'projects.create', { name: say.home })
    const { basis } = await call<Tree>(page, 'projects.get', { projectId: homeId })
    const { id: windowId } = await call<{ id: string }>(page, 'tree.create_node', {
      ...{ projectId: homeId, basis, parentId: null },
      ...{ kind: 'browser', title: t.kindName.browser },
    })
    await page.setViewportSize({ width: 1280, height: 860 })
    await page.goto(`${BASE}/p/${homeId}/n/${windowId}`)
    await page.getByRole('button', { name: t.details.title, exact: true }).click()
    const cart = must(
      await tool<{ tab: string; page: string }>(mcp, 'browser_open', {
        ...{ projectId: homeId, url: `http://localhost:${shop.port}/cart`, read: true },
      }),
    )
    const ref = cart.page
      .split('\n')
      .find((line) => line.includes(say.shop.pay))
      ?.match(/\[(e\d+)\]/)?.[1]
    assert(ref, `no button to pay with in ${cart.page}`)
    const button = { projectId: homeId, tab: cart.tab, ref }
    must(await tool(mcp, 'browser_read', { projectId: homeId, tab: cart.tab }))
    const press = await tool(mcp, 'browser_act', { ...button, action: 'click', reason: say.shop.checkOut })
    assert(!press.ok, 'it paid without asking')
    must(
      await tool(mcp, 'request_approval', {
        ...{ ...button, kind: 'pay', what: say.shop.what, target: say.shop.name, amount: say.shop.amount },
        waitSeconds: 0,
      }),
    )
    await page.locator('.browser-card').getByRole('button', { name: t.browser.approve }).waitFor()
    await page.locator('.browser-screen[data-ready] canvas').waitFor()
    await page.waitForTimeout(700)
    await dismissToasts(page)
    const approval = await page.screenshot()
    await mcp.close()

    const put = (name: string, height: number, layers: Layer[]) =>
      compose(browser, join(out, `${name}.webp`), 1280, height, layers)
    await Promise.all([
      put('hero', 760, [
        { png: sheet, css: 'left:48px; top:32px; width:1060px' },
        { png: changes, css: 'right:40px; bottom:40px; width:350px' },
      ]),
      put('connect', 760, [
        { png: welcomeDoc, css: 'left:48px; top:48px; width:1000px' },
        { png: card, css: 'right:48px; bottom:40px; max-width:370px; max-height:690px' },
      ]),
      put('workspace', 760, [
        { png: doc, css: 'left:48px; top:48px; width:880px' },
        { png: calendar, css: 'right:48px; bottom:40px; width:820px' },
      ]),
      put('apps', 590, [
        { png: budget, css: 'left:48px; top:36px; width:890px' },
        { png: today, css: 'right:48px; bottom:36px; width:310px; border-radius:24px' },
      ]),
      put('browser', 760, [{ png: approval, css: 'left:90px; top:40px; width:1100px' }]),
    ])
    console.log(`${welcome.name}: wrote ${out}`)
  } catch (e) {
    const failed = join(REPO, 'web/out/readme-failed.png')
    await browser.contexts().at(-1)?.pages().at(-1)?.screenshot({ path: failed })
    console.error(`${l} stopped here: ${failed}`)
    throw e
  } finally {
    await browser.close()
    await stopServer(server)
    await shop.stop(true)
    rmSync(work, { recursive: true, force: true })
  }
}

for (const l of asked.length ? asked : languages) await takeIn(l)

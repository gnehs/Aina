/**
 * A map in an app, in headless Chromium against a real server and a real `git push`. The agent takes the map
 * page out of the skill app-ui as it stands, declares an area and pushes: 小安 sees it being prepared, then the
 * map, at both widths, with no request to anywhere but Aina. An admin sees what the cache holds and empties it.
 * No network: the packages come from an npm of its own, and the map from a few blocks kept in the fixtures
 * (© OpenStreetMap contributors).
 *
 * Screenshots go to web/out/app-maps/. Exits non-zero on any failed step or console error (CSP violations
 * included).
 *
 *   VERIFY_PORT=4000 bun scripts/verify-app-maps.ts    when the default port is taken
 */

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium, type Frame, type Page } from 'playwright'
import { ainaJson } from '../../server/src/testing/aina-json'
import { fakeNpm } from '../../server/src/testing/npm'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  must,
  setupLink,
  signUp,
  startServer,
  stopServer,
  tool,
} from './harness'
import { settingsDialog } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3996)
const BASE = `http://localhost:${PORT}`
const AGENT = 'Rakazo'

const { step, open, shot, finish } = createScript({
  name: 'app-maps',
  expected: /^$/,
  pictures: {},
})
const work = mkdtempSync(join(tmpdir(), 'aina-verify-app-maps-'))
const data = join(work, 'data')
const hold = join(data, 'hold-maps')

const gitEnv = {
  PATH: process.env.PATH ?? '',
  HOME: work,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: AGENT,
  GIT_AUTHOR_EMAIL: 'agent@example.test',
  GIT_COMMITTER_NAME: AGENT,
  GIT_COMMITTER_EMAIL: 'agent@example.test',
}
const git = (cwd: string, ...args: string[]) =>
  new Promise<string>((resolve, reject) => {
    const proc = spawn('git', args, { cwd, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    proc.stdout.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.stderr.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`git ${args[0]}: ${out}`))))
  })

const npm = fakeNpm()
const packages = {
  leaflet: '1.9.4',
  'protomaps-leaflet': '5.1.0',
  pmtiles: '3.2.1',
  '@types/leaflet': '1.9.23',
}
for (const [name, version] of Object.entries(packages)) npm.addInstalled(name, version)

const server = startServer(
  data,
  PORT,
  { AINA_NPM_REGISTRY: npm.url },
  undefined,
  'server/src/testing/serve-with-maps.ts',
)

type Overview = { repo: string; folder: string; live: { url: string } | null }

async function appFrame(page: Page): Promise<Frame> {
  const frame = await (await page.waitForSelector('iframe')).contentFrame()
  assert(frame, 'no app in a frame')
  return frame
}
/** Waits until a tile of the map has more than its background on it. */
const drawn = (app: Frame) =>
  app.waitForFunction(() =>
    [...document.querySelectorAll('canvas')].some((canvas) => {
      // A copy to read from: reading the tile itself over and over is what the browser warns of.
      const copy = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      if (!copy || !canvas.width) return false
      copy.canvas.width = canvas.width
      copy.canvas.height = canvas.height
      copy.drawImage(canvas, 0, 0)
      const pixels = copy.getImageData(0, 0, canvas.width, canvas.height).data
      const colours = new Set<string>()
      for (let i = 0; i < pixels.length && colours.size < 5; i += 400) {
        colours.add(pixels.slice(i, i + 3).join())
      }
      return colours.size >= 5
    }),
  )

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  /** Every address anything asked for. */
  const elsewhere = new Set<string>()
  const watch = (context: typeof ann.context) =>
    context.on('request', (r) => {
      const url = new URL(r.url())
      if (['data:', 'blob:'].includes(url.protocol) || url.origin === BASE) return
      elsewhere.add(url.origin)
    })
  watch(ann.context)
  let address = ''

  await step(page, 'Agent 照 app-ui 的地圖範例寫 APP，推上去就上線', async () => {
    await signUp(page, setup)
    const projectId = (await call<{ id: string }>(page, 'projects.create', { name: '咖啡店地圖' })).id
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const node = { projectId, basis, parentId: null, kind: 'app', title: '附近的店' }
    const nodeId = (await call<{ id: string }>(page, 'tree.create_node', node)).id
    const agent = await call<{ id: string }>(page, 'agents.create', { name: AGENT })
    const issue = { agentId: agent.id, name: null, expiresAt: null }
    const { token, mcpUrl } = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', issue)
    const mcp = await connect(mcpUrl, token)
    const app = async () => must(await tool<Overview>(mcp, 'get_app', { projectId, nodeId }))
    const example = must(await tool<{ content: string }>(mcp, 'read_skill', { skill: 'app-ui', file: 'map.tsx' }))
    const { repo, folder } = await app()
    const clone = join(work, 'clone')
    await git(work, 'clone', '-q', repo.replace('://', `://agent:${token}@`), clone)
    const manifest = { read: [], write: [], maps: { area: { bbox: [135.72, 34.95, 135.79, 35.02] } } }
    const files = {
      ...npm.repo(packages),
      [`${folder}/aina.json`]: ainaJson(manifest),
      [`${folder}/src/App.tsx`]: example.content,
    }
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(clone, path)), { recursive: true })
      writeFileSync(join(clone, path), content)
    }
    writeFileSync(hold, '')
    await git(clone, 'add', '-A')
    await git(clone, 'commit', '-qm', '地圖')
    const said = await git(clone, 'push', 'origin', 'main')
    assert(said.includes('建置成功'), said)
    address = (await app()).live?.url ?? ''
    assert(address, 'it is not live')
    await mcp.close()
  })

  await step(page, '小安打開時先看到準備中和進度，好了之後是地圖', async () => {
    await page.goto(address)
    const app = await appFrame(page)
    await app.getByRole('status').filter({ hasText: '地圖準備中 40%' }).waitFor()
    await shot(page, 'preparing')
    rmSync(hold)
    await drawn(app)
    await app.getByText('© OpenStreetMap').waitFor()
    await app.getByText('京都車站').waitFor()
    await shot(page, 'map')
  })

  await step(page, '滾輪是連續縮放，不是一次跳一級，圓點不會跟著變大', async () => {
    const app = await appFrame(page)
    await app.locator('.leaflet-container').hover()
    const seen = app.evaluate(
      () =>
        new Promise<{ scales: number; widths: number[] }>((resolve) => {
          const scales = new Set<string>()
          const widths = new Set<number>()
          // A map that jumps never gets there: stop looking, and let the count say so.
          const until = performance.now() + 5000
          const look = () => {
            for (const level of document.querySelectorAll<HTMLElement>('.leaflet-tile-container')) {
              scales.add(level.style.transform.replace(/.*scale/, ''))
            }
            const dot = document.querySelector('path.leaflet-interactive')
            if (dot) widths.add(Math.round(dot.getBoundingClientRect().width))
            if (scales.size < 20 && performance.now() < until) requestAnimationFrame(look)
            else resolve({ scales: scales.size, widths: [...widths] })
          }
          look()
        }),
    )
    for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -10)
    const { scales, widths } = await seen
    assert(scales >= 20, `the map stood at only ${scales} sizes`)
    assert(widths.length === 1, `the dot changed size: ${widths.join(', ')}`)
  })

  await step(page, '手機和深色也是同一張地圖，放得下', async () => {
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    watch(phone.context)
    await phone.page.goto(address)
    const app = await appFrame(phone.page)
    await drawn(app)
    await app.getByText('© OpenStreetMap').waitFor()
    // Leaflet's tiles reach past the box they are clipped by, so what counts is that the page does not scroll sideways.
    assert(await app.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page is too wide')
    await shot(phone.page, 'map-mobile-dark')
    await phone.context.close()
    assert(elsewhere.size === 0, `asked ${[...elsewhere].join(', ')}`)
  })

  await step(page, '管理員看得到快取用了多少，清空前會先問', async () => {
    for (const mobile of [false, true]) {
      const admin = await open(browser, { mobile, state: await ann.context.storageState() })
      await admin.page.goto(`${BASE}/admin/files`)
      const dialog = settingsDialog(admin.page)
      await dialog.waitFor()
      const clear = dialog.getByRole('button', { name: '清空', exact: true })
      await dialog.getByText(mobile ? /共 0 塊/ : /內建地圖用了 [\d.]+ KB，共 1 塊/).waitFor()
      await clear.scrollIntoViewIfNeeded()
      await checkNoOverflow(admin.page, '.settings-body')
      const bad = await checkIconsOpaque(admin.page)
      assert(bad.length === 0, bad.join('; '))
      await shot(admin.page, `settings-${mobile ? 390 : 1360}`)
      if (!mobile) {
        await clear.click()
        const confirm = admin.page.getByRole('alertdialog')
        await confirm.getByText('APP 要用地圖時會重新下載。').waitFor()
        await shot(admin.page, 'confirm')
        await confirm.getByRole('button', { name: '清空', exact: true }).click()
        await dialog.getByText(/共 0 塊/).waitFor()
      }
      await admin.context.close()
    }
  })

  await browser.close()
} finally {
  await stopServer(server)
  npm.stop()
  rmSync(work, { recursive: true, force: true })
}
finish()

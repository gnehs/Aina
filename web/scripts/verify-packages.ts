/**
 * npm packages in an app, against a real server, with a real `git push`. The app draws with packages of
 * different kinds under the policy apps run in; the person who puts it live sees which packages it brings and
 * how a later version differs. Then a package that needs Node, and an npm that is gone.
 *
 * Packages come from an npm of this script's own, which sends the ones this repo has installed. Nothing here
 * needs a network. With --online they come from npm itself, added by a real pnpm (PNPM=/path/to/pnpm) that
 * knows no address but aina’s own, as one in the terminal does.
 *
 *   VERIFY_PORT=4000 bun scripts/verify-packages.ts
 *   PNPM=pnpm bun scripts/verify-packages.ts --online      by hand: date-fns, leaflet, recharts, lodash
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { chromium, type Page } from 'playwright'
import { createMirror } from '../../server/src/apps/packages/mirror'
import { askingFor, npmAt } from '../../server/src/apps/packages/npm'
import { fakeNpm } from '../../server/src/testing/npm'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  must,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
  tool,
} from './harness'

const online = process.argv.includes('--online')
const PORT = Number(process.env.VERIFY_PORT ?? 3995)
const BASE = `http://localhost:${PORT}`
const work = mkdtempSync(join(tmpdir(), 'aina-verify-packages-'))
const clone = join(work, 'clone')

const { step, open, shot, finish, measured } = createScript({
  name: online ? 'packages-online' : 'packages',
  expected: /status of (401|404)|^An iframe which has both allow-scripts and allow-same-origin/,
  pictures: online ? {} : { publish: 'packages-publish', 'changes-mobile-dark': 'packages-changes-mobile-dark' },
})

const run = (cwd: string, command: string, ...args: string[]) =>
  new Promise<string>((resolve, reject) => {
    const env = {
      PATH: process.env.PATH ?? '',
      HOME: work,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Rakazo',
      GIT_AUTHOR_EMAIL: 'agent@example.test',
      GIT_COMMITTER_NAME: 'Rakazo',
      GIT_COMMITTER_EMAIL: 'agent@example.test',
    }
    const proc = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    proc.stdout.on('data', (b: Buffer) => (out += b.toString()))
    proc.stderr.on('data', (b: Buffer) => (out += b.toString()))
    proc.once('error', reject)
    proc.once('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${command} ${args[0]}: ${out}`))))
  })
const write = (files: Record<string, string>) => {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(clone, path)), { recursive: true })
    writeFileSync(join(clone, path), body)
  }
}
async function push(message: string): Promise<string> {
  await run(clone, 'git', 'add', '-A')
  await run(clone, 'git', 'commit', '-qm', message)
  return run(clone, 'git', 'push', 'origin', 'main')
}

const mirrorAt = `http://127.0.0.1:${PORT + 1}/npm/`
const mirror = createMirror({ npm: askingFor({ ask: npmAt(), now: Date.now }), base: mirrorAt })
/** What pnpm asks goes through the mirror; what the server asks goes on as it is. */
const between = online
  ? Bun.serve({
      port: PORT + 1,
      hostname: '127.0.0.1',
      idleTimeout: 60,
      fetch(req) {
        const path = new URL(req.url).pathname.slice(1)
        if (path.startsWith('npm/')) return mirror('p1', path.slice('npm/'.length), req.headers.get('accept'))
        return npmAt()(path, { signal: req.signal })
      },
    })
  : null
const npm = fakeNpm()
npm.addInstalled('dayjs', '1.11.23')
npm.addInstalled('lodash-es', '4.18.1')
npm.addInstalled('jszip', '3.10.2')
npm.addInstalled('react-number-format', '5.4.5')
/** Seven by five, so that the browser says whether it got the picture. */
const pin = `<svg xmlns="http://www.w3.org/2000/svg" width="7" height="5"><path d="M0 0h7v5H0z" fill="#c33"/></svg>`
for (const version of ['1.0.0', '1.1.0']) {
  npm.add(
    { name: 'tiny-map', version, main: 'map.js', style: 'map.css' },
    {
      'map.js': `var pin = require('./pin.svg'); exports.version = '${version}'; exports.map = function (el) {
        el.className = 'tiny-map'; var i = new Image(); i.src = pin; i.alt = ''; el.append(i) }`,
      'map.css': '.tiny-map{height:120px;border-radius:10px;background:url(./pin.svg) rgb(214, 234, 248)}',
      'pin.svg': pin,
    },
  )
}
const small = ['color-tools', 'date-ranges', 'tiny-emitter-like', 'text-measure', 'week-of-year']
for (const name of small) npm.add({ name, version: '2.0.0' }, { 'index.js': `module.exports = '${name}'` })
npm.add({ name: 'reads-disk', version: '1.0.0' }, { 'index.js': "module.exports = require('fs').readFileSync" })

const offlineApp = `import { AinaIcon, Page, Section } from '@aina/ui'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-tw'
import JSZip from 'jszip'
import { groupBy } from 'lodash-es'
import { MapPin } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { NumericFormat } from 'react-number-format'
import { map } from 'tiny-map'
import 'tiny-map/map.css'

const spots = [{ day: 1, name: '清水寺' }, { day: 1, name: '伏見稻荷' }, { day: 2, name: '嵐山' }]
function App() {
  const place = useRef<HTMLDivElement>(null)
  const [zipped, setZipped] = useState('')
  useEffect(() => {
    if (place.current && !place.current.firstChild) map(place.current)
    const zip = new JSZip()
    zip.file('a.txt', '京都')
    void zip.generateAsync({ type: 'uint8array' }).then((b) => JSZip.loadAsync(b)).then((z) => z.file('a.txt')?.async('string')).then((s) => setZipped(s ?? ''))
  }, [])
  return (
    <Page title="京都三天">
      <Section title={dayjs('2027-04-02').locale('zh-tw').format('M月D日 dddd')}>
        <p><AinaIcon name="map-point" /> <MapPin /> {Object.entries(groupBy(spots, 'day')).map(([d, s]) => \`第 \${d} 天 \${s.length} 個\`).join('，')}</p>
        <p>預算 <NumericFormat value={12500} thousandSeparator displayType="text" prefix="NT$" /></p>
        <p id="zip">{zipped}</p>
        <div ref={place} id="map" />
      </Section>
    </Page>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
`
const onlineApp = `import { Page, Section } from '@aina/ui'
import { format } from 'date-fns'
import { zhTW } from 'date-fns/locale'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import _ from 'lodash'
import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { Bar, BarChart, XAxis } from 'recharts'

const spots = [{ day: 1, cost: 400 }, { day: 1, cost: 900 }, { day: 2, cost: 650 }]
const days = _.map(_.groupBy(spots, 'day'), (s, day) => ({ day, cost: _.sumBy(s, 'cost') }))
function App() {
  const place = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!place.current) return
    const map = L.map(place.current).setView([34.99, 135.78], 13)
    L.circleMarker([34.99, 135.78]).addTo(map)
    return () => void map.remove()
  }, [])
  return (
    <Page title="京都三天">
      <Section title={format(new Date(2027, 3, 2), 'M月d日 EEEE', { locale: zhTW })}>
        <BarChart width={320} height={160} data={days}><XAxis dataKey="day" /><Bar dataKey="cost" isAnimationActive={false} fill="var(--aina-accent)" /></BarChart>
        <div ref={place} id="map" style={{ height: 200 }} />
      </Section>
    </Page>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
`

type Version = {
  buildId: string
  number: number
  previewUrl: string | null
  packages: { name: string; bytes: number }[]
}
type Overview = { repo: string; folder: string; versions: Version[]; live: { number: number; url: string } | null }

const server = startServer(join(work, 'data'), PORT, {
  AINA_NPM_REGISTRY: online ? mirrorAt.replace('/npm/', '') : npm.url,
})
const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
try {
  const setup = await setupLink(server)
  const desk = await open(browser)
  const { page } = desk
  let projectId = ''
  let node = ''
  let mcp: Client | null = null
  let app: Overview | null = null
  const refresh = async () => {
    assert(mcp, 'no MCP client')
    app = must(await tool<Overview>(mcp, 'get_app', { projectId, nodeId: node }))
    return app
  }
  const openDetails = async (p: Page) => {
    await p.goto(`${BASE}/p/${projectId}/n/${node}`)
    const button = p.getByRole('button', { name: '詳細資訊', exact: true })
    await button.waitFor()
    if (!(await p.locator('#node-details').isVisible())) await button.click()
    await p.locator('#node-details').waitFor()
  }
  /** The live version in a tab of its own, and the frame the app is in. */
  const openLive = async () => {
    const { live } = await refresh()
    assert(live, 'nothing is live')
    const tab = await desk.context.newPage()
    await tab.goto(live.url)
    const frame = await (await tab.waitForSelector('iframe.app-alone')).contentFrame()
    assert(frame, 'no app in a frame')
    return { tab, frame }
  }
  const row = (p: Page, n: number) => p.locator(`.app-version[data-version="${n}"]`)
  const dialog = (p: Page) => p.getByRole('alertdialog')

  await step(page, '小安新增一個 APP，AI 夥伴把 repo 拿到自己的電腦', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const made = { projectId, basis, parentId: null, kind: 'app', title: '京都三天' }
    node = (await call<{ id: string }>(page, 'tree.create_node', made)).id
    const agent = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo', canCreateProjects: false })
    await call(page, 'agents.set_grant', { agentId: agent.id, projectId, role: 'develop' })
    const asked = { agentId: agent.id, name: null, projects: [projectId], expiresAt: null }
    const issued = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', asked)
    mcp = await connect(issued.mcpUrl, issued.token)
    const { repo } = await refresh()
    await run(work, 'git', 'clone', '-q', repo.replace('://', `://agent:${issued.token}@`), clone)
  })

  await step(page, online ? '用真的 pnpm 從 npm 裝四個套件，推送後建置成功' : '加了套件再推送，建置成功', async () => {
    assert(app, 'no app')
    const main = `${app.folder}/src/main.tsx`
    if (online) {
      const pnpm = process.env.PNPM ?? 'pnpm'
      const said = await run(
        clone,
        pnpm,
        'add',
        '--store-dir',
        join(work, 'store'),
        `--registry=${mirrorAt}`,
        'date-fns',
        'leaflet',
        'recharts',
        'lodash',
      )
      assert(said.includes('leaflet'), said)
      write({ [main]: onlineApp })
    } else {
      const deps = { dayjs: '1.11.23', 'lodash-es': '4.18.1', jszip: '3.10.2', 'react-number-format': '5.4.5' }
      write({ ...npm.repo({ ...deps, 'tiny-map': '1.0.0' }), [main]: offlineApp })
    }
    const started = performance.now()
    const said = await push('用套件畫行程')
    measured.push(`git push，含下載套件和建置：${Math.round(performance.now() - started)} ms`)
    assert(said.includes('建置成功，是第 2 版'), said)
    const { versions } = await refresh()
    for (const p of versions[0]?.packages ?? []) measured.push(`${p.name}：${Math.round(p.bytes / 1024)} KB`)
  })

  await step(page, '上線前看得到用了哪些套件；上線後它們在 APP 的規則下都能用', async () => {
    await openDetails(page)
    await row(page, 2).getByRole('button', { name: '把第 2 版上線' }).click()
    await dialog(page).getByText('用到的 npm 套件').waitFor()
    await dialog(page)
      .getByText(online ? 'recharts' : 'tiny-map', { exact: false })
      .first()
      .waitFor()
    await shot(page, 'publish')
    await dialog(page).getByRole('button', { name: '上線', exact: true }).click()
    await row(page, 2).getByText('上線中').waitFor()

    const { tab, frame } = await openLive()
    await frame.getByRole('heading', { name: '4月2日 星期五' }).waitFor()
    if (online) {
      await frame.locator('.leaflet-control-zoom-in').waitFor()
      const pane = await frame
        .locator('.leaflet-pane')
        .first()
        .evaluate((el) => getComputedStyle(el).position)
      assert(pane === 'absolute', `leaflet.css did not apply: ${pane}`)
      assert((await frame.locator('.recharts-bar-rectangle').count()) === 2, 'recharts drew no bars')
    } else {
      await frame.getByText('第 1 天 2 個，第 2 天 1 個').waitFor()
      await frame.getByText('NT$12,500').waitFor()
      await frame.locator('#zip', { hasText: '京都' }).waitFor()
      const picture = await frame
        .locator('#map img')
        .evaluate((el: HTMLImageElement) => el.decode().then(() => el.naturalWidth))
      assert(picture === 7, `the package’s picture did not load: ${picture}`)
      const height = await frame.locator('#map').evaluate((el) => getComputedStyle(el).height)
      assert(height === '120px', `the package’s stylesheet did not apply: ${height}`)
      assert((await checkIconsOpaque(frame)).length === 0, 'an icon in the app is translucent')
    }
    await shot(tab, 'app')
    await tab.close()
  })

  if (!online) {
    await step(page, '下一版的上線確認列出新增、移除和換版本的套件，手機和深色也看得清楚', async () => {
      assert(app, 'no app')
      const deps = Object.fromEntries(small.map((name) => [name, '2.0.0']))
      write({
        ...npm.repo({ dayjs: '1.11.23', 'tiny-map': '1.1.0', ...deps }),
        [`${app.folder}/src/main.tsx`]: `import dayjs from 'dayjs'
import { version } from 'tiny-map'
${small.map((name, i) => `import p${i} from '${name}'`).join('\n')}
document.title = [dayjs().format(), version, ${small.map((_, i) => `p${i}`).join(', ')}].join()
`,
      })
      const said = await push('換套件')
      assert(said.includes('建置成功，是第 3 版'), said)
      const phone = await open(browser, { mobile: true, dark: true, state: await desk.context.storageState() })
      await openDetails(phone.page)
      await row(phone.page, 3).getByRole('button', { name: '把第 3 版上線' }).click()
      const asks = dialog(phone.page)
      await asks.getByText('和上線版不同的 npm 套件').waitFor()
      const folded = await asks.innerText()
      for (const part of ['jszip', '移除', '1.0.0 → 1.1.0', '換版本']) assert(folded.includes(part), `folded: ${part}`)
      await shot(phone.page, 'changes-mobile-dark')
      await asks.locator('summary').click()
      const said3 = await asks.innerText()
      for (const part of ['1.0.0 → 1.1.0', '換版本', '移除', 'jszip', '其他 1 個和上線版相同'])
        assert(said3.includes(part), part)
      await checkNoOverflow(phone.page, '.dialog')
      const icons = await checkIconsOpaque(phone.page)
      assert(icons.length === 0, icons.join())
      await shot(phone.page, 'changes-open-mobile-dark')
      await asks.getByRole('button', { name: '取消' }).click()
      await phone.context.close()
    })

    await step(page, '要用 Node 的套件，推送的輸出和 APP 節點都說得出是哪個套件和為什麼', async () => {
      assert(app, 'no app')
      write({
        ...npm.repo({ 'reads-disk': '1.0.0' }),
        [`${app.folder}/src/main.tsx`]: "import read from 'reads-disk'\nconsole.log(read)\n",
      })
      const said = await push('讀檔案')
      assert(said.includes('reads-disk@1.0.0 需要 Node 的 fs'), said)
      await page.getByText('需要 Node 的 fs').waitFor()
      await shot(page, 'failed')
    })

    await step(page, 'npm 不見之後，上線版照常打開，下載過的套件照常能建置', async () => {
      assert(app, 'no app')
      npm.state.down = true
      write({
        ...npm.repo({ dayjs: '1.11.23' }),
        [`${app.folder}/src/main.tsx`]:
          "import dayjs from 'dayjs'\ndocument.title = dayjs('2027-04-02').format('YYYY')\n",
      })
      const said = await push('只用下載過的')
      assert(said.includes('建置成功'), said)
      const { live } = await refresh()
      assert(live?.number === 2, 'the live version changed')
      const { tab, frame } = await openLive()
      await frame.getByText('NT$12,500').waitFor()
      await tab.close()
    })
  }
} finally {
  await browser.close()
  await stopServer(server)
  await npm.stop()
  await between?.stop(true)
  rmSync(work, { recursive: true, force: true })
}
finish()

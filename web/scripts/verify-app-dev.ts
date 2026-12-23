/**
 * An APP as it is being written: an agent runs `aina-dev` in the project's terminal (macOS's sandbox-exec) and
 * edits files, and 小安 watches at /app/<name>/dev/ in a real browser. What she typed stays while the screen
 * changes, a mistake is shown where it is made, and the page comes back by itself after a restart. It is kept
 * in like a build: a script in a frame of the app's own finds no WebRTC, no other site and nothing of Aina's.
 *
 * Screenshots go to web/out/app-dev/, the chosen ones to docs/decisions/assets/app-dev-*.png.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-app-dev.ts    when the default port is taken
 *   VERIFY_ENGINE=webkit bun scripts/verify-app-dev.ts    the same in Safari's engine
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { chromium, type FrameLocator, type Page, webkit } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  must,
  setupLink,
  startServer,
  stopServer,
  tool,
} from './harness'

if (process.platform !== 'darwin') {
  console.log('\napp-dev: skipped, this script runs commands with sandbox-exec, which only macOS has')
  process.exit(0)
}

const PORT = Number(process.env.VERIFY_PORT ?? 3990)
const onWebKit = process.env.VERIFY_ENGINE === 'webkit'
const { step, open, shot, measured, finish } = createScript({
  name: 'app-dev',
  // The mistake it makes on purpose, the restart, and what the app tries that is refused.
  expected:
    /Failed to load resource|WebSocket connection to|\[vite\]|Content Security Policy|violates the following|Connection-Allowlist|ERR_|Internal server error/i,
  pictures: {
    details: 'app-dev-details',
    phone: 'app-dev-details-mobile-dark',
    // In WebKit the style Playwright adds to take a picture is held to the page's policy, which complains.
    ...(onWebKit ? {} : { page: 'app-dev-page' }),
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-appdev-'))
let asked = 0
const outside = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: () => {
    asked++
    return new Response('OUT', { headers: { 'access-control-allow-origin': '*' } })
  },
})
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER: 'off', AINA_TERMINAL: 'macos' })

const main = `import { createRoot } from 'react-dom/client'
import { App } from './App'
import './main.css'

createRoot(document.getElementById('root')!).render(<App />)
`
const app = `import { me } from '@aina/sdk'
import { Button, Page } from '@aina/ui'
import { cups as unit } from 'units'
import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'

export function App() {
  const [name, setName] = useState('')
  const [cups, setCups] = useState(0)
  useEffect(() => {
    void me().then((m) => setName(m.name ?? ''))
  }, [])
  return (
    <Page title="今天喝水" description={name}>
      <p id="cups">{cups} {unit}</p>
      <Button onClick={() => setCups(cups + 1)}><Plus /> 喝一杯</Button>
    </Page>
  )
}
`
/** Tries what it must not, from the page and from a frame of its own with a script of the project in it. */
const hostile = `
const tries: Record<string, unknown> = {}
const out = 'http://127.0.0.1:${outside.port}/'
tries.rtc = Object.getOwnPropertyNames(window).filter((n) => /RTC/.test(n)).join()
for (const [name, url] of [['outside', out], ['aina', '/api/actions/projects.list'], ['app', '/app/_aina/page.css']] as const) {
  tries[name] = await fetch(url).then((r) => 'reached ' + r.status, () => 'refused')
}
// Inside a frame of the app's own WebKit answers that there are none, where Chromium refuses.
tries.cookie = (() => { try { return document.cookie || 'none' } catch { return 'none' } })()
tries.parent = (() => { try { return parent.document.title } catch { return 'refused' } })()
parent.postMessage({ tries }, '*')
if (parent === top) document.body.append(Object.assign(document.createElement('pre'), { id: 'tries', textContent: JSON.stringify(tries) }))
export {}
`
const framing = `
const frame = document.createElement('iframe')
const src = new URL('./hostile.ts', import.meta.url).href
frame.srcdoc = '<script type="module" crossorigin src="' + src + '"></' + 'script>'
addEventListener('message', (e) => {
  if (e.source !== frame.contentWindow) return
  document.body.append(Object.assign(document.createElement('pre'), { id: 'inside', textContent: JSON.stringify(e.data.tries) }))
})
document.body.append(frame)
import './hostile'
export {}
`

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  /** Safari's engine for the page of the app alone, with the same login. */
  const safari = onWebKit ? await webkit.launch() : null
  const ann = await open(browser)
  const { page } = ann
  let projectId = ''
  let node = ''
  let folder = ''
  let mcp: Client | null = null
  let tab: Page | null = null
  let frame: FrameLocator | null = null
  /** What the app's page says went wrong. Nothing may, until the mistake that is made on purpose. */
  const errors: string[] = []
  const use = async <T = { output: string; id: string }>(name: string, args: Record<string, unknown> = {}) => {
    assert(mcp, 'no MCP client')
    return must(await tool<T>(mcp, name, { projectId, ...args }))
  }
  const add = async (kind: string, title: string) => {
    const { basis } = await use<{ basis: number }>('get_project')
    return (await use('create_node', { basis, parentId: null, kind, title, reason: '要用' })).id
  }
  const write = (path: string, content: string) => use('write_file', { path: `app/${path}`, content, reason: '寫 APP' })
  const edit = (path: string, oldText: string, newText: string) =>
    use('edit_file', { path: `app/${folder}/${path}`, oldText, newText, reason: '改 APP' })
  const develop = async () => {
    const command = `cd ~/app/${folder} && aina-dev`
    const { id } = await use('run_command', { command, waitSeconds: 0, timeout: 3600, reason: '邊改邊看' })
    for (let i = 0; i < 100; i++) {
      const { output } = await use('check_command', { id, waitSeconds: 0 })
      if (output.includes('開發伺服器在執行')) return id
      await page.waitForTimeout(200)
    }
    throw new Error('aina-dev did not start')
  }
  const colour = () => frame?.locator('#cups').evaluate((e) => getComputedStyle(e).color)

  await step(page, '小安有一個專案，AI 夥伴在裡面放了 APP 和終端機', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '健康' })).id
    const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo', canCreateProjects: false })).id
    await call(page, 'agents.set_grant', { agentId, projectId, role: 'develop' })
    const issue = { agentId, name: null, projects: [projectId], expiresAt: null }
    const { token } = await call<{ token: string }>(page, 'agents.issue_token', issue)
    mcp = await connect(`http://localhost:${PORT}/mcp`, token)
    await add('terminal', '終端機')
    node = await add('app', '喝水')
    folder = (await use<{ folder: string }>('get_app', { nodeId: node })).folder
  })

  await step(page, '還沒啟動時，畫面寫著要執行什麼', async () => {
    await page.goto(`http://localhost:${PORT}/p/${projectId}/n/${node}`)
    await page.getByRole('button', { name: '詳細資訊' }).click()
    const link = page.getByRole('link', { name: /^打開開發中的畫面/ })
    await link.scrollIntoViewIfNeeded()
    await shot(page, 'details')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
    if (safari) {
      const context = await safari.newContext({ storageState: await ann.context.storageState() })
      tab = await context.newPage()
      await tab.goto((await link.getAttribute('href')) ?? '')
    } else [tab] = await Promise.all([page.waitForEvent('popup'), link.click()])
    tab.setDefaultTimeout(15000)
    tab.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    tab.on('pageerror', (e) => errors.push(String(e)))
    frame = tab.frameLocator('iframe')
    await frame.getByText(`cd ~/app/${folder} && aina-dev`).waitFor()
  })

  await step(tab ?? page, 'AI 夥伴寫程式並啟動，畫面自己出現，元件、圖示和共用的程式都在', async () => {
    assert(tab && frame, 'no page')
    await write('packages/units/package.json', JSON.stringify({ name: 'units', private: true }))
    await write('packages/units/src/index.ts', `export const cups = '杯'\n`)
    await write(`${folder}/src/main.tsx`, main)
    await write(`${folder}/src/App.tsx`, app)
    await write(`${folder}/src/main.css`, '#cups { color: rgb(1, 2, 3) }\n')
    await develop()
    await frame.getByRole('heading', { name: '今天喝水' }).waitFor()
    errors.length = 0
    const started = performance.now()
    await tab.reload()
    await frame.getByRole('heading', { name: '今天喝水' }).waitFor()
    measured.push(`打開：${Math.round(performance.now() - started)} ms`)
    await frame.getByText('小安').waitFor()
    assert((await colour()) === 'rgb(1, 2, 3)', `the style is not there: ${await colour()}`)
    await frame.getByRole('button', { name: '喝一杯' }).click()
    await frame.getByText('1 杯').waitFor()
    if (!onWebKit) await shot(tab, 'page')
  })

  await step(tab ?? page, '存檔後畫面馬上更新，喝了幾杯還在', async () => {
    assert(frame, 'no page')
    const started = performance.now()
    await edit('src/App.tsx', '今天喝水', '今天喝了多少水')
    await frame.getByRole('heading', { name: '今天喝了多少水' }).waitFor()
    measured.push(`存檔到畫面更新：${Math.round(performance.now() - started)} ms`)
    await frame.getByText('1 杯').waitFor()
    await edit('src/main.css', 'rgb(1, 2, 3)', 'rgb(4, 5, 6)')
    for (let i = 0; i < 50 && (await colour()) !== 'rgb(4, 5, 6)'; i++) await page.waitForTimeout(100)
    assert((await colour()) === 'rgb(4, 5, 6)', `the style did not change: ${await colour()}`)
    await frame.getByText('1 杯').waitFor()
    assert(errors.length === 0, `the page complains: ${errors.join(' | ')}`)
  })

  await step(tab ?? page, '寫錯時畫面說哪裡錯，改好就回來', async () => {
    assert(frame, 'no page')
    await edit('src/App.tsx', '</Page>', '</Pag>')
    await frame.locator('vite-error-overlay').getByText('App.tsx').first().waitFor()
    await edit('src/App.tsx', '</Pag>', '</Page>')
    await frame.locator('vite-error-overlay').waitFor({ state: 'detached' })
    await frame.getByRole('heading', { name: '今天喝了多少水' }).waitFor()
  })

  await step(tab ?? page, '還在載入時存檔，或一打開就出錯，改好後畫面都會跟上', async () => {
    assert(tab && frame, 'no page')
    const title = '今天喝了多少水'
    const save = (before: string, shown: string) =>
      write(`${folder}/src/App.tsx`, `${before}\n${app.replace('今天喝水', shown)}`)
    await save('await new Promise((done) => setTimeout(done, 3000))', '第一版')
    // Vite has seen the file by then, so the reload gets this version.
    await frame.getByRole('heading', { name: '第一版' }).waitFor()
    const asked = tab.waitForResponse((r) => r.url().includes('/src/App.tsx'))
    await tab.reload()
    await asked
    await save('', '第二版')
    await frame.getByRole('heading', { name: '第二版' }).waitFor()
    const seen = tab.waitForEvent('console', (m) => m.text().includes('Failed to reload'))
    await save("throw new Error('ERR_FIRST')", '第三版')
    await seen
    const failed = tab.waitForEvent('pageerror')
    await tab.reload()
    await failed
    await save('', title)
    await frame.getByRole('heading', { name: title }).waitFor()
  })

  await step(tab ?? page, 'APP 和它自己的 iframe 都連不到外站、Aina 和 WebRTC', async () => {
    assert(tab && frame, 'no page')
    await write(`${folder}/src/hostile.ts`, hostile)
    await write(`${folder}/src/framing.ts`, framing)
    await edit('src/main.tsx', "import './main.css'\n", "import './main.css'\nimport './framing'\n")
    await tab.reload()
    for (const id of ['tries', 'inside']) {
      const said = JSON.parse((await frame.locator(`#${id}`).textContent()) ?? '{}')
      const wanted = {
        rtc: '',
        outside: 'refused',
        aina: 'refused',
        app: 'refused',
        cookie: 'none',
        parent: 'refused',
      }
      assert(JSON.stringify(said) === JSON.stringify(wanted), `${id}: ${JSON.stringify(said)}`)
    }
    assert(asked === 0, `the other site was asked ${asked} times`)
    await edit('src/main.tsx', "import './framing'\n", '')
  })

  await step(tab ?? page, '停掉再啟動，畫面自己回來', async () => {
    assert(tab && frame, 'no page')
    await tab.reload()
    await frame.getByText('0 杯').waitFor()
    await frame.getByRole('button', { name: '喝一杯' }).click()
    await frame.getByText('1 杯').waitFor()
    await call(page, 'terminal.stop', { projectId, id: null })
    await develop()
    await frame.getByText('0 杯').waitFor({ timeout: 20000 })
    // And from the page that says there is none.
    await frame.getByRole('button', { name: '喝一杯' }).click()
    await call(page, 'terminal.stop', { projectId, id: null })
    await tab.reload()
    await frame.getByText('開發伺服器沒有在執行').waitFor()
    await develop()
    await frame.getByText('0 杯').waitFor()
  })

  await step(tab ?? page, '終端機停止後，重新整理就說沒有在執行', async () => {
    assert(tab && frame, 'no page')
    await call(page, 'terminal.stop', { projectId, id: null })
    await tab.reload()
    await frame.getByText('開發伺服器沒有在執行').waitFor()
  })

  await step(page, '手機上的詳細資訊放得下', async () => {
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    await phone.page.goto(`http://localhost:${PORT}/p/${projectId}/n/${node}`)
    const link = phone.page.getByRole('link', { name: /^打開開發中的畫面/ })
    if (!(await link.isVisible()))
      await phone.page
        .getByRole('button', { name: /詳細資訊/ })
        .first()
        .click()
    await link.scrollIntoViewIfNeeded()
    await checkNoOverflow(phone.page, 'body')
    await shot(phone.page, 'phone')
  })

  await step(tab ?? page, '封存專案時 Vite 也停，刪除後什麼都不剩', async () => {
    assert(tab && frame, 'no page')
    await develop()
    const { output: port } = await use('run_command', { command: 'echo $AINA_DEV_PORT', reason: '看埠' })
    const listens = () =>
      fetch(`http://127.0.0.1:${Number(port)}/`).then(
        () => true,
        () => false,
      )
    assert(await listens(), `nothing listens at ${port}`)
    await tab.reload()
    await frame.getByRole('heading', { name: '今天喝了多少水' }).waitFor()
    await call(page, 'projects.retire', { projectId })
    for (let i = 0; i < 50 && (await listens()); i++) await page.waitForTimeout(200)
    assert(!(await listens()), 'Vite still runs in an archived project')
    await tab.reload()
    await tab.getByText('這個專案已封存').waitFor()
    await call(page, 'projects.delete', { projectId, name: '健康' })
    await tab.reload()
    await tab.getByText('找不到').first().waitFor()
    const folderOf = join(work, 'data', 'workspaces', projectId)
    for (let i = 0; i < 50 && existsSync(folderOf); i++) await page.waitForTimeout(200)
    assert(!existsSync(folderOf), 'its working folder is still there')
  })
  await (mcp as Client | null)?.close()
  await browser.close()
  await safari?.close()
} finally {
  if (server.proc.exitCode === null) await stopServer(server)
  outside.stop(true)
  rmSync(work, { recursive: true, force: true })
}
finish()

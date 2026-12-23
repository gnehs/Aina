/**
 * What an agent is told about building an app, done for real, in a project's terminal (macOS's sandbox-exec)
 * with nothing but MCP tools: every call shown in build-app goes out as it is written, with the ids filled in
 * and the example written to ~/app. The agent looks at the result in its browser, 小安 watches it being
 * changed as debug-app says, puts it live, and uses it on a phone and on a desktop.
 *
 * Pictures go to web/out/skills/. Exits non-zero on any failed step or console error.
 *
 *   VERIFY_PORT=7500 bun scripts/verify-skills.ts
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { chromium, type FrameLocator, type Page } from 'playwright'
import {
  assert,
  call,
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

if (process.platform !== 'darwin') {
  console.log('\nskills: skipped, this script runs commands with sandbox-exec, which only macOS has')
  process.exit(0)
}

const PORT = Number(process.env.VERIFY_PORT ?? 3980)
const { open, shot, step, finish } = createScript({
  name: 'skills',
  expected: /^An iframe which has both allow-scripts and allow-same-origin/,
  pictures: {},
})
const work = mkdtempSync(join(tmpdir(), 'aina-verify-skills-'))
const server = startServer(join(work, 'data'), PORT, { AINA_TERMINAL: 'macos' })
const LONG = '一本名字很長很長、手機上一定會換行的書，還有副標題'

type Said = { id: string; tab: string; folder: string; devUrl: string; text: string; output: string }
type Fence = { about: string; code: string }
const fencesOf = (content: string): Fence[] =>
  [...content.matchAll(/^```json (\w+)\n([\s\S]*?)^```$/gm)].map((m) => ({ about: m[1] ?? '', code: m[2] ?? '' }))

/** Around an app that is opened by itself, Aina's page holds nothing but its frame. */
async function openApp(p: Page, url: string): Promise<FrameLocator> {
  await p.goto(url)
  return p.frameLocator('iframe')
}

/** Adds a book and marks it read, as the example lets a person do. */
async function tryBooks(p: Page, app: FrameLocator) {
  const dialog = app.getByRole('dialog', { name: '加一本書' })
  await app.getByRole('button', { name: '加一本' }).click()
  await dialog.getByLabel('書名').fill('寫錯了')
  await dialog.getByRole('button', { name: '取消' }).click()
  await dialog.waitFor({ state: 'detached' })
  await app.getByRole('button', { name: '加一本' }).click()
  // As app-ui says of every dialog.
  assert((await dialog.getByLabel('書名').inputValue()) === '', 'a dialog keeps what was typed')
  await dialog.getByLabel('書名').fill(LONG)
  await shot(p, 'dialog')
  await dialog.getByRole('button', { name: '加入書單' }).click()
  await dialog.waitFor({ state: 'detached' })
  await app.getByLabel(`${LONG}的狀態`).selectOption('讀完')
  await app.getByText(/^\d{4}-\d\d-\d\d 讀完$/).waitFor()
}

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const { page, context } = await open(browser)
  let projectId = ''
  let mcp: Client | null = null
  const nodes: Record<string, string> = {}
  let folder = ''
  const use = async (name: string, input: Record<string, unknown>) => {
    assert(mcp, 'no MCP client')
    return must(await tool<Said>(mcp, name, input))
  }
  const read = async (skill: string, file?: string) => {
    assert(mcp, 'no MCP client')
    return must(await tool<{ content: string }>(mcp, 'read_skill', { skill, ...(file ? { file } : {}) })).content
  }
  /** A call as the skill shows it. A node is the database for what changes tables, and the app for the rest. */
  const asShown = async ({ about, code }: Fence) => {
    const node = nodes[about === 'change_tables' ? 'database' : 'app'] ?? ''
    const input = JSON.parse(code.replaceAll('prj_…', projectId).replaceAll('nd_…', node).replaceAll('apps/…', folder))
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const out = await use(about, 'basis' in input ? { ...input, basis } : input)
    if (about === 'create_node') nodes[input.kind] = out.id
    if (about === 'get_app') folder = out.folder
    return out
  }

  await step(page, 'an agent reads build-app and follows it, up to asking for the app to go live', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '讀書' })).id
    const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Momo', canCreateProjects: false })).id
    await call(page, 'agents.set_grant', { agentId, projectId, role: 'develop' })
    await call(page, 'agents.set_browser', { agentId, projectId, allowed: true })
    const issue = { agentId, name: null, projects: [projectId], expiresAt: null }
    const { token, mcpUrl } = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', issue)
    mcp = await connect(mcpUrl, token)
    assert(mcp.getInstructions()?.includes('read_skill'), 'a new connection is not told of the skills')

    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const place = { projectId, basis, parentId: null, kind: 'browser', title: '瀏覽器', reason: '看畫面' }
    await use('create_node', place)
    const done: string[] = []
    for (const fence of fencesOf(await read('build-app'))) {
      const out = await asShown(fence)
      done.push(fence.about)
      if (fence.about === 'read_file') {
        assert(out.text.includes('read_skill'), 'AGENTS.md does not lead to the skills')
        for (const [from, to] of [
          ['example/aina.json', 'aina.json'],
          ['example/App.tsx', 'src/App.tsx'],
          ['example/main.tsx', 'src/main.tsx'],
        ] as const) {
          const content = (await read('build-app', from)).replaceAll('nd_…', nodes.database ?? '')
          await use('write_file', { projectId, path: `app/${folder}/${to}`, content, reason: '寫書單' })
        }
      }
      if (fence.about === 'run_command') assert(out.output.includes('建置成功，是第 2 版'), out.output)
      if (fence.about === 'browser_open') {
        const ask = { projectId, tab: out.tab }
        let seen = ''
        for (let i = 0; i < 20 && !seen.includes('還沒有書'); i++) {
          seen = JSON.stringify(await use('browser_read', ask))
          await page.waitForTimeout(250)
        }
        assert(seen.includes('還沒有書') && !seen.includes('加一本'), `the preview shows ${seen}`)
      }
    }
    assert(done.includes('browser_open') && done.at(-1) === 'request_app_publish', done.join())
  })

  await step(page, 'debug-app: she watches it change before it is pushed', async () => {
    const [develop] = fencesOf(await read('debug-app'))
    assert(develop, 'debug-app does not show how')
    const { id, output } = await asShown(develop)
    for (let i = 0, said = output; !said.includes('開發伺服器在執行'); i++) {
      assert(i < 60, `aina-dev did not start: ${said}`)
      said += (await use('check_command', { projectId, id, waitSeconds: 1 })).output
    }
    const { devUrl } = await use('get_app', { projectId, nodeId: nodes.app })
    const app = await openApp(page, devUrl)
    await app.getByRole('heading', { name: '我的書單' }).waitFor()
    const path = `app/${folder}/src/App.tsx`
    const title = { projectId, path, oldText: 'title="我的書單"', newText: 'title="小安的書單"', reason: '改標題' }
    await use('edit_file', title)
    await app.getByRole('heading', { name: '小安的書單' }).waitFor()
    await page.goto(`http://localhost:${PORT}/`)
    await use('check_command', { projectId, id, stop: true })
  })

  type Overview = { versions: { buildId: string }[]; live: { url: string } | null }
  const about = { projectId, nodeId: nodes.app }
  const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
  const newest = (await call<Overview>(page, 'apps.get', about)).versions[0]
  await call(page, 'apps.publish', { ...about, basis, buildId: newest?.buildId })
  const live = (await call<Overview>(page, 'apps.get', about)).live?.url ?? ''

  const phone = (await open(browser, { mobile: true, dark: true, state: await context.storageState() })).page
  await step(phone, 'live, the example works on a phone, in the dark', async () => {
    const app = await openApp(phone, live)
    await app.getByText('還沒有書').waitFor()
    await shot(phone, 'phone-empty')
    await tryBooks(phone, app)
    const [, frame] = phone.frames()
    assert(frame, 'no app')
    await checkNoOverflow(frame, 'main')
    await shot(phone, 'phone')
  })
  await step(page, 'and on a desktop, where the book can be taken away', async () => {
    const app = await openApp(page, live)
    const book = app.getByLabel(`${LONG}的狀態`)
    await book.waitFor()
    await shot(page, 'desktop')
    await app.getByRole('button', { name: `刪除${LONG}` }).click()
    await app.getByRole('button', { name: '刪除', exact: true }).click()
    await book.waitFor({ state: 'detached' })
  })
  await (mcp as Client | null)?.close()
  await browser.close()
} finally {
  if (server.proc.exitCode === null) await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()

/**
 * What an agent is told about building an app, done for real, in a project's terminal (macOS's sandbox-exec)
 * with nothing but MCP tools: every call shown in build-app goes out as it is written, with the ids filled in
 * and the example written to ~/app. Pushing puts it live, the agent looks at the result in its browser, 小安
 * watches it being changed as debug-app says, and uses what is live on a phone and on a desktop.
 *
 * All of it once for each language 小安 may have set: her agents read the skills in it, and what they build
 * from the example is in it too (docs/decisions/59).
 *
 * Pictures go to web/out/skills/<language>-*.png. Exits non-zero on any failed step or console error.
 *
 *   VERIFY_PORT=7500 bun scripts/verify-skills.ts [en ja]
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { chromium, type FrameLocator, type Page } from 'playwright'
import { toSimplified } from '../../languages/zh-cn'
import { isLanguage, type Language, languages } from '../../server/src/core/languages'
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
const server = startServer(join(work, 'data'), PORT, {
  AINA_TERMINAL: 'macos',
  // Her agent opens one for each language, and none has been idle for long.
  AINA_BROWSER_MAX: '4',
  AINA_BROWSER_MAX_PER_PERSON: '4',
})
const asked = process.argv.slice(2).filter(isLanguage)

/** What the example and the server say, and a title that takes more than a line on a phone. */
const zhTW = {
  long: '一本名字很長很長、手機上一定會換行的書，還有副標題',
  shelf: '我的書單',
  none: '還沒有書',
  addOne: '加一本',
  addBook: '加一本書',
  title: '書名',
  cancel: '取消',
  add: '加入書單',
  reading: '在讀',
  finished: '讀完',
  stateOf: (book: string) => `${book}的狀態`,
  chapterOf: (book: string) => `${book}讀到第幾章`,
  atSeven: '讀到第 7 章',
  finishedOn: /^\d{4}-\d\d-\d\d 讀完$/,
  remove: '刪除',
  removeOf: (book: string) => `刪除${book}`,
  secondIsLive: '第 2 版上線了',
}
type AppWords = typeof zhTW
const simplified = Object.fromEntries(
  Object.entries(zhTW).map(([key, v]) => [
    key,
    typeof v === 'string'
      ? toSimplified(v)
      : v instanceof RegExp
        ? new RegExp(toSimplified(v.source))
        : (book: string) => toSimplified(v('{}')).replace('{}', book),
  ]),
) as AppWords
const words: Readonly<Record<Language, AppWords>> = {
  'zh-TW': zhTW,
  'zh-CN': simplified,
  en: {
    long: 'A book whose title is so long that it takes several lines on a phone, with a subtitle',
    shelf: 'My reading list',
    none: 'No books yet',
    addOne: 'Add book',
    addBook: 'Add a book',
    title: 'Title',
    cancel: 'Cancel',
    add: 'Add to list',
    reading: 'Reading',
    finished: 'Finished',
    stateOf: (book) => `Status of ${book}`,
    chapterOf: (book) => `Current chapter of ${book}`,
    atSeven: 'Chapter 7',
    finishedOn: /^Finished \d{4}-\d\d-\d\d$/,
    remove: 'Delete',
    removeOf: (book) => `Delete ${book}`,
    secondIsLive: 'version 2 is live',
  },
  ja: {
    long: 'スマートフォンではかならず折り返されるほどタイトルが長くて、しかも副題まで付いている本',
    shelf: '読書リスト',
    none: '本はまだありません',
    addOne: '本を追加',
    addBook: '本を追加',
    title: 'タイトル',
    cancel: 'キャンセル',
    add: 'リストに追加',
    reading: '読書中',
    finished: '読了',
    stateOf: (book) => `${book}のステータス`,
    chapterOf: (book) => `${book}：読んだ章`,
    atSeven: '第7章まで',
    finishedOn: /^\d{4}-\d\d-\d\dに読了$/,
    remove: '削除',
    removeOf: (book) => `${book}を削除`,
    secondIsLive: 'バージョン2',
  },
}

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
async function tryBooks(p: Page, app: FrameLocator, l: Language) {
  const t = words[l]
  const dialog = app.getByRole('dialog', { name: t.addBook })
  await app.getByRole('button', { name: t.addOne }).click()
  await dialog.getByLabel(t.title).fill('寫錯了')
  await dialog.getByRole('button', { name: t.cancel }).click()
  await dialog.waitFor({ state: 'detached' })
  await app.getByRole('button', { name: t.addOne }).click()
  // As app-ui says of every dialog.
  assert((await dialog.getByLabel(t.title).inputValue()) === '', 'a dialog keeps what was typed')
  await dialog.getByLabel(t.title).fill(t.long)
  await shot(p, `${l}-dialog`)
  await dialog.getByRole('button', { name: t.add }).click()
  await dialog.waitFor({ state: 'detached' })
  const state = app.getByLabel(t.stateOf(t.long))
  await state.selectOption(t.reading)
  await app.getByLabel(t.chapterOf(t.long)).fill('7')
  await shot(p, `${l}-reading`)
  await app.getByText(t.atSeven).waitFor()
  await state.selectOption(t.finished)
  await app.getByText(t.finishedOn).waitFor()
}

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const { page, context } = await open(browser)
  await step(page, 'she makes her account', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
  })
  const follow = async (l: Language) => {
    const t = words[l]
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
      const input = JSON.parse(
        code.replaceAll('prj_…', projectId).replaceAll('nd_…', node).replaceAll('apps/…', folder),
      )
      const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
      const out = await use(about, 'basis' in input ? { ...input, basis } : input)
      if (about === 'create_node') nodes[input.kind] = out.id
      if (about === 'get_app') folder = out.folder
      return out
    }

    await step(page, `${l}: an agent reads build-app and follows it, and what it pushes is live`, async () => {
      // Out of the app of the language before, whose page may not call the server.
      await page.goto(`http://localhost:${PORT}/`)
      await call(page, 'account.update_profile', { displayName: '小安', timezone: 'Asia/Taipei', language: l })
      projectId = (await call<{ id: string }>(page, 'projects.create', { name: '讀書' })).id
      const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Momo' })).id
      const issue = { agentId, name: null, expiresAt: null }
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
          ] as const) {
            const content = (await read('build-app', from)).replaceAll('nd_…', nodes.database ?? '')
            await use('write_file', { projectId, path: `app/${folder}/${to}`, content, reason: '寫書單' })
          }
          if (l !== 'zh-TW') {
            // As build-app says there, or the components go on in Traditional Chinese.
            assert(
              (await read('build-app')).includes(`document.documentElement.lang = '${l}'`),
              'no word of the language',
            )
            const path = `app/${folder}/src/main.tsx`
            const { text } = await use('read_file', { projectId, path })
            const content = `document.documentElement.lang = '${l}'\n${text}`
            await use('write_file', { projectId, path, content, reason: 'language' })
          }
        }
        if (fence.about === 'run_command') assert(out.output.includes(t.secondIsLive), out.output)
        if (fence.about === 'browser_open') {
          const ask = { projectId, tab: out.tab }
          let seen = ''
          for (let i = 0; i < 20 && !seen.includes(t.none); i++) {
            seen = JSON.stringify(await use('browser_read', ask))
            await page.waitForTimeout(250)
          }
          assert(seen.includes(t.none) && !seen.includes(t.addOne), `the preview shows ${seen}`)
        }
      }
      assert(done.includes('browser_open') && done.at(-1) === 'publish_app', done.join())
    })

    await step(page, `${l}: she watches it change before it is pushed, as debug-app says`, async () => {
      const [develop] = fencesOf(await read('debug-app'))
      assert(develop, 'debug-app does not show how')
      const { id, output } = await asShown(develop)
      for (let i = 0, said = output; !said.includes(`/app/${folder.split('/').at(-1)}/dev/`); i++) {
        assert(i < 60, `aina-dev did not start: ${said}`)
        said += (await use('check_command', { projectId, id, waitSeconds: 1 })).output
      }
      const { devUrl } = await use('get_app', { projectId, nodeId: nodes.app })
      const app = await openApp(page, devUrl)
      await app.getByRole('heading', { name: t.shelf }).waitFor()
      const path = `app/${folder}/src/App.tsx`
      const title = { projectId, path, oldText: `title="${t.shelf}"`, newText: 'title="小安的書單"', reason: '改標題' }
      await use('edit_file', title)
      await app.getByRole('heading', { name: '小安的書單' }).waitFor()
      await page.goto(`http://localhost:${PORT}/`)
      await use('check_command', { projectId, id, stop: true })
    })

    type Overview = { live: { url: string } | null }
    const about = { projectId, nodeId: nodes.app }
    let live = ''

    const phone = (await open(browser, { mobile: true, dark: true, state: await context.storageState() })).page
    await step(phone, `${l}: live, the example works on a phone, in the dark`, async () => {
      live = (await call<Overview>(page, 'apps.get', about)).live?.url ?? ''
      const app = await openApp(phone, live)
      await app.getByText(t.none).waitFor()
      await shot(phone, `${l}-phone-empty`)
      await tryBooks(phone, app, l)
      const [, frame] = phone.frames()
      assert(frame, 'no app')
      await checkNoOverflow(frame, 'main')
      await shot(phone, `${l}-phone`)
    })
    await step(page, `${l}: and on a desktop, where the book can be taken away`, async () => {
      const app = await openApp(page, live)
      const book = app.getByLabel(t.stateOf(t.long))
      await book.waitFor()
      await shot(page, `${l}-desktop`)
      await app.getByRole('button', { name: t.removeOf(t.long) }).click()
      await app.getByRole('button', { name: t.remove, exact: true }).click()
      await book.waitFor({ state: 'detached' })
    })
    await phone.close()
    await (mcp as Client | null)?.close()
  }
  for (const l of asked.length ? asked : languages) await follow(l)
  await browser.close()
} finally {
  if (server.proc.exitCode === null) await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()

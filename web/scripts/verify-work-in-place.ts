/**
 * An agent with nothing but Aina's MCP tools makes an APP, start to end: an empty project, a real server,
 * real commands (macOS's sandbox-exec) and no site opened, so whatever it needs has to be there already.
 * It adds the two nodes, finds the repo at ~/app, writes code, has its types checked, pushes a mistake and
 * reads what is wrong in the push itself, mends it, pushes again and asks for it to go live. No tool of its
 * can do that last part: 小安 previews it and presses the button, on a desktop and on a dark phone.
 * In between it adds an npm package with pnpm, sees it in `aina-dev`, and has it built from its lockfile. The
 * packages come from an npm of this script's own, so nothing here needs a network. 小安 clears them in 儲存空間,
 * which is refused while a command runs, and the next command has them back.
 *
 * Screenshots go to web/out/work-in-place/, the chosen ones to docs/decisions/assets/work-in-place-*.png.
 * Exits non-zero on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-work-in-place.ts    when the default port is taken
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { chromium, type Page } from 'playwright'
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
  toPage,
} from './harness'
import { openSettings, settingsDialog } from './settings'

if (process.platform !== 'darwin') {
  console.log('\nwork-in-place: skipped, this script runs commands with sandbox-exec, which only macOS has')
  process.exit(0)
}

const PORT = Number(process.env.VERIFY_PORT ?? 3988)
const AGENT = 'Rakazo'

const { step, open, shot, measured, finish } = createScript({
  name: 'work-in-place',
  // The second is the answer to clearing what is in use.
  expected: /^An iframe which has both allow-scripts and allow-same-origin|status of 409/,
  pictures: {
    terminal: 'work-in-place-terminal',
    request: 'work-in-place-request',
    live: 'work-in-place-live-mobile-dark',
    clear: 'terminal-space-clear',
    'clear-mobile-dark': 'terminal-space-clear-mobile-dark',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-inplace-'))
const npm = fakeNpm()
// What every repo starts with, but for what the platform brings (below).
npm.addInstalled('typescript', '7.1.2')
npm.addInstalled('@types/react', '19.3.4')
npm.addInstalled('@types/react-dom', '19.3.0')
const cheers = (version: string) =>
  npm.add(
    { name: 'cheers', version, types: 'index.d.ts', peerDependencies: { react: '*' } },
    {
      'index.js': `var r = require('react'); exports.Cheer = function () {
        return r.createElement('p', null, r.useState('乾杯 ${version}')[0]) }`,
      'index.d.ts': "import type { ReactNode } from 'react'\nexport declare function Cheer(): ReactNode\n",
    },
  )
cheers('1.0.0')
const server = startServer(join(work, 'data'), PORT, {
  AINA_BROWSER: 'off',
  AINA_TERMINAL: 'macos',
  AINA_NPM_REGISTRY: npm.url,
})

type Ran = { output: string; exitCode?: number | null; repo?: string }
type Overview = {
  folder: string
  howTo: string
  latest: { ok: boolean; number: number; issues: { text: string }[] } | null
  live: { number: number } | null
}

const counter = `import { type Me, me } from '@aina/sdk'
import '@aina/sdk/style.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function App() {
  const [person, setPerson] = useState<Me | null>(null)
  const [cups, setCups] = useState(0)
  useEffect(() => {
    void me().then(setPerson)
  }, [])
  return (
    <main>
      <h1>今天喝了幾杯水</h1>
      <p className="muted">{person?.name}</p>
      <p>{cups} 杯</p>
      <button type="button" onClick={() => setCups(cups + 1)}>喝一杯</button>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
`

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  let projectId = ''
  let node = ''
  let terminal = ''
  let main = ''
  let mcp: Client | null = null
  const use = async <T = Ran>(name: string, args: Record<string, unknown> = {}) => {
    assert(mcp, 'no MCP client')
    return must(await tool<T>(mcp, name, { projectId, ...args }))
  }
  const run = (command: string) => use('run_command', { command, reason: '寫喝水的 APP' })
  const add = async (kind: string, title: string) => {
    const { basis } = await use<{ basis: number }>('get_project')
    return (await use<{ id: string }>('create_node', { basis, parentId: null, kind, title, reason: '要用' })).id
  }
  const app = () => use<Overview>('get_app', { nodeId: node })
  const popup = async (p: Page, click: () => Promise<void>) => {
    const [tab] = await Promise.all([p.waitForEvent('popup'), click()])
    tab.setDefaultTimeout(10000)
    // Aina's page around the app holds nothing but the frame.
    return { tab, app: tab.frameLocator('iframe.app-alone') }
  }
  const details = async (p: Page) => {
    const column = p.locator('#node-details')
    await p.getByRole('button', { name: '詳細資訊', exact: true }).waitFor()
    if (!(await column.isVisible())) await p.getByRole('button', { name: '詳細資訊', exact: true }).click()
    await column.waitFor()
    return column
  }

  await step(page, '小安建立空的專案，讓 AI 夥伴加入，之後都是它自己來', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '健康' })).id
    // Here its owner publishes each version: what goes live by itself is verify-next-steps.ts's.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    const agentId = (await call<{ id: string }>(page, 'agents.create', { name: AGENT })).id
    const issue = { agentId, name: null, expiresAt: null }
    const { token } = await call<{ token: string }>(page, 'agents.issue_token', issue)
    mcp = await connect(`http://localhost:${PORT}/mcp`, token)
  })

  await step(page, '建立 APP 和終端機，get_app 叫它直接在 ~/app 做，repo 已經在那裡', async () => {
    terminal = await add('terminal', '終端機')
    node = await add('app', '喝水')
    const { howTo, folder } = await app()
    assert(howTo.includes('~/app') && howTo.includes('edit_file'), howTo)
    main = `app/${folder}/src/main.tsx`
    const started = performance.now()
    const guide = await use<{ text: string }>('read_file', { path: 'app/AGENTS.md', limit: 5 })
    measured.push(`第一次用到，含放好 repo：${Math.round(performance.now() - started)} ms`)
    assert(guide.text.includes('這個 repo 是什麼'), JSON.stringify(guide))
    const again = performance.now()
    const { output } = await run('cd app && git status -sb && git log --format=%an')
    measured.push(`之後的指令：${Math.round(performance.now() - again)} ms`)
    assert(output.startsWith('## main...origin/main'), output)
  })

  await step(page, '寫程式，型別錯誤離線就查得到，改好', async () => {
    await use('write_file', { path: main, content: counter.replace('cups + 1', "cups + '1'"), reason: '寫 APP' })
    const wrong = await run('cd app && bun run typecheck')
    assert(wrong.exitCode !== 0 && /main\.tsx\(\d+,\d+\): error TS/.test(wrong.output), wrong.output)
    await use('edit_file', { path: main, oldText: "cups + '1'", newText: 'cups + 1', reason: '改型別' })
    const right = await run('cd app && bun run typecheck')
    assert(right.exitCode === 0, right.output)
  })

  await step(page, '推送寫錯的程式，push 的輸出就寫哪個檔案第幾行錯；修好再推就成功', async () => {
    await use('edit_file', { path: main, oldText: '</main>', newText: '</mian>', reason: '故意寫錯' })
    const failed = await run('cd app && git add -A && git commit -qm 記錄喝水 && git push')
    assert(failed.exitCode === 0 && failed.output.includes('main.tsx:18'), failed.output)
    assert((await app()).latest?.ok === false, 'the build should have failed')
    await use('edit_file', { path: main, oldText: '</mian>', newText: '</main>', reason: '修好' })
    const started = performance.now()
    const built = await run('cd app && git commit -qam 修好標籤 && git push')
    measured.push(`commit 和 push，含建置：${Math.round(performance.now() - started)} ms`)
    assert(built.output.includes('建置成功'), built.output)
    const { latest, live } = await app()
    assert(latest?.ok && live === null, JSON.stringify({ latest, live }))
    await page.goto(`http://localhost:${PORT}/p/${projectId}/n/${terminal}`)
    await page.locator('.xterm-rows', { hasText: '建置成功' }).waitFor()
    await shot(page, 'terminal')
  })

  await step(page, 'pnpm add 一個套件，開發中的畫面、型別檢查和建置都是 lockfile 裡的那一版', async () => {
    const { devUrl } = await use<{ devUrl: string }>('get_app', { nodeId: node })
    const dir = main.replace('/src/main.tsx', '')
    const dev = { command: `cd ~/${dir} && aina-dev`, waitSeconds: 0, timeout: 3600, reason: '邊改邊看' }
    const { id } = await use<{ id: string }>('run_command', dev)
    const tab = await ann.context.newPage()
    tab.setDefaultTimeout(20_000)
    await tab.goto(devUrl)
    const frame = tab.frameLocator('iframe')
    await frame.getByRole('heading', { name: '今天喝了幾杯水' }).waitFor()
    // pnpm installs it because `cheers` asks for it. It never runs: the platform's own does.
    npm.add(
      { name: 'react', version: '19.3.1' },
      {
        'index.js': "throw new Error('the installed react')",
        'data.bin': new Uint8Array(3 * 1024 * 1024),
      },
    )
    const started = performance.now()
    const added = await run('cd app && pnpm add cheers')
    measured.push(`pnpm add：${Math.round(performance.now() - started)} ms`)
    assert(added.exitCode === 0, added.output)
    cheers('1.1.0')
    await use('edit_file', {
      path: main,
      oldText: 'import { createRoot',
      newText: "import { Cheer } from 'cheers'\nimport { createRoot",
      reason: '用套件',
    })
    await use('edit_file', { path: main, oldText: '</main>', newText: '  <Cheer />\n    </main>', reason: '用套件' })
    await frame.getByText('乾杯 1.0.0').waitFor()
    await shot(tab, 'package-dev')
    await use('check_command', { id, stop: true })
    await tab.close()
    const checked = await run('cd app && bun run typecheck')
    assert(checked.exitCode === 0, checked.output)
    const pushed = await run('cd app && git add -A && git status --short && git commit -qm 乾杯 && git push')
    assert(!pushed.output.includes('node_modules'), pushed.output)
    assert(pushed.output.includes('建置成功'), pushed.output)
    // Wrong names, and what npm is for besides downloads.
    const wrong = await run('cd app && pnpm add cheerz')
    assert(wrong.exitCode !== 0 && wrong.output.includes('npm 上沒有「cheerz」'), wrong.output)
    const publish = await run(
      'mkdir -p app/packages/mine && cd app/packages/mine && echo \'{"name":"mine","version":"1.0.0"}\' > package.json && pnpm publish --no-git-checks; cd ~/app && git clean -qfd',
    )
    assert(publish.output.includes('不能發佈'), publish.output)
    assert(
      npm.asked.every((a) => a.method === 'GET'),
      'npm was sent something',
    )
  })

  await step(page, '儲存空間：小安清掉終端機的套件，有指令在跑時不清，下一個指令自己裝回來', async () => {
    const shown = async (p: Page) => {
      await openSettings(p, '儲存空間')
      const summary = settingsDialog(p).locator('.usage-list summary').first()
      await summary.click()
      const button = settingsDialog(p).getByRole('button', { name: /^清理「/ })
      await button.waitFor()
      const ends = await settingsDialog(p)
        .locator('.usage-list dd')
        .evaluateAll((all) =>
          all.map((e) => {
            const words = document.createRange()
            words.selectNodeContents(e)
            return Math.round(words.getBoundingClientRect().right)
          }),
        )
      assert(Math.max(...ends) - Math.min(...ends) <= 1, `the sizes end at ${ends.join()}`)
      return { summary, button, size: () => summary.locator('.usage-size').textContent() }
    }
    // The words are said once more, unseen, to a screen reader.
    const told = (p: Page, words: string | RegExp) => p.locator('.aina-toast').filter({ hasText: words }).waitFor()
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    await phone.page.goto(`http://localhost:${PORT}/settings/storage`)
    const there = await shown(phone.page)
    await there.button.scrollIntoViewIfNeeded()
    await checkNoOverflow(phone.page, '.settings-body')
    await shot(phone.page, 'clear-mobile-dark')

    const { id } = await use<{ id: string }>('run_command', { command: 'sleep 600', waitSeconds: 0, reason: '還在忙' })
    const { summary, button, size } = await shown(page)
    await shot(page, 'clear')
    const before = await size()
    await button.click()
    await told(page, '終端機裡還有東西在執行，所以沒有清理')
    await use('check_command', { id, stop: true })
    await button.click()
    await told(page, /已清理 .* MB/)
    await button.waitFor({ state: 'detached' })
    assert((await size()) !== before, `still ${before}`)
    assert(await summary.evaluate((e) => e === document.activeElement), 'the focus is lost with the button')
    // The phone still shows what there was before.
    await there.button.click()
    await told(phone.page, '現在沒有東西可以清理')
    await phone.context.close()
    const back = await run('cd app && bun run typecheck')
    assert(back.exitCode === 0 && back.output.includes('正在裝回來'), back.output)
    const again = await run('cd app && bun run typecheck')
    assert(again.exitCode === 0 && !again.output.includes('裝回來'), again.output)
  })

  await step(page, '請人上線。由擁有者上線的專案裡沒有版本自己上線，指令也連不到 Aina 其他地方', async () => {
    assert(mcp, 'no MCP client')
    const { tools } = await mcp.listTools()
    assert(!tools.some((t) => /publish/.test(t.name) && t.name !== 'publish_app'), 'it can publish')
    for (const url of [
      `http://localhost:${PORT}/healthz`,
      'http://aina.internal/healthz',
      'http://aina.internal/mcp',
    ]) {
      const { output } = await run(`curl -s -m 5 -o /dev/null -w '%{http_code}' ${url} || true`)
      assert(!output.startsWith('2'), `${url} answered ${output}`)
    }
    await use('publish_app', { nodeId: node, note: '記錄今天喝了幾杯水。', reason: '做好了' })
    await page.goto(`http://localhost:${PORT}/p/${projectId}/n/${node}`)
    const column = await details(page)
    const asks = page.getByRole('region', { name: new RegExp(`${AGENT} 請你把第 \\d 版上線`) })
    await asks.waitFor()
    await shot(page, 'request')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
    await toPage(column, 'versions')
    const { tab, app } = await popup(page, () =>
      column
        .getByRole('link', { name: /^預覽第/ })
        .first()
        .click(),
    )
    await app.getByRole('button', { name: '喝一杯' }).click()
    await app.getByText('1 杯').waitFor()
    await app.getByText('乾杯 1.0.0').waitFor()
    await tab.close()
  })

  await step(page, '小安在手機上按上線，打開來用', async () => {
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    const p = phone.page
    await p.goto(`http://localhost:${PORT}/p/${projectId}/n/${node}`)
    const asks = p.getByRole('region', { name: /請你把第 \d 版上線/ })
    await asks.getByRole('button', { name: /^把第 \d 版上線/ }).click()
    await p.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
    const column = await details(p)
    await column.getByRole('heading', { name: /^第 \d 版/ }).waitFor()
    await checkNoOverflow(p, 'body')
    await shot(p, 'live')
    const opened = await popup(p, () =>
      column
        .getByRole('link', { name: /^在新分頁開啟/ })
        .first()
        .click(),
    )
    await opened.app.getByRole('heading', { name: '今天喝了幾杯水' }).waitFor()
    await opened.app.getByText('乾杯 1.0.0').waitFor()
    assert((await app()).live !== null, 'not live')
    const { changes } = await call<{ changes: { action: string; actor: { kind: string } }[] }>(
      page,
      'history.read_changes',
      { projectId },
    )
    const by = (action: string) => changes.filter((c) => c.action === action).map((c) => c.actor.kind)
    assert(by('apps.publish').join() === 'human', by('apps.publish').join())
    assert(
      by('apps.push').every((k) => k === 'agent'),
      by('apps.push').join(),
    )
  })
  await (mcp as Client | null)?.close()
  await browser.close()
} finally {
  if (server.proc.exitCode === null) await stopServer(server)
  await npm.stop()
  rmSync(work, { recursive: true, force: true })
}
finish()

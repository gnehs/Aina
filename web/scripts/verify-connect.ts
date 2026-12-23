/**
 * Connecting an agent with a prompt (docs/decisions/18), in headless Chromium against a real server. The
 * agent is a shell in a home folder of its own that does what a careful agent would: it reads /connect.md
 * with curl and runs the commands printed there, unchanged but for the name and the system. The person
 * opens the link it prints, logs in, and decides. With the token the commands left in the agent's settings,
 * a real MCP client then works in the project. Also: refused, expired, a wrong code, a link opened again,
 * an agent connected a second time, a private project, a phone in the dark, hostile names. And a tool
 * that is given only the MCP address (docs/decisions/43): it listens for the browser on this machine,
 * registers, sends the person to approve, and buys its token with the code they bring back. What the
 * agent saw is written to web/out/connect/agent.log; screenshots go beside it, the chosen ones to
 * docs/decisions/assets/connect-*.png. Exits non-zero on any failed step or console error.
 *
 *   bun run --cwd web verify     build, then check
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Browser, chromium, type Page } from 'playwright'
import { pressConnect, removeSamples } from './harness'
import { closeSettings, openSettings, settingsDialog } from './settings'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'connect')
const LOG = join(OUT, 'agent.log')
const ASSETS = join(REPO, 'docs/decisions/assets')
const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 40
const BASE = `http://localhost:${PORT}`
// Test values for a throwaway data folder.
const ANN = { username: 'ann', displayName: '小安', password: 'verify-only-password-1' }
const TRAVEL = '家庭旅行'
const MONEY = '家計簿'

/** Statuses the app gets on purpose: no login yet, a code that leads nowhere. */
const EXPECTED_HTTP = /Failed to load resource: the server responded with a status of (401|404)/

const PUBLISH: Record<string, string> = {
  settings: 'connect-settings',
  confirm: 'connect-confirm',
  connected: 'connect-connected',
  'settings-connected': 'connect-agent-listed',
  existing: 'connect-existing',
  'confirm-mobile-dark': 'connect-confirm-mobile-dark',
  'confirm-listed': 'connect-confirm-listed',
  'agent-list-started': 'connect-agent-projects',
  'existing-listed': 'connect-existing-listed',
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

const work = mkdtempSync(join(tmpdir(), 'aina-verify-connect-'))
const clockFile = join(work, 'clock')
let serverLog = ''

function startServer(): { proc: ChildProcess; setupLink: Promise<string> } {
  const proc = spawn('bun', ['--preload', join(WEB, 'scripts/clock.ts'), 'server/src/main.ts'], {
    cwd: REPO,
    env: {
      ...process.env,
      AINA_DATA: join(work, 'data'),
      PORT: String(PORT),
      AINA_ORIGIN: BASE,
      VERIFY_CLOCK: clockFile,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const setupLink = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no setup link in the startup log:\n${serverLog}`)), 15000)
    const onData = (chunk: Buffer) => {
      serverLog += chunk.toString()
      const m = serverLog.match(/https?:\/\/\S+\/auth\/setup\/\S+/)
      if (m) {
        clearTimeout(timer)
        resolve(m[0])
      }
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
  })
  return { proc, setupLink }
}

const consoleErrors: string[] = []
/** Every Referer a browser sent. */
const referers: string[] = []

async function open(browser: Browser, opts: { scheme?: 'light' | 'dark'; mobile?: boolean } = {}): Promise<Page> {
  const mobile = opts.mobile ?? false
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 860 },
    colorScheme: opts.scheme ?? 'light',
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: 1,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
  })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  const page = await context.newPage()
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return
    if (!EXPECTED_HTTP.test(m.text())) consoleErrors.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  page.on('request', (r) => referers.push(r.headers().referer ?? ''))
  return page
}

async function shot(page: Page, name: string, fullPage = false) {
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage })
}

async function checkLooks(page: Page): Promise<void> {
  // A dialog on its way in is translucent as a whole.
  await page.evaluate(async () => {
    const ending = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
    await Promise.allSettled(ending.map((a) => a.finished))
  })
  const problems = await page.evaluate(() => {
    const out: string[] = []
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push('scrolls sideways')
    for (const el of document.querySelectorAll('.entry-paper *')) {
      const r = el.getBoundingClientRect()
      if (r.width && r.right > window.innerWidth + 1) out.push(`${el.tagName}.${el.className} overflows`)
    }
    for (const svg of document.querySelectorAll('svg')) {
      for (let el: Element | null = svg; el; el = el.parentElement) {
        if (Number(getComputedStyle(el).opacity) < 1) out.push(`translucent icon in ${el.className}`)
      }
    }
    return out.slice(0, 5)
  })
  assert(problems.length === 0, problems.join('; '))
}

async function call<T>(page: Page, name: string, input: unknown): Promise<T> {
  const r = await page.evaluate(
    async ([n, i]) => {
      const res = await fetch(`/api/actions/${n}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(i),
      })
      return (await res.json()) as { ok: boolean; value: unknown; error: unknown }
    },
    [name, input] as const,
  )
  assert(r.ok, `${name}: ${JSON.stringify(r.error)}`)
  return r.value as T
}

const codeAt = (page: Page): string => new URL(page.url()).pathname.split('/connect/')[1] ?? ''

/** An agent with a shell. `prompt` is all it was given. */
function agentWith(prompt: string, home: string, shell: 'sh' | 'zsh') {
  const path = join(work, home)
  mkdirSync(join(path, 'bin'), { recursive: true })
  // The claude command, as far as its documentation says what it takes: it keeps its arguments.
  writeFileSync(join(path, 'bin/claude'), '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/claude-args"\necho "added $*"\n')
  chmodSync(join(path, 'bin/claude'), 0o755)
  const env = { PATH: `${join(path, 'bin')}:${process.env.PATH}`, HOME: path }

  const run = (script: string): Promise<string> =>
    new Promise((resolve, reject) => {
      const proc = spawn(shell, ['-c', script], { env, cwd: path })
      let out = ''
      proc.stdout.on('data', (d: Buffer) => (out += d))
      proc.stderr.on('data', (d: Buffer) => (out += d))
      proc.on('error', reject)
      proc.on('close', () => {
        appendFileSync(LOG, `## ${home} (${shell})\n${script}\n--- printed\n${out}\n\n`)
        resolve(out)
      })
    })

  const guideUrl = prompt.match(/\S+\/connect\.md/)?.[0] ?? ''
  let guide = ''
  /** One block of the guide by its info string, as printed. */
  const block = (name: string): string => {
    const found = guide.match(new RegExp(`\`\`\`sh ${name}\\n([\\s\\S]*?)\`\`\``))?.[1]
    assert(found, `/connect.md has a block "${name}"`)
    return found
  }
  return {
    path,
    run,
    step: (name: string) => run(block(name)),
    async request(name: string, system: string): Promise<{ link: string; code: string; secret: string }> {
      guide = await run(`curl -sS ${guideUrl}`)
      assert(guide.startsWith('# 連接 Aina'), `read the guide: ${guide.slice(0, 80)}`)
      const printed = await run(block('request').replace('你的名字', name).replace('你的系統', system))
      const link = printed.match(/"verification_uri_complete":"([^"]+)"/)?.[1]
      const code = printed.match(/"user_code":"([^"]+)"/)?.[1]
      assert(link && code, `a link and a code: ${printed}`)
      const secret = readFileSync(join(path, '.aina-connect/device_code'), 'utf8')
      assert(!printed.includes(secret), 'the secret is not printed')
      return { link, code, secret }
    },
  }
}

/** Issues a token for one project only, as earlier versions of Aina did. Nothing offers that any more. */
function limitedToken(agentId: string, projectId: string) {
  const issue = `
    import { issueAgentToken } from './src/auth/tokens.ts'
    import { createAinaDb } from './src/store/aina-db.ts'
    import { openDb } from './src/store/sqlite.ts'
    const [db, agent, project] = process.argv.slice(-3)
    issueAgentToken(createAinaDb(openDb(db)), agent, { projects: [project] })
  `
  const made = spawnSync('bun', ['-e', issue, join(work, 'data/aina.db'), agentId, projectId], {
    cwd: join(REPO, 'server'),
    encoding: 'utf8',
  })
  assert(made.status === 0, `an old token: ${made.stderr}`)
}

const codexToken = (home: string): string => {
  const config = Bun.TOML.parse(readFileSync(join(home, '.codex/config.toml'), 'utf8')) as {
    mcp_servers: { aina: { url: string; http_headers: { Authorization: string } } }
  }
  const { url, http_headers: headers } = config.mcp_servers.aina
  assert(url === `${BASE}/mcp`, `Codex reaches ${url}`)
  return headers.Authorization.replace('Bearer ', '')
}

const steps: { step: string; ok: boolean; detail?: string }[] = []
let broken = false
async function step(name: string, fn: () => Promise<void>) {
  if (broken) {
    steps.push({ step: name, ok: false, detail: 'skipped after an earlier failure' })
    return
  }
  try {
    await fn()
    steps.push({ step: name, ok: true })
  } catch (e) {
    broken = true
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 400) })
  }
}

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const server = startServer()
let failed = false
try {
  const setup = await server.setupLink
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const heading = (page: Page) => page.getByRole('heading', { level: 1 })
  const agentCard = (page: Page) => page.locator('.agent-section')
  let prompt = ''
  let travel = ''
  let money = ''
  const codes: string[] = []

  await step('小安建立帳號、密碼和兩個專案，其中一個是私人的', async () => {
    await ann.goto(setup)
    await ann.locator('input[name="username"]').fill(ANN.username)
    await ann.locator('input[name="displayName"]').fill(ANN.displayName)
    await ann.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(ann)
    await ann.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await call(ann, 'account.set_password', { newPassword: ANN.password })
    travel = (await call<{ id: string }>(ann, 'projects.create', { name: TRAVEL })).id
    money = (await call<{ id: string }>(ann, 'projects.create', { name: MONEY })).id
    await call(ann, 'members.set_agent_access', { projectId: money, access: 'private' })
    await ann.reload()
  })

  await step('設定裡複製一段 prompt，手動建立收起來', async () => {
    await openSettings(ann, 'AI 夥伴')
    const dialog = settingsDialog(ann)
    await dialog.getByRole('button', { name: '複製', exact: true }).click()
    await dialog.getByRole('status').filter({ hasText: '已複製' }).waitFor()
    prompt = await ann.evaluate(() => navigator.clipboard.readText())
    assert(prompt.includes(`${BASE}/connect.md`), `the prompt names this address: ${prompt}`)
    assert(!(await dialog.getByLabel('名稱', { exact: true }).isVisible()), 'making one by hand is folded away')
    await checkLooks(ann)
    await shot(ann, 'settings')
  })

  const first = agentWith(prompt, 'laptop', 'sh')
  let firstLink = ''
  const guest = await open(browser)
  await step('AI 夥伴只讀 connect.md 就送出申請；沒登入的人先登入，再回到同一個申請', async () => {
    const asked = await first.request('絲揪', 'Rakazo')
    firstLink = asked.link
    codes.push(asked.code)
    await guest.goto(asked.link)
    await guest.getByText('登入後就能確認要不要連接 AI 夥伴').waitFor()
    assert(guest.url() === asked.link, `the request has its own address: ${guest.url()}`)
    await guest.getByLabel('帳號名稱').fill(ANN.username)
    await guest.getByLabel('密碼').fill(ANN.password)
    await guest.getByRole('button', { name: '登入', exact: true }).click()
    await heading(guest).filter({ hasText: '絲揪 on Rakazo 想連到你的 Aina' }).waitFor()
    await guest.getByText(asked.code, { exact: true }).waitFor()
    await guest.getByText('和 AI 夥伴給你的代碼不一樣，就不要連接').waitFor()
    await guest.getByText('名字和系統是 AI 夥伴自己回報的').waitFor()
    assert(guest.url() === asked.link, `still there after logging in: ${guest.url()}`)

    const elsewhere = await open(browser)
    await elsewhere.context().addCookies(await guest.context().cookies())
    await elsewhere.goto(guest.url())
    await elsewhere.getByText(asked.code, { exact: true }).waitFor()
    await elsewhere.context().close()
  })

  await step('確認頁只有誰、代碼、名稱和一句話；到期日收在「更多」', async () => {
    await guest.getByText('它可以改你所有的專案，私人的除外。').waitFor()
    await guest.getByText('也能用你在 Aina 瀏覽器登入過的網站。').waitFor()
    assert((await guest.getByRole('checkbox').count()) === 0, 'nothing to tick')
    assert(!(await guest.getByLabel('到期').isVisible()), 'the expiry is folded away')
    await checkLooks(guest)
    await shot(guest, 'confirm', true)
    await guest.getByText('更多', { exact: true }).click()
    await guest.getByLabel('到期').selectOption('90')
    await checkLooks(guest)
    await shot(guest, 'confirm-more', true)
  })

  await step('按下「連接」，等著的 AI 夥伴自己連上，存進 Codex 和 Claude Code 的設定', async () => {
    const waiting = first.step('wait')
    await guest.waitForTimeout(1000)
    await pressConnect(guest)
    await heading(guest)
      .filter({ hasText: /正在連線|連上了/ })
      .waitFor()
    const printed = await waiting
    assert(printed.trim() === 'connected', `the agent prints only that it is connected: ${printed}`)
    await heading(guest).filter({ hasText: '絲揪 on Rakazo 連上了' }).waitFor()
    await shot(guest, 'connected')

    const checked = await first.step('check')
    assert(
      checked.includes(TRAVEL) && !checked.includes(MONEY),
      `the first call lists every project but the private one: ${checked}`,
    )
    const saved = (await first.step('claude-code')) + (await first.step('codex'))
    const token = codexToken(first.path)
    assert(/^aina_\S{40,}$/.test(token), 'Codex has the token')
    assert(!saved.includes(token), 'saving prints no token')
    const args = readFileSync(join(first.path, 'claude-args'), 'utf8').trim().split('\n')
    assert(
      args.join(' ') ===
        `mcp add --scope user --transport http aina ${BASE}/mcp --header Authorization: Bearer ${token}`,
      `claude got ${args.join(' ').replace(token, '…')}`,
    )
    if (spawnSync('codex', ['--version']).status === 0) {
      const listed = await first.run('CODEX_HOME="$HOME/.codex" codex mcp get aina')
      assert(listed.includes(`${BASE}/mcp`) && listed.includes('enabled: true'), `the real Codex reads it: ${listed}`)
    }
    const kept = await first.run('stat -f %Lp ~/.aina-connect/token 2>/dev/null || stat -c %a ~/.aina-connect/token')
    assert(kept.trim() === '600', `only the agent's account reads the token file: ${kept}`)
    await first.step('clean')
    assert(!existsSync(join(first.path, '.aina-connect')), 'nothing is left behind')
    assert(!readFileSync(LOG, 'utf8').includes(token), 'the token is in nothing the agent printed')
  })

  await step('小安的設定頁不用重新整理就出現這個 AI 夥伴', async () => {
    const card = agentCard(ann).filter({ hasText: '絲揪' }).filter({ hasText: 'Rakazo ·' })
    for (const box of ['可以用瀏覽器', '可以主動建立專案']) {
      assert(await card.getByRole('switch', { name: box }).isChecked(), `${box} is on`)
    }
    await card
      .getByText(/最近使用：/)
      .first()
      .waitFor()
    await card.scrollIntoViewIfNeeded()
    await checkLooks(ann)
    await shot(ann, 'settings-connected')
  })

  await step('MCP 客戶端用設定裡的 token 讀寫專案，私人的進不去，紀錄寫著 絲揪 on Rakazo', async () => {
    const client = new Client({ name: 'aina-verify', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${codexToken(first.path)}` } },
      }),
    )
    const use = async (name: string, args: Record<string, unknown>) => {
      const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] }
      return JSON.parse(r.content[0]?.text ?? '{}')
    }
    const project = await use('get_project', { projectId: travel })
    assert(project.ok, 'reads the project')
    assert(
      (await use('get_project', { projectId: money })).error?.code === 'not_found',
      'the private one does not exist for it',
    )
    const made = await use('create_node', {
      projectId: travel,
      basis: project.value.basis,
      parentId: null,
      kind: 'doc',
      title: '行李清單',
      reason: '出發前要檢查',
    })
    assert(made.ok, `writes: ${JSON.stringify(made)}`)
    await client.close()
    await closeSettings(ann)
    await ann.goto(`${BASE}/p/${travel}`)
    await ann
      .locator('.titlebar')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await ann.getByRole('menuitem', { name: '修改紀錄' }).click()
    await ann
      .locator('.change')
      .filter({ hasText: '行李清單' })
      .getByText('絲揪 on Rakazo，你的 AI 夥伴')
      .first()
      .waitFor()
    await shot(ann, 'record')
    await ann
      .getByRole('dialog', { name: /^修改紀錄/ })
      .getByRole('button', { name: '關閉' })
      .click()
  })

  const second = agentWith(prompt, 'new-laptop', 'zsh')
  let secondSecret = ''
  await step('換電腦，一步接到原本的 AI 夥伴；關掉的瀏覽器還是關的', async () => {
    const [had] = (await call<{ agents: { id: string; name: string }[] }>(ann, 'agents.list', {})).agents
    assert(had, 'the agent is listed')
    const off = { agentId: had.id, name: had.name, canCreateProjects: true, canBrowse: false }
    await call(ann, 'agents.update', off)
    const asked = await second.request('絲揪', 'Claude Code')
    codes.push(asked.code)
    secondSecret = asked.secret
    await ann.goto(asked.link)
    await heading(ann).filter({ hasText: '絲揪 on Claude Code 想連到你的 Aina' }).waitFor()
    await ann.getByText('你已經有一個「絲揪」').waitFor()
    await ann.getByRole('button', { name: '接到原本那一個' }).click()
    await ann.getByText('接到原本的「絲揪」').waitFor()
    await ann.getByText('名稱和設定都不變').waitFor()
    await ann.getByText('它可以改你所有的專案，私人的除外。').waitFor()
    assert((await ann.getByText('舊 token').count()) === 0, 'none of its tokens is for some projects')
    await ann.getByText('更多', { exact: true }).click()
    assert((await ann.getByLabel('接到').inputValue()) === had.id, 'the list says which one too')
    assert((await ann.getByText('瀏覽器登入過的網站').count()) === 0, 'it says nothing of a browser that is off')
    await shot(ann, 'existing', true)
    const waiting = second.step('wait')
    await pressConnect(ann)
    assert((await waiting).trim() === 'connected', 'connected again')
    const checked = await second.step('check')
    assert(checked.includes(TRAVEL) && !checked.includes(MONEY), 'what it had, and no more')
    const { agents } = await call<{ agents: { system: string; canBrowse: boolean; tokens: unknown[] }[] }>(
      ann,
      'agents.list',
      {},
    )
    assert(agents.length === 1 && agents[0]?.tokens.length === 2, 'still one agent, now with two tokens')
    assert(agents[0]?.system === 'Claude Code' && !agents[0].canBrowse, 'it runs elsewhere now, set as it was')
  })

  await step('同一個申請再用一次：連結不能再決定，代碼問第二次拿不到 token，第一把也失效', async () => {
    await ann.goto(firstLink)
    await heading(ann).filter({ hasText: '絲揪 on Rakazo 連上了' }).waitFor()
    assert((await ann.getByRole('button', { name: '連接', exact: true }).count()) === 0, 'nothing left to decide')
    const again = await second.run(
      `curl -sS ${BASE}/api/connect/token -d grant_type=urn:ietf:params:oauth:grant-type:device_code -d device_code=${secondSecret}`,
    )
    assert(again.includes('invalid_grant') && !again.includes('access_token'), `no second token: ${again}`)
    const dead = await second.step('check')
    assert(dead.includes('unauthenticated'), `the first one is off: ${dead}`)
  })

  await step('「這不是我的」：AI 夥伴被告知拒絕，什麼都沒建立', async () => {
    const stranger = agentWith(prompt, 'stranger', 'sh')
    const asked = await stranger.request('Aina 官方小幫手', 'Aina')
    codes.push(asked.code)
    await ann.goto(asked.link)
    await ann.getByRole('button', { name: '這不是我的' }).click()
    await heading(ann).filter({ hasText: '已經拒絕' }).waitFor()
    await shot(ann, 'refused')
    const told = await stranger.step('wait')
    assert(told.includes('access_denied') && told.includes('不要再問'), `told: ${told}`)
    const { agents } = await call<{ agents: unknown[] }>(ann, 'agents.list', {})
    assert(agents.length === 1, 'no agent was made')
  })

  await step('代碼打錯：說找不到，可以重打；打對就回到申請', async () => {
    const asked = await agentWith(prompt, 'typed', 'sh').request('小幫手', 'Codex')
    codes.push(asked.code)
    const page = await open(browser)
    await page.context().addCookies(await ann.context().cookies())
    const theirs = heading(page).filter({ hasText: '小幫手 on Codex 想連到你的 Aina' })
    const gone = heading(page).filter({ hasText: '找不到這個申請' })
    await page.goto(`${BASE}/connect`)
    await page.getByLabel('代碼').fill('BBBB-BBBB')
    await page.getByRole('button', { name: '繼續' }).click()
    await gone.waitFor()
    assert(page.url() === `${BASE}/connect/BBBB-BBBB`, `at the address of what was typed: ${page.url()}`)
    await shot(page, 'gone')
    await page.getByLabel('代碼').fill(asked.code.toLowerCase().replace('-', ' '))
    await page.getByRole('button', { name: '繼續' }).click()
    await theirs.waitFor()
    assert(page.url() === asked.link, `at the request's address: ${page.url()}`)
    await page.goBack()
    await gone.waitFor()
    await page.goForward()
    await theirs.waitFor()
    await page.reload()
    await theirs.waitFor()
    await page.goto(`${BASE}/connect`)
    await heading(page).filter({ hasText: '確認 AI 夥伴的連接' }).waitFor()
    await page.context().close()
  })

  await step('手機深色：很長又帶標籤的名字只當文字，不會撐破版面', async () => {
    const name = '<img src=x onerror=alert(1)>很長很長的名字很長很長的名字很長很長的名字'
    const asked = await agentWith(prompt, 'hostile', 'sh').request(name, 'مساعد')
    codes.push(asked.code)
    const phone = await open(browser, { scheme: 'dark', mobile: true })
    await phone.context().addCookies(await ann.context().cookies())
    await phone.goto(asked.link)
    await heading(phone).filter({ hasText: name }).waitFor()
    assert((await phone.locator('.entry-paper img').count()) === 0, 'the name is text')
    await phone.getByText('更多', { exact: true }).click()
    await checkLooks(phone)
    await shot(phone, 'confirm-mobile-dark', true)
    await phone.goto(`${BASE}/agents`)
    await settingsDialog(phone).getByRole('button', { name: '連接另一個' }).click()
    await settingsDialog(phone).getByRole('button', { name: '複製', exact: true }).waitFor()
    await checkLooks(phone)
    await shot(phone, 'settings-mobile-dark')
    await phone.context().close()
  })

  await step('僅允許部分專案：只有勾的看得到；之後在設定頁改，馬上生效', async () => {
    const work = (await call<{ id: string }>(ann, 'projects.create', { name: '工作' })).id
    const muse = agentWith(prompt, 'muse', 'sh')
    const asked = await muse.request('Muse', 'Muse')
    codes.push(asked.code)
    await ann.goto(asked.link)
    await ann.getByRole('radio', { name: '僅允許部分專案' }).check()
    await ann.getByText('它只能用你勾的專案').waitFor()
    await ann.getByText('所有 AI 夥伴設成私人').waitFor()
    await pressConnect(ann)
    await ann.getByRole('alert').filter({ hasText: '至少勾一個專案' }).waitFor()
    await ann.getByRole('checkbox', { name: TRAVEL }).check()
    await checkLooks(ann)
    await shot(ann, 'confirm-listed', true)
    const phone = await open(browser, { scheme: 'dark', mobile: true })
    await phone.context().addCookies(await ann.context().cookies())
    await phone.goto(asked.link)
    await phone.getByRole('radio', { name: '僅允許部分專案' }).check()
    await phone.getByRole('checkbox', { name: TRAVEL }).check()
    await checkLooks(phone)
    await shot(phone, 'confirm-listed-mobile-dark', true)

    const waiting = muse.step('wait')
    await pressConnect(ann)
    assert((await waiting).trim() === 'connected', 'connected')
    await muse.step('codex')
    const client = new Client({ name: 'aina-verify', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${codexToken(muse.path)}` } },
      }),
    )
    const listed = async () => JSON.stringify(await client.callTool({ name: 'list_projects', arguments: {} }))
    const first = await listed()
    assert(first.includes(TRAVEL) && !first.includes('工作'), `only what was ticked: ${first}`)

    await ann.goto(`${BASE}/agents`)
    const card = agentCard(ann).filter({ hasText: 'Muse' })
    await card.getByText('只能用部分專案').waitFor()
    await card.getByRole('heading').getByRole('button').click()
    await card.getByText('能用 1 個').waitFor()
    await card.getByText('各專案的權限').click()
    // The same page in another window, which is never touched, shows what is changed here.
    const beside = await ann.context().newPage()
    await beside.goto(`${BASE}/agents`)
    const cardBeside = agentCard(beside).filter({ hasText: 'Muse' })
    await cardBeside.getByRole('heading').getByRole('button').click()
    await cardBeside.getByText('能用 1 個').waitFor()
    await card.getByRole('combobox', { name: '「工作」的權限' }).selectOption('read')
    await ann.getByText('已更新「工作」的權限').first().waitFor()
    assert((await listed()).includes('工作'), 'added without connecting again')
    const refused = await client.callTool({
      name: 'create_node',
      arguments: { projectId: work, basis: 0, parentId: null, kind: 'doc', title: 'x', reason: '測試' },
    })
    assert(JSON.stringify(refused).includes('forbidden'), `read only: ${JSON.stringify(refused)}`)
    await cardBeside.getByText('能用 2 個').waitFor()
    await call(ann, 'members.set_agent_access', { projectId: work, access: 'private' })
    await card.getByText('能用 1 個').waitFor()
    await cardBeside.getByText('能用 1 個').waitFor()
    assert(!(await listed()).includes('工作'), 'private to all agents, this one too')
    await call(ann, 'members.set_agent_access', { projectId: work, access: 'write' })
    await cardBeside.getByText('能用 2 個').waitFor()
    await beside.close()

    // To all and back: the list opens by itself, and is the one it had.
    await card.getByRole('radio', { name: '允許全部專案' }).check()
    await card.getByText('能用 2 個').waitFor()
    const later = '裝潢'
    await call(ann, 'projects.create', { name: later })
    await card.getByText('能用 3 個').waitFor()
    assert((await listed()).includes(later), 'all of them')
    await card.getByText('各專案的權限').click()
    await card.getByRole('list', { name: 'Muse：各專案的權限' }).waitFor({ state: 'hidden' })
    await card.getByRole('radio', { name: '僅允許部分專案' }).check()
    await card.getByRole('list', { name: 'Muse：各專案的權限' }).waitFor()
    await card.getByText('已經改回上次的清單。不給的改成「私人」。之後新增的專案它看不到').waitFor()
    await card.getByText('能用 2 個').waitFor()
    assert((await card.getByRole('combobox', { name: `「${later}」的權限` }).inputValue()) === 'private', 'not on it')
    const restored = await listed()
    assert(
      restored.includes(TRAVEL) && restored.includes('工作') && !restored.includes(later),
      `as it was: ${restored}`,
    )
    await client.close()

    // Kept to some for the first time, what it gets into now goes on.
    const other = agentCard(ann).filter({ hasText: '絲揪' })
    await other.getByRole('heading').getByRole('button').click()
    await other.getByText('能用 3 個').waitFor()
    await other.getByRole('radio', { name: '僅允許部分專案' }).check()
    await other.getByText('現在能用的專案，它都還能用。不給的改成「私人」').waitFor()
    await other.getByText('能用 3 個').waitFor()
    const chosenOf = (name: string) => other.getByRole('combobox', { name: `「${name}」的權限` }).inputValue()
    for (let i = 0; i < 40 && (await chosenOf(MONEY)) !== 'private'; i++) await ann.waitForTimeout(100)
    const chosen = [await chosenOf(MONEY), await chosenOf(TRAVEL)]
    assert(chosen.join() === 'private,write', `what is private stays off: ${chosen}`)
    await other.scrollIntoViewIfNeeded()
    await checkLooks(ann)
    for (let i = 0; i < 100 && (await ann.getByText('已更新 AI 夥伴').count()); i++) await ann.waitForTimeout(100)
    await shot(ann, 'agent-list-started')
    await other.getByRole('radio', { name: '允許全部專案' }).check()
    await other.getByText('現在能用的專案，它都還能用').waitFor({ state: 'detached' })
    await other.getByRole('heading').getByRole('button').click()

    await card.getByRole('list', { name: 'Muse：各專案的權限' }).scrollIntoViewIfNeeded()
    await checkLooks(ann)
    await shot(ann, 'agent-projects')
    await phone.goto(`${BASE}/agents`)
    const small = agentCard(phone).filter({ hasText: 'Muse' })
    await small.getByRole('heading').getByRole('button').click()
    await small.getByText('各專案的權限').click()
    await small.getByRole('list', { name: 'Muse：各專案的權限' }).scrollIntoViewIfNeeded()
    await checkLooks(phone)
    await shot(phone, 'agent-projects-mobile-dark')

    // Connected again: the page says what it really gets, and that an old token's limit is not the new one's.
    const { agents } = await call<{ agents: { id: string; name: string }[] }>(ann, 'agents.list', {})
    limitedToken(agents.find((a) => a.name === 'Muse')?.id ?? '', work)
    const again = await agentWith(prompt, 'muse-again', 'sh').request('Muse', 'Muse')
    codes.push(again.code)
    for (const [page, name] of [
      [ann, 'existing-listed'],
      [phone, 'existing-listed-mobile-dark'],
    ] as const) {
      await page.goto(again.link)
      await page.getByRole('button', { name: '接到原本那一個' }).click()
      await page.getByText('它只能用原本設定的 2 個專案。').waitFor()
      await page.getByText('這次的新連接不受那把 token 限制').waitFor()
      await checkLooks(page)
      await shot(page, name, true)
    }
    await phone.context().close()
    await ann.getByRole('button', { name: '這不是我的' }).click()
    await heading(ann).filter({ hasText: '已經拒絕' }).waitFor()
  })

  await step('只收 MCP 網址的工具：確認頁寫會回到哪裡，按「連接」後回到工具，換到 token 就能用', async () => {
    const visits: { url: URL; referer: string | null }[] = []
    const tool = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (req) => {
        visits.push({ url: new URL(req.url), referer: req.headers.get('referer') })
        return new Response('<!doctype html><title>tool</title><h1>ok</h1>', {
          headers: { 'content-type': 'text/html' },
        })
      },
    })
    const redirect = `http://127.0.0.1:${tool.port}/callback`
    const register = async (name: string, uri: string) => {
      const res = await fetch(`${BASE}/oauth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_name: name, redirect_uris: [uri] }),
      })
      assert(res.status === 201, `registered: ${res.status}`)
      return ((await res.json()) as { client_id: string }).client_id
    }
    const verifier = randomBytes(32).toString('base64url')
    const authorize = (clientId: string, uri: string) =>
      `${BASE}/oauth/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: uri,
        state: 'from-the-tool',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      })}`
    const looks = async (name: string) => {
      await checkLooks(ann)
      await shot(ann, name, true)
    }
    const inEveryLight = async (name: string) => {
      await looks(name)
      await ann.emulateMedia({ colorScheme: 'dark' })
      await looks(`${name}-dark`)
      await ann.setViewportSize({ width: 390, height: 844 })
      await looks(`${name}-mobile-dark`)
      await ann.emulateMedia({ colorScheme: 'light' })
      await looks(`${name}-mobile`)
      await ann.setViewportSize({ width: 1280, height: 860 })
    }

    const far = `https://${'a-very-long-name.'.repeat(5)}example/${'a-very-long-path-'.repeat(8)}/callback`
    await ann.goto(authorize(await register('遠方的工具', far), far))
    await heading(ann).filter({ hasText: '遠方的工具 想連到你的 Aina' }).waitFor()
    await inEveryLight('tool-long')
    codes.push(codeAt(ann))

    const clientId = await register('Rakazo', redirect)
    await ann.goto(authorize(clientId, redirect))
    await heading(ann).filter({ hasText: 'Rakazo 想連到你的 Aina' }).waitFor()
    assert(!(await heading(ann).textContent())?.includes(' on '), 'the name of a tool is said once')
    await ann.getByText(`127.0.0.1:${tool.port}`, { exact: true }).waitFor()
    await ann.getByText('/callback', { exact: true }).waitFor()
    assert((await ann.getByText(/申請，來自/).count()) === 0, 'the address of their own browser is not shown')
    await ann.getByText('不是你剛剛按「連接」的工具，就不要同意').waitFor()
    assert((await ann.getByText('代碼', { exact: false }).count()) === 0, 'no code to compare')
    codes.push(codeAt(ann))
    const itsAddress = ann.url()
    await ann.getByRole('radio', { name: '允許全部專案' }).waitFor()
    await ann.getByRole('radio', { name: '僅允許部分專案' }).waitFor()
    await inEveryLight('tool-confirm')

    // The second click of a double click, on a window that was just closed over the page, is not taken,
    // and the page says to press again without moving the button.
    const button = ann.getByRole('button', { name: '連接', exact: true })
    const before = await button.boundingBox()
    await ann.evaluate(() => {
      window.dispatchEvent(new Event('focus'))
      document.querySelector<HTMLButtonElement>('.connect-actions button[type=submit]')?.click()
    })
    await ann.waitForTimeout(1000)
    assert(ann.url() === itsAddress, `a press at once does nothing: ${ann.url()}`)
    await ann.getByRole('status').filter({ hasText: '請再按一次' }).waitFor()
    const after = await button.boundingBox()
    assert(JSON.stringify(after) === JSON.stringify(before), `the button moved: ${JSON.stringify([before, after])}`)
    await shot(ann, 'tool-again')
    await pressConnect(ann)
    await ann.waitForURL(`${redirect}?**`)
    const back = visits.find((v) => v.url.pathname === '/callback')
    assert(back, 'the browser came back to the tool')
    assert(back.url.searchParams.get('state') === 'from-the-tool', 'with its state')
    assert(back.url.searchParams.get('iss') === BASE, 'and who sent it')
    assert(back.referer === null, `no Referer: ${back.referer}`)
    const res = await fetch(`${BASE}/api/connect/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: back.url.searchParams.get('code') ?? '',
        client_id: clientId,
        redirect_uri: redirect,
        code_verifier: verifier,
      }),
    })
    const { access_token: token } = (await res.json()) as { access_token?: string }
    assert(token, `a token: ${res.status}`)
    const client = new Client({ name: 'aina-verify-tool', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    )
    const listed = JSON.stringify(await client.callTool({ name: 'list_projects', arguments: {} }))
    assert(listed.includes(TRAVEL) && !listed.includes(MONEY), 'it reaches what an agent reaches')
    await client.close()
    await ann.goto(itsAddress)
    await heading(ann).filter({ hasText: 'Rakazo 連上了' }).waitFor()
    tool.stop(true)
  })

  await step('過了十分鐘：頁面說找不到，AI 夥伴被告知過期', async () => {
    const late = agentWith(prompt, 'late', 'sh')
    const asked = await late.request('遲到的', 'Codex')
    codes.push(asked.code)
    await ann.goto(asked.link)
    await heading(ann).filter({ hasText: '遲到的 on Codex' }).waitFor()
    writeFileSync(clockFile, String(10 * 60_000))
    await pressConnect(ann)
    await heading(ann).filter({ hasText: '找不到這個申請' }).waitFor()
    assert(ann.url() === asked.link, `said at that address: ${ann.url()}`)
    const told = await late.step('wait')
    assert(told.includes('expired_token'), `told: ${told}`)
  })

  await step('代碼不在伺服器紀錄裡，也沒有跟著 Referer 送到別的網站', async () => {
    assert(codes.length === 10 && codes.every(Boolean), `${codes.length} codes`)
    for (const code of codes) {
      assert(!referers.some((r) => r.includes(code) && !r.startsWith(`${BASE}/`)), `${code} left in a Referer`)
      assert(!serverLog.includes(code), `${code} was in the server's log`)
    }
  })

  await browser.close()

  const okCount = steps.filter((s) => s.ok).length
  console.log(`\nconnect: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors`)
  for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
  for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
  console.log(`  agent log: ${LOG}`)
  if (okCount !== steps.length || consoleErrors.length) failed = true

  mkdirSync(ASSETS, { recursive: true })
  for (const [from, to] of failed ? [] : Object.entries(PUBLISH)) {
    const dest = join(ASSETS, `${to}.png`)
    copyFileSync(join(OUT, `${from}.png`), dest)
    const kb = statSync(dest).size / 1024
    if (kb > 200) {
      console.log(`  ASSET ${to}.png is ${kb.toFixed(0)} KB, over the 200 KB limit`)
      failed = true
    }
  }
} finally {
  server.proc.kill()
  rmSync(work, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)

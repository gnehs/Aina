/**
 * The terminal, with a real server, real commands (macOS's sandbox-exec) and a real MCP client. 小安 watches
 * her agent write a program and run it: the output comes as it is written, in Chinese and in colour. She
 * stops a command, opens a shell of her own and types in it with the keyboard and an input method, pauses
 * the agent, lets a site through that a command could not reach. 阿寶, who may only use the project, sees
 * that something runs and nothing more. What a program asked is not answered again when the output is shown
 * again, a paste stays a paste however long it is, and the keyboard gets out. Then a phone in the dark
 * theme, a server that restarts under an open page, and one that leaves nothing running.
 *
 * Nothing goes to the internet: the site is refused before its name is looked up.
 *
 * Screenshots go to web/out/terminal/, the chosen ones to docs/decisions/assets/terminal-*.png. Exits
 * non-zero on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-terminal.ts    when the default port is taken
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Page } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  must,
  pressableHeight,
  removeSamples,
  signUp,
  startWorkspace,
  tool,
} from './harness'
import { closeSettings, openSettings, settingsDialog } from './settings'

if (process.platform !== 'darwin') {
  console.log('\nterminal: skipped, this script runs commands with sandbox-exec, which only macOS has')
  process.exit(0)
}

const PORT = Number(process.env.VERIFY_PORT ?? 3986)
const PROJECT = '展覽資料'
const AGENT = 'Rakazo'

const { track, open, shot, measured, finish } = createScript({
  name: 'terminal',
  // The server going away at the end, and a site that is not one.
  expected: /status of 422|WebSocket connection to .* failed|Failed to load resource: net::ERR_CONNECTION_REFUSED/,
  pictures: {
    empty: 'terminal-empty',
    running: 'terminal-running',
    failed: 'terminal-failed',
    shell: 'terminal-shell',
    blocked: 'terminal-blocked',
    others: 'terminal-others',
    details: 'terminal-details',
    folder: 'terminal-folder',
    'mobile-details': 'terminal-mobile-details',
    'mobile-sites': 'terminal-mobile-sites',
    settings: 'terminal-settings',
    addresses: 'terminal-addresses',
    history: 'terminal-history',
    'desktop-dark': 'terminal-desktop-dark',
    'mobile-dark': 'terminal-mobile-dark',
    'mobile-shell': 'terminal-mobile-shell',
  },
})

const commandLines = () =>
  execFileSync('ps', ['-axo', 'command='], { maxBuffer: 1 << 26 })
    .toString()
    .split('\n')

/** `pause` seconds between its lines. */
const program = (pause: number) => `import time
names = ["入口", "常設展", "特展", "兒童區", "書店"]
for i, name in enumerate(names, 1):
    print(f"\\033[32m完成\\033[0m {i}/{len(names)} {name}", flush=True)
    time.sleep(${pause})
print("共 5 區，\\033[33m2 區缺照片\\033[0m")
`

/** Leaves its session and its parent, the way a daemon does. */
const daemon = (seconds: number) => `import os, time
if os.fork() == 0:
    os.setsid()
    if os.fork() == 0:
        os.execvp("sleep", ["sleep", "${seconds}"])
    time.sleep(2)
time.sleep(2.5)
`

type Ran = { id: string; output: string; exitCode?: number | null; running?: boolean }

/** What the screen shows. xterm.js draws each cell's text into its row. */
const screenText = (page: Page) => page.locator('.xterm-rows').innerText()
async function sees(page: Page, what: string | RegExp, ms = 5000): Promise<readonly string[]> {
  const end = Date.now() + ms
  let text = ''
  while (Date.now() < end) {
    text = (await screenText(page).catch(() => '')).replaceAll('\u00a0', ' ')
    const found = typeof what === 'string' ? text.includes(what) && [what] : text.match(what)
    if (found) return found
    await page.waitForTimeout(30)
  }
  throw new Error(`「${what}」 is not on the screen:\n${text}`)
}

/**
 * 小安 with a terminal and an agent that may use it, on a server of their own: a track sees nothing of what the
 * others run. The first step of the track is getting there.
 */
async function arrive(nth: number, what: string) {
  const step = track()
  const port = PORT + nth
  const at = await startWorkspace(port, { env: { AINA_BROWSER: 'off', AINA_TERMINAL: 'macos' } })
  const { base } = at
  const ann = await open(at.browser)
  const { page } = ann
  let projectId = ''
  let paneUrl = ''
  let mcp: Client | null = null
  await step(page, `${what}：小安加入終端機節點`, async () => {
    await signUp(page, at.setup)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    await page.goto(`${base}/p/${projectId}`)
    await page
      .getByRole('main')
      .getByRole('button', { name: /^在「.*」裡面新增$/ })
      .click()
    await page.getByRole('menuitem', { name: '終端機', exact: true }).click()
    await page.getByRole('heading', { name: '還沒有跑過指令' }).waitFor()
    await page.keyboard.press('Enter')
    paneUrl = page.url()
    const agentId = (await call<{ id: string }>(page, 'agents.create', { name: AGENT })).id
    const issue = { agentId, name: null, expiresAt: null }
    const { token } = await call<{ token: string }>(page, 'agents.issue_token', issue)
    mcp = await connect(`${base}/mcp`, token)
  })
  const client = () => {
    assert(mcp, 'no MCP client')
    return mcp
  }
  const use = async <T = Ran>(name: string, args: Record<string, unknown> = {}) =>
    must(await tool<T>(client(), name, { projectId, ...args }))
  const run = (command: string, args: Record<string, unknown> = {}) =>
    use('run_command', { command, reason: '整理展區清單', ...args })
  const bar = page.locator('.terminal-bar')
  const tabs = page.getByRole('tablist', { name: '指令和 shell' })
  const details = page.locator('.terminal-details')
  const column = page.locator('#node-details')
  const row = (name: string) => column.locator(`.details-action[data-row="${name}"]`)
  const onPage = (name: string) => column.locator(`.panel-head[data-page="${name}"]`).waitFor()
  const back = () => column.getByRole('button', { name: '回到詳細資訊' }).click()
  /** To a page of the details, from the first one or another. */
  const detailsPage = async (name: string) => {
    if (await column.locator(`.panel-head[data-page="${name}"]`).count()) return
    if (await column.locator('.panel-head[data-page]').count()) await back()
    await row(name).click()
    await onPage(name)
  }
  const myShell = tabs.getByRole('tab', { name: '我的 shell' })
  const focused = () => page.evaluate(() => document.activeElement?.className ?? '')
  const inTerminal = () => page.evaluate(() => !!document.activeElement?.closest('.terminal-screen'))
  const enter = async (line: string) => {
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
  }

  /** For as many seconds as the port says. Another server on this machine has another port, and is not counted. */
  const nap = `sleep ${port}`
  const sleepers = () => commandLines().filter((l) => new RegExp(`^\\S*${nap}$`).test(l.trim())).length
  const programs = () => sleepers() + commandLines().filter((l) => l.includes(at.dataDir)).length
  /** Ends the server while something runs, and looks at what is left of it. */
  const leave = () =>
    step(page, `${what}：關掉伺服器後沒有留下在跑的東西`, async () => {
      await run(nap, { waitSeconds: 1 })
      assert(programs() > 0, 'nothing was running, so this proves nothing')
      await mcp?.close()
      await at.stop()
      await page.waitForTimeout(300)
      assert(programs() === 0, `${programs()} left`)
      await at.browser.close()
    })

  return {
    ...{ ...at, port, step, ann, page, projectId, paneUrl, client, use, run, leave },
    ...{ bar, tabs, details, column, row, onPage, back, detailsPage, myShell, focused, inTerminal, enter },
    ...{ nap, sleepers },
  }
}

async function commands() {
  const { step, ann, page, use, run, leave, bar, tabs, myShell, focused, inTerminal, enter, nap, sleepers } =
    await arrive(0, '指令')

  await step(page, '空的時候說明會看到什麼；AI 夥伴寫程式並執行，輸出一邊寫一邊出現，中文和顏色都對', async () => {
    await shot(page, 'empty')
    await use('write_file', { path: 'areas.py', content: program(0.6), reason: '寫整理展區的程式' })
    const { id } = await run('python3 areas.py', { waitSeconds: 0 })
    await sees(page, '完成 1/5 入口')
    assert(!(await screenText(page)).includes('書店'), 'the output came all at once')
    await bar.getByText(new RegExp(`${AGENT}.*執行中`)).waitFor()
    await page.getByRole('treeitem', { name: /AI 夥伴正在跑指令/ }).waitFor()
    await sees(page, '完成 3/5 特展')
    await shot(page, 'running')
    await sees(page, '共 5 區，2 區缺照片')
    await bar.getByText(/完成，\d/).waitFor()
    const green = await page
      .locator('.xterm-rows span', { hasText: /^完成$/ })
      .first()
      .evaluate((el) => getComputedStyle(el).color)
    assert(green !== 'rgb(25, 36, 29)', `the colours are blocked: ${green}`)
    const r = await use('check_command', { id })
    assert(r.output.includes('共 5 區，2 區缺照片') && !r.output.includes('\u001b'), JSON.stringify(r))
  })

  await step(page, '輸出到畫面上的延遲', async () => {
    const took: number[] = []
    for (let i = 0; i < 6; i++) {
      const { id } = await run(
        `for n in 1 2 3; do sleep 0.3; python3 -c 'import time; print(int(time.time()*1000))'; done`,
        {
          waitSeconds: 0,
        },
      )
      const seen = await page.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            const began = Date.now()
            const look = () => {
              const all = [...(document.querySelector('.xterm-rows')?.textContent ?? '').matchAll(/1\d{12}/g)]
              const last = Number(all.at(-1)?.[0] ?? 0)
              if (last > began) return resolve(Date.now() - last)
              if (Date.now() > began + 5000) return reject(new Error('nothing came'))
              requestAnimationFrame(look)
            }
            look()
          }),
      )
      took.push(seen)
      await use('check_command', { id })
    }
    measured.push(`a program prints → it is on the person's screen: ${took.join(', ')} ms`)
    assert(Math.max(...took) < 1000, `too slow: ${took}`)
  })

  await step(page, '全彩、emoji 的寬度和報讀器', async () => {
    await run("printf '\\033[38;2;200;30;40m紅色\\033[0m 😀|\\n中文中|\\n'")
    await sees(page, '中文中|')
    const looks = await page.evaluate(() => {
      const spans = [...document.querySelectorAll('.xterm-rows span')]
      const row = (like: string) =>
        [...document.querySelectorAll('.xterm-rows > div')].find((r) => r.textContent?.includes(like))
      const endOf = (like: string) => row(like)?.lastElementChild?.getBoundingClientRect().right ?? 0
      const red = spans.find((s) => s.textContent === '紅色')
      return { red: red && getComputedStyle(red).color, emoji: endOf('😀'), wide: endOf('中文中') }
    })
    assert(looks.red === 'rgb(200, 30, 40)', `red is ${looks.red}`)
    // 紅色 + space + emoji + bar is 8 columns, 中文中 + bar is 7.
    const apart = looks.emoji - looks.wide
    assert(apart > 6 && apart < 10, `an emoji is not two columns wide: the rows end ${apart} px apart`)
    await page.getByRole('button', { name: '讓螢幕報讀器讀輸出' }).focus()
    await page.keyboard.press('Enter')
    await page.getByRole('list').getByText('中文中|').waitFor({ state: 'attached' })
    await page.keyboard.press('Enter')
    await page.locator('.xterm-accessibility').waitFor({ state: 'detached' })
  })

  await step(page, '失敗的指令看得到代碼，很長的輸出只留頭尾給 AI 夥伴', async () => {
    await run('echo 找不到 photos/hall-2.jpg >&2; exit 2')
    await bar.getByText(/失敗，代碼 2/).waitFor()
    await sees(page, '找不到 photos/hall-2.jpg')
    await shot(page, 'failed')
    const long = await run('seq 1 60000')
    assert(long.output.length < 20_000, `${long.output.length} characters to the agent`)
    await sees(page, '60000', 10_000)
  })

  await step(page, '小安停止一個指令，AI 夥伴知道是人停的', async () => {
    const { id } = await run(`echo 開始; ${nap}`, { waitSeconds: 0 })
    await bar.getByText(/執行中/).waitFor()
    await sees(page, '開始')
    const at = Date.now()
    await bar.getByRole('button', { name: '停止' }).click()
    await bar.getByText(/已停止/).waitFor()
    measured.push(`press stop → the command has ended: ${Date.now() - at} ms`)
    const r = await use<Ran & { note?: string }>('check_command', { id })
    assert(!r.running, JSON.stringify(r))
    assert(!sleepers(), 'still running')
  })

  await step(page, '小安開自己的 shell，用鍵盤和中文輸入法打字', async () => {
    await page.getByRole('button', { name: '開一個 shell' }).click()
    await bar.getByText(/其他成員看不到。同專案的程式.*不要在這裡輸入密碼/).waitFor()
    await page.getByText('鍵盤輸入會送到 shell，按 F6 離開。').waitFor()
    await page.waitForFunction(() => document.activeElement?.classList.contains('xterm-helper-textarea'))
    await sees(page, '$')
    await page.keyboard.type('echo ')
    // At a person's speed: xterm.js reads what was composed a moment after each of these.
    await ann.cdp.send('Input.imeSetComposition', { text: 'ㄓㄢˇ', selectionStart: 3, selectionEnd: 3 })
    await page.waitForTimeout(30)
    await ann.cdp.send('Input.imeSetComposition', { text: '展覽', selectionStart: 2, selectionEnd: 2 })
    await page.waitForTimeout(30)
    await ann.cdp.send('Input.insertText', { text: '展覽' })
    await page.waitForTimeout(30)
    await page.keyboard.type('$((40+2))')
    await page.keyboard.press('Enter')
    await sees(page, '\n展覽42')
    await page.keyboard.type('ls; stty size')
    await page.keyboard.press('Enter')
    await sees(page, 'areas.py')
    const [, rows, columns] = await sees(page, /\n(\d+) (\d+)\n/)
    assert(Number(columns) > 60 && Number(rows) > 15, `the shell thinks it is ${rows} by ${columns}`)
    // Interrupting, and what is on the screen when the window gets narrower.
    await page.keyboard.type(nap)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(200)
    await page.keyboard.press('Control+c')
    await sees(page, '^C')
    await shot(page, 'shell')
    // Tab is the shell's. F6 goes on to what comes after it, with Shift back to the tabs.
    await page.keyboard.press('Tab')
    assert(await inTerminal(), 'Tab leaves the shell')
    await page.keyboard.press('F6')
    assert((await focused()).includes('terminal-hint'), `F6 leaves the focus on ${await focused()}`)
    await page.keyboard.press('Tab')
    assert(!(await inTerminal()), 'Tab goes back into the shell')
    await page.locator('.xterm-helper-textarea').focus()
    await page.keyboard.press('Shift+F6')
    const role = await page.evaluate(() => document.activeElement?.getAttribute('role'))
    assert(role === 'tab', `Shift+F6 leaves the focus on ${role}`)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Enter')
    await bar.getByText(/已停止/).waitFor()
    // Out of output that nothing can be typed in, both ways.
    for (const key of ['Tab', 'Shift+Tab']) {
      await page.locator('.xterm-helper-textarea').focus()
      await page.keyboard.press(key)
      assert(!(await inTerminal()), `${key} is caught by the output`)
    }
    await myShell.click()
    await sees(page, '展覽42')
  })

  await step(page, '切換分頁再回來，程式問過終端機的話不會再回答一次，也不會漏字', async () => {
    const other = tabs.getByRole('tab').filter({ hasNotText: '我的 shell' }).last()
    // No pipe in it: macOS's bash now and then writes "child setpgid: Operation not permitted" for one.
    await enter(`printf '\\e[c'; read -rsd c a; echo "answered \${#a}"`)
    // Asked while the person looks, it is answered: ESC [ ? 1 ; 2, up to the c.
    await sees(page, 'answered 6')
    await enter("printf '\\e[c\\e[6n\\e]11;?\\a'; read -rs -t 1 -n 100 a; clear; echo ready")
    await sees(page, 'ready\n')
    await page.waitForTimeout(1200)
    await other.click()
    await bar.getByText(/已停止/).waitFor()
    await myShell.click()
    await page.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'), null, { polling: 1 })
    // At once, while the old output may still be on its way.
    await page.keyboard.type('echo ear')
    await sees(page, 'ready')
    await page.waitForTimeout(300)
    await page.keyboard.type('ly')
    await page.keyboard.press('Enter')
    await sees(page, '\nearly')
    const all = await screenText(page)
    assert(!/rgb:|1;2c|not found/.test(all), `answered again:\n${all}`)
  })

  await step(page, '貼上的內容不能提早結束貼上，很長也不會少字', async () => {
    await ann.context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const paste = async (what: string) => {
      await page.evaluate((t) => navigator.clipboard.writeText(t), what)
      await page.keyboard.press('ControlOrMeta+v')
    }
    await enter("printf '\\e[?2004h'; cat -v > pasted.txt; printf '\\e[?2004l'; echo saved")
    await page.waitForTimeout(300)
    await paste('harmless\u001b[201~\rtouch PWNED\u0003\r')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Control+d')
    await sees(page, '\nsaved')
    const kept = (await use<{ text: string }>('read_file', { path: 'pasted.txt' })).text
    assert(kept === '^[[200~harmless[201~\ntouch PWNED\n^[[201~', `the shell got ${JSON.stringify(kept)}`)

    const long = `${Array.from({ length: 5400 }, (_, i) => `${i} 號展品 😀 貼上的內容要完整`).join('\n')}\n`
    assert(long.length > 100_000, `only ${long.length} characters`)
    await enter('stty -echo; cat > big.txt; stty echo; echo done')
    await page.waitForTimeout(300)
    await paste(long)
    await page.waitForTimeout(1500)
    await page.keyboard.press('Control+d')
    await sees(page, '\ndone', 10_000)
    const sum = (await run('shasum -a 256 big.txt')).output.split(' ')[0]
    const want = createHash('sha256').update(long).digest('hex')
    assert(sum === want, `what arrived is not what was pasted: ${(await run('wc big.txt')).output}`)
    await myShell.click()
    await bar.getByRole('button', { name: '關閉' }).click()
    await myShell.waitFor({ state: 'detached' })
  })

  await leave()
}

async function asides() {
  const at = await arrive(1, '詳細資訊')
  const { port, step, page, projectId, client, use, run, leave, bar, tabs, details, column, row, onPage, back } = at
  const { detailsPage, myShell, nap, sleepers } = at

  await step(page, '跑一個指令，開一個 shell 再關掉', async () => {
    await use('write_file', { path: 'areas.py', content: program(0), reason: '寫整理展區的程式' })
    await run('python3 areas.py')
    await page.getByRole('button', { name: '開一個 shell' }).click()
    await sees(page, '$')
    await bar.getByRole('button', { name: '關閉' }).click()
    await myShell.waitFor({ state: 'detached' })
  })

  await step(page, '連不到的網站可以當場允許，內網位址由管理員開放、專案勾選', async () => {
    await openSettings(page, '終端機')
    const dialog = settingsDialog(page)
    await dialog.getByText('可以使用，現在沒有在跑的指令。').waitFor()
    await dismissToasts(page)
    await shot(page, 'settings')
    await openSettings(page, '內網和 DNS')
    await dialog.getByRole('button', { name: '開放位址' }).click()
    const form = page.getByRole('dialog', { name: '開放一個內網位址' })
    for (const use of ['瀏覽器', '終端機', '平台代發']) {
      assert(!(await form.getByRole('checkbox', { name: use }).isChecked()), `${use} is ticked before anyone chose it`)
    }
    await form.getByLabel('主機名稱、IP 或網段').fill('nas.lan')
    await form.getByRole('button', { name: '開放', exact: true }).click()
    await form.getByText('至少選一個').waitFor()
    await form.scrollIntoViewIfNeeded()
    await shot(page, 'addresses')
    await form.getByRole('button', { name: '取消' }).click()
    await closeSettings(page)
    await call(page, 'admin.open_address', {
      host: '192.168.50.20',
      ports: [8123],
      browser: false,
      terminal: true,
      automation: false,
    })
    const curl = 'curl -sS -m 10 https://api.example.com/areas'
    const r = await run(curl)
    assert(r.output.includes('api.example.com') || r.exitCode !== 0, JSON.stringify(r))
    const notice = page.locator('.terminal-blocked')
    await notice.getByText('api.example.com').waitFor()
    await run('curl -sS -m 10 https://upload.example.net/')
    await notice.getByText('還有 1 個也連不到').waitFor()
    await notice.getByText('連不到 api.example.com').waitFor()
    await notice.getByRole('button', { name: '看清單' }).click()
    await onPage('sites')
    await details.getByRole('heading', { name: '被擋下的連線' }).waitFor()
    await shot(page, 'blocked')
    // A second press right after the first finds nothing to press.
    const allow = await notice.getByRole('button', { name: '允許' }).boundingBox()
    assert(allow, 'no button')
    const [x, y] = [allow.x + allow.width / 2, allow.y + allow.height / 2]
    await page.mouse.click(x, y)
    // By now the page has heard that the first is allowed, and would be about the next.
    await page.waitForTimeout(300)
    await page.mouse.click(x, y)
    // Had that let another one through, it would show by the time the next notice is there.
    await page.waitForTimeout(1200)
    await details.getByRole('button', { name: '不再允許 api.example.com' }).waitFor()
    await notice.getByText('連不到 upload.example.net').waitFor()
    assert(!(await details.getByRole('button', { name: '不再允許 upload.example.net' }).count()), 'allowed both')
    await details.getByRole('listitem').filter({ hasText: 'api.example.com' }).getByText('已允許').waitFor()
    await notice.getByRole('button', { name: '先不要' }).click()
    await notice.waitFor({ state: 'detached' })
    await back()
    await row('sites').getByText('1 個被擋下').waitFor()
    assert(
      await row('sites').evaluate((el) => el === document.activeElement),
      'back does not return to the row that was pressed',
    )
    await shot(page, 'details')
    await detailsPage('sites')
    await details.getByRole('button', { name: '加入 Python' }).click()
    await details.getByRole('button', { name: '不再允許 files.pythonhosted.org' }).waitFor()
    await details.getByLabel('允許一個網站').fill('不是網站')
    await details.getByRole('button', { name: '允許', exact: true }).click()
    await page.locator('.aina-toast').first().waitFor()
    await dismissToasts(page)
    await detailsPage('addresses')
    await details.getByRole('switch', { name: /192\.168\.50\.20/ }).click()
    await page.waitForFunction(
      () => document.querySelector<HTMLInputElement>('.terminal-details input[type="checkbox"]')?.checked,
    )
  })

  await step(page, '內網位址全拿掉時，正在看的那一頁回到第一頁', async () => {
    const { addresses } = await call<{ addresses: { id: string }[] }>(page, 'admin.list_open_addresses', {})
    for (const { id } of addresses) await call(page, 'admin.close_address', { addressId: id })
    await column.locator('.panel-head[data-page]').waitFor({ state: 'detached' })
    await row('sites').waitFor()
    assert(!(await row('addresses').count()), 'still a row for what is gone')
  })

  await step(page, '暫停後 AI 夥伴不能再跑指令，繼續後可以', async () => {
    const job = await run(nap, { waitSeconds: 0 })
    await detailsPage('agents')
    await details.getByRole('button', { name: `暫停 ${AGENT}` }).click()
    await back()
    await row('agents').getByText('1 個暫停').waitFor()
    await detailsPage('agents')
    await details.getByRole('button', { name: `讓 ${AGENT} 繼續` }).waitFor()
    const r = await tool(client(), 'run_command', { projectId, command: 'date', reason: '再試' })
    assert(!r.ok && r.error.message.includes('暫停'), JSON.stringify(r))
    // What already runs is hers to stop.
    await bar.getByText(/執行中/).waitFor()
    await bar.getByRole('button', { name: '停止' }).click()
    await bar.getByText(/已停止/).waitFor()
    await details.getByRole('button', { name: `讓 ${AGENT} 繼續` }).click()
    await details.getByRole('button', { name: `暫停 ${AGENT}` }).waitFor()
    assert(!(await use('check_command', { id: job.id })).running, 'still running')
    await page.emulateMedia({ colorScheme: 'dark' })
    await tabs
      .getByRole('tab', { name: /areas\.py/ })
      .click({ timeout: 500 })
      .catch(async () => {
        await detailsPage('older')
        await details
          .locator('.terminal-older')
          .getByRole('button', { name: /areas\.py/ })
          .click()
      })
    await sees(page, '共 5 區')
    await shot(page, 'desktop-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
  })

  await step(page, '留在背景的程式可以從詳細資訊全部停止', async () => {
    const before = sleepers()
    await use('write_file', { path: 'daemon.py', content: daemon(port), reason: '測試' })
    await run('python3 daemon.py')
    assert(sleepers() === before + 1, `${sleepers()} left behind, expected ${before + 1}`)
    await detailsPage('folder')
    await details.getByText(/不在還原點裡/).waitFor()
    await shot(page, 'folder')
    await details.getByRole('button', { name: '停止全部程式' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '停止全部程式' }).click()
    const until = Date.now() + 5000
    while (sleepers() > 0 && Date.now() < until) await page.waitForTimeout(100)
    assert(sleepers() === 0, `${sleepers()} still running`)
  })

  await step(page, '紀錄裡有跑過的指令和允許的網站，換圖示在「⋯」裡', async () => {
    await back()
    assert(!(await column.getByText('類型').count()), 'the first page says the kind')
    await column.getByRole('button', { name: '「新終端機」的動作' }).click()
    await page.getByRole('menuitem', { name: '換圖示' }).waitFor()
    await page.keyboard.press('Escape')
    await column.getByRole('button', { name: '修改紀錄' }).click()
    const history = page.getByRole('dialog', { name: /修改紀錄/ })
    await history.getByText(/執行 python3 areas\.py（完成/).waitFor()
    await history.getByText('允許指令連到 api.example.com').waitFor()
    await history.getByText('打開 shell').waitFor()
    assert((await history.getByRole('button', { name: /^撤銷/ }).count()) === 0, 'offers to undo a command')
    await shot(page, 'history')
    await history.getByRole('button', { name: '關閉' }).first().click()
    await history.waitFor({ state: 'detached' })
  })

  await leave()
}

async function others() {
  const at = await arrive(2, '別人、手機和重開')
  const { base, browser, step, ann, page, projectId, paneUrl, use, run, leave, tabs, nap } = at

  await step(page, '阿寶只有「使用」權限，看不到指令和輸出', async () => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
    const bob = await open(browser)
    await bob.page.goto(base + invite.path)
    await bob.page.locator('input[name="displayName"]').fill('阿寶')
    await bob.page.locator('input[name="password"]').fill('correct horse battery 8')
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
    await bob.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await call(page, 'members.add', { projectId, username: 'bob', role: 'use' })
    const { id } = await run(`echo 機密; ${nap}`, { waitSeconds: 0 })
    await bob.page.goto(paneUrl)
    await bob.page.getByText('有「開發」權限的成員才能看指令和輸出。').waitFor()
    await bob.page
      .getByText(/正在跑指令/)
      .first()
      .waitFor()
    const body = await bob.page.getByRole('main').innerText()
    for (const theirs of ['機密', 'sleep', 'areas.py']) assert(!body.includes(theirs), `sees「${theirs}」`)
    await shot(bob.page, 'others')
    await bob.context.close()
    await use('check_command', { id, stop: true })
  })

  await step(page, '手機深色：分頁可以滑動，用手指捲動輸出，特殊按鍵能用', async () => {
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    const m = phone.page
    // More than there are tabs for, so that there is an older one to go back to.
    for (const area of ['入口', '常設展', '特展', '兒童區', '書店', '倉庫']) await run(`echo ${area}`)
    await run('seq 1 200 | sed "s/$/ 號展品/"')
    await m.goto(paneUrl)
    await sees(m, '200 號展品')
    await checkNoOverflow(m, '.terminal-panel')
    await shot(m, 'mobile-dark')
    const box = await m.locator('.terminal-screen').boundingBox()
    assert(box, 'no screen')
    const at = { x: box.x + 100, y: box.y + 80 }
    await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
    for (let i = 1; i <= 10; i++) {
      await phone.cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: at.x, y: at.y + i * 25 }],
      })
    }
    await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await m.waitForTimeout(200)
    assert(!(await screenText(m)).includes('200 號展品'), 'a finger does not scroll it')
    await phone.context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await m.getByRole('button', { name: '複製輸出' }).tap()
    await m.locator('.aina-toast').getByText('已複製輸出').waitFor()
    const copied = await m.evaluate(() => navigator.clipboard.readText())
    assert(copied.startsWith('1 號展品\n2 號展品\n') && copied.endsWith('200 號展品'), `copied ${copied.length}`)
    await dismissToasts(m)
    await m.getByRole('button', { name: '詳細資訊', exact: true }).tap()
    const sheet = m.locator('#node-details')
    await sheet.locator('[data-row="folder"]').waitFor()
    await shot(m, 'mobile-details')
    await sheet.locator('[data-row="sites"]').tap()
    await sheet.locator('.panel-head[data-page="sites"]').waitFor()
    await checkNoOverflow(m, '#node-details')
    await shot(m, 'mobile-sites')
    await sheet.getByRole('button', { name: '回到詳細資訊' }).tap()
    assert(
      await sheet.locator('[data-row="sites"]').evaluate((el) => el === document.activeElement),
      'back does not return to the row that was pressed',
    )
    // An older command is shown on the screen, which the drawer lies over.
    await sheet.locator('[data-row="older"]').tap()
    await sheet.locator('.terminal-older button').last().tap()
    await sheet.waitFor({ state: 'detached' })
    await m.getByRole('button', { name: '開一個 shell' }).tap()
    await sees(m, '$')
    await m.locator('.terminal-screen').tap()
    await m.keyboard.type('ls -a')
    await phone.cdp.send('Input.insertText', { text: ' 手機' })
    await m.waitForTimeout(200)
    await m.getByRole('button', { name: 'Ctrl+C' }).tap()
    await sees(m, '手機\n~ $')
    const focused = await m.evaluate(() => document.activeElement?.className)
    assert(focused === 'xterm-helper-textarea', `the keyboard would close: ${focused}`)
    await m.getByRole('button', { name: '上', exact: true }).tap()
    await m.waitForTimeout(200)
    await shot(m, 'mobile-shell')
    for (const key of await m.locator('.terminal-keys button').all()) {
      const height = await pressableHeight(key)
      assert(height === undefined || height >= 40, `${await key.textContent()} is ${height}px to press`)
    }
    const icons = await checkIconsOpaque(m)
    assert(icons.length === 0, icons.join('; '))
    await phone.context.close()
  })

  await step(page, '伺服器重開後，開著的頁面自己連回來', async () => {
    await run('echo 重開之前')
    await tabs.getByRole('tab', { name: '重開之前' }).click()
    await sees(page, '重開之前')
    await at.stop()
    await page.getByText('連線中斷，正在重新連線…').first().waitFor()
    await at.start()
    await page.getByText('連線中斷，正在重新連線…').first().waitFor({ state: 'detached' })
    assert(!(await page.getByText('你不能再看這個終端機了').count()), 'turned away')
    await run('echo 重開之後')
    await tabs.getByRole('tab', { name: '重開之後' }).click()
    await sees(page, '重開之後')
  })

  await leave()
}

await Promise.all([commands(), asides(), others()])
finish()

/**
 * What only a real browser shows of the date and time fields. The gallery of @aina/ui under the policy apps
 * run in: the calendar by keyboard and mouse, a dialog and the edge of the window, a finger, forced colors,
 * and WebKit. Then a real server: an app an agent writes with DateInput, the database's date cell and filter,
 * and the time of an automation. Which day is which is in ui/src/date/day.test.ts. Firefox is not checked.
 *
 * Screenshots go to web/out/dates/, the chosen ones to docs/decisions/assets/dates-*.png.
 *
 *   VERIFY_PORT=4000 bun scripts/verify-dates.ts   (after build:web; WebKit from PLAYWRIGHT_BROWSERS_PATH)
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  type Browser,
  type BrowserContextOptions,
  chromium,
  type Frame,
  type Locator,
  type Page,
  webkit,
} from 'playwright'
import { build } from 'vite'
import { assert, call, checkIconsOpaque, removeSamples, setupLink, startServer, stopServer } from './harness'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'dates')
const ASSETS = join(REPO, 'docs/decisions/assets')
const PORT = Number(process.env.VERIFY_PORT ?? 3970)
const BASE = `http://localhost:${PORT}`
const PUBLISH = ['gallery-edge', 'database-cell', 'app-datetime', 'app-datetime-dark', 'app-phone']

const work = mkdtempSync(join(tmpdir(), 'aina-verify-dates-'))
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const problems: string[] = []
const expected = /status of 401|allow-scripts and allow-same-origin/
const steps: { step: string; ok: boolean; detail?: string }[] = []

async function open(browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    ...options,
  })
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'}`)
    })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !expected.test(m.text())) problems.push(m.text())
  })
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  return page
}

async function step(page: Page, name: string, fn: () => Promise<void>) {
  try {
    await fn()
    steps.push({ step: name, ok: true })
  } catch (e) {
    await page.screenshot({ path: join(OUT, `failure-${steps.length}.png`) }).catch(() => {})
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 600) })
  }
}

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(OUT, `${name}.png`), animations: 'disabled' })
}

async function until(what: string, ok: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await ok()) return
    await Bun.sleep(50)
  }
  throw new Error(`never: ${what}`)
}

/** The day that has the keyboard, as its accessible name. */
const focusedName = (at: Page | Frame) =>
  at.evaluate(() => {
    const el = document.activeElement
    return el?.getAttribute('aria-label') ?? el?.textContent ?? ''
  })
const has = async (at: Page | Frame, part: string) => {
  await until(`focus on ${part}`, async () => (await focusedName(at)).includes(part)).catch(async () => {
    throw new Error(`focus is on "${await focusedName(at)}", not ${part}`)
  })
}

const calendarIn = (at: Page | Frame) => at.getByRole('dialog', { name: '月曆' })
const day = (at: Locator, name: string) => at.getByRole('gridcell', { name: new RegExp(name) })
const opener = (field: Locator) => field.locator('xpath=..').getByRole('button', { name: '打開月曆' })
const month = async (popup: Locator) =>
  `${await popup.getByLabel('年份').inputValue()}-${await popup.getByLabel('月份').inputValue()}`

/** The time is in the part of its list that shows, not scrolled away. */
async function shown(option: Locator) {
  await until('the time in view', () =>
    option.evaluate((el) => {
      const [a, b] = [el.getBoundingClientRect(), el.closest('.aina-time-popup')?.getBoundingClientRect()]
      return Boolean(b && a.top >= b.top && a.bottom <= b.bottom)
    }),
  )
}

/** Nothing of the popup is outside the window or under something else. */
async function whole(popup: Locator, what: string) {
  await popup.page().waitForTimeout(350)
  const wrong = await popup.evaluate((el) => {
    const r = el.getBoundingClientRect()
    if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
      return `outside the window: ${r.left},${r.top} ${r.right},${r.bottom} of ${innerWidth}x${innerHeight}`
    for (const [x, y] of [
      [r.left + 8, r.top + 8],
      [r.right - 8, r.top + 8],
      [r.left + 8, r.bottom - 8],
      [r.right - 8, r.bottom - 8],
    ] as const)
      if (!el.contains(document.elementFromPoint(x, y))) return `covered at ${x},${y}`
    return ''
  })
  assert(!wrong, `${what}: ${wrong}`)
}

const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const policy =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'"

async function gallery(browser: Browser) {
  const dist = join(work, 'gallery')
  await build({
    configFile: join(REPO, 'ui/gallery/vite.config.ts'),
    logLevel: 'error',
    build: { outDir: dist, chunkSizeWarningLimit: 2000 },
  })
  const site = Bun.serve({
    port: PORT + 1,
    fetch(req) {
      const path = new URL(req.url).pathname
      const file = join(dist, path === '/' ? 'index.html' : path)
      if (!existsSync(file)) return new Response(null, { status: 404 })
      return new Response(readFileSync(file), {
        headers: {
          'content-type': types[extname(file)] ?? 'application/octet-stream',
          'content-security-policy': policy,
        },
      })
    },
  })
  const show = async (page: Page) => {
    // From another address: going to the same one with the same hash keeps the page and what was done to it.
    await page.goto('about:blank')
    await page.goto(`${site.url}#dates`)
    await page.getByRole('heading', { name: '日期欄位' }).waitFor()
  }
  const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
  const sent = async (page: Page) => {
    await page.getByRole('button', { name: '儲存' }).click()
    return JSON.parse((await page.locator('[data-sent]').textContent()) || '{}') as Record<string, string>
  }

  const page = await open(browser)
  const keys = page.keyboard
  await page.clock.setFixedTime(new Date('2026-12-23T10:00:00+08:00'))

  await step(page, '鍵盤：打開後在選中的那天，方向鍵、Home/End、Page、Enter，焦點回到按鈕', async () => {
    await show(page)
    const input = field(page, '有值')
    const trigger = opener(input)
    await trigger.focus()
    await keys.press('Enter')
    const popup = calendarIn(page)
    await has(page, '12月23日')
    assert((await month(popup)) === '2026-12', await month(popup))
    const week = (await popup.locator('th').allTextContents()).join('')
    assert(week === '一二三四五六日', `weekdays: ${week}`)
    const title = await popup
      .locator('select')
      .evaluateAll((all) => all.map((s) => (s as HTMLSelectElement).selectedOptions[0]?.textContent).join(' '))
    assert(title === '2026 年 12 月', title)
    await keys.press('ArrowRight')
    await has(page, '12月24日')
    await keys.press('ArrowDown')
    await has(page, '12月31日')
    await keys.press('ArrowRight')
    await has(page, '2027年1月1日')
    assert((await month(popup)) === '2027-1', `the month did not follow: ${await month(popup)}`)
    await keys.press('ArrowLeft')
    await keys.press('Home')
    await has(page, '12月28日')
    await keys.press('End')
    await has(page, '1月3日')
    await keys.press('PageUp')
    await has(page, '12月3日')
    await keys.press('PageDown')
    await has(page, '1月3日')
    await keys.press('Enter')
    await popup.waitFor({ state: 'hidden' })
    assert((await input.inputValue()) === '2027-01-03', await input.inputValue())
    await has(page, '打開月曆')
    assert((await sent(page)).day === '2027-01-03', 'the form did not send it')
    await trigger.click()
    await keys.press('Escape')
    await popup.waitFor({ state: 'hidden' })
    await has(page, '打開月曆')
  })

  await step(page, '從欄位按 Alt+下鍵也打開；選已經選的那天就關掉', async () => {
    await show(page)
    await field(page, '有值').focus()
    await keys.press('Alt+ArrowDown')
    await has(page, '12月23日')
    await keys.press('Enter')
    await calendarIn(page).waitFor({ state: 'hidden' })
    assert((await field(page, '有值').inputValue()) === '2026-12-23', 'the value changed')
  })

  await step(page, '跳年和月、今天、清除；必填不給清除', async () => {
    await show(page)
    const input = field(page, '沒選')
    await opener(input).click()
    const popup = calendarIn(page)
    await has(page, '12月23日')
    const year = popup.getByLabel('年份')
    await year.click()
    await until('the list of years', () => year.evaluate((e) => e.matches(':open')))
    await page.keyboard.press('Escape')
    await until('the list of years gone', () => year.evaluate((e) => !e.matches(':open')))
    await page.waitForTimeout(300)
    assert(await popup.isVisible(), 'Escape on the list of years closed the calendar too')
    await year.selectOption('2028')
    await popup.getByLabel('月份').selectOption('2')
    await day(popup, '2028年2月29日').click()
    assert((await input.inputValue()) === '2028-02-29', await input.inputValue())
    await opener(input).click()
    await popup.getByRole('button', { name: '今天' }).click()
    assert((await input.inputValue()) === '2026-12-23', await input.inputValue())
    await opener(input).click()
    await popup.getByRole('button', { name: '清除' }).click()
    assert((await input.inputValue()) === '', 'not cleared')
    await opener(field(page, '必填')).click()
    await popup.getByRole('button', { name: '今天' }).waitFor()
    assert((await popup.getByRole('button', { name: '清除' }).count()) === 0, 'a required date can be cleared')
  })

  await step(page, 'min 和 max 以外的不能選，停用和唯讀的打不開', async () => {
    await show(page)
    const input = field(page, '有範圍')
    await opener(input).click()
    const popup = calendarIn(page)
    assert((await month(popup)) === '2026-12' || (await month(popup)) === '2026-5', await month(popup))
    assert((await month(popup)) === '2026-5', `opens inside the range: ${await month(popup)}`)
    assert(await popup.getByRole('button', { name: '今天' }).isDisabled(), 'today is out of range')
    const late = day(popup, '2026年5月21日')
    assert((await late.getAttribute('aria-disabled')) === 'true', '5/21 can be chosen')
    await late.click({ force: true })
    assert((await input.inputValue()) === '', 'a day out of range was chosen')
    assert(await popup.getByRole('button', { name: '下個月' }).isDisabled(), 'can leave the range')
    await keys.press('Escape')
    for (const label of ['停用', '唯讀']) assert(await opener(field(page, label)).isDisabled(), `${label} opens`)
  })

  await step(page, '受控的照 React 走，重設回到原本的值，必填照原生驗證', async () => {
    await show(page)
    await opener(field(page, '受控')).click()
    await day(calendarIn(page), '2026年2月28日').click()
    await calendarIn(page).waitFor({ state: 'hidden' })
    await page.getByText('現在是 2026-02-28').waitFor()
    await opener(field(page, '沒選')).click()
    await calendarIn(page).getByRole('button', { name: '今天' }).click()
    assert((await sent(page)).empty === '2026-12-23', 'FormData')
    await page.getByRole('button', { name: '清掉' }).click()
    assert((await field(page, '沒選').inputValue()) === '', 'reset did not restore')
    const needed = field(page, '必填')
    await needed.fill('')
    assert(await needed.evaluate((el) => (el as HTMLInputElement).validity.valueMissing), 'not required')
    await needed.fill('2026-07-01')
    await needed.focus()
    assert((await needed.inputValue()) === '2026-07-01', 'typing is gone')
  })

  await step(page, '日期和時間：選天保留時間；時間清單和任何分鐘；日光節約那個時刻照寫', async () => {
    await show(page)
    const input = field(page, '日期和時間')
    await opener(input).click()
    const popup = calendarIn(page)
    await day(popup, '2026年3月9日').click()
    assert((await input.inputValue()) === '2026-03-09T02:30', await input.inputValue())
    const clock = popup.getByRole('textbox', { name: '時間' }).or(popup.locator('input[type="time"]'))
    await clock.fill('23:47')
    assert((await input.inputValue()) === '2026-03-09T23:47', await input.inputValue())
    await popup.getByRole('button', { name: '從清單選時間' }).click()
    const list = page.getByRole('listbox', { name: '時間' })
    await has(page, '23:30')
    await keys.press('ArrowUp')
    await keys.press('Enter')
    await list.waitFor({ state: 'hidden' })
    assert((await input.inputValue()) === '2026-03-09T23:00', await input.inputValue())
    await has(page, '從清單選時間')
    await popup.getByRole('button', { name: '從清單選時間' }).click()
    await keys.press('Escape')
    await list.waitFor({ state: 'hidden' })
    assert(await popup.isVisible(), 'Escape in the list closed the calendar too')
    await popup.getByRole('button', { name: '完成' }).click()
    await popup.waitFor({ state: 'hidden' })
    assert((await sent(page)).moment === '2026-03-09T23:00', 'the form did not send it')
    assert(
      Object.keys(await sent(page)).every((k) => k !== 'time'),
      'the popup put fields in the form',
    )
  })

  await step(page, '對話框裡不被裁掉，Escape 只關月曆；靠右邊和下緣會翻面', async () => {
    await show(page)
    await page.getByRole('button', { name: '選日期的對話框' }).click()
    const dialog = page.getByRole('dialog', { name: '改日期' })
    const input = dialog.getByLabel('哪一天', { exact: true })
    await opener(input).click()
    const popup = calendarIn(page)
    await whole(popup, 'in the dialog')
    await shot(page, 'gallery-dialog')
    await popup.getByRole('button', { name: '從清單選時間' }).click()
    await whole(page.locator('.aina-time-popup'), 'the times in the dialog')
    await shot(page, 'gallery-dialog-times')
    await keys.press('Escape')
    await keys.press('Escape')
    await popup.waitFor({ state: 'hidden' })
    assert(await dialog.isVisible(), 'Escape closed the dialog with it')
    await keys.press('Escape')
    await dialog.waitFor({ state: 'hidden' })

    const edge = field(page, '靠右邊')
    await edge.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await opener(edge).click()
    await whole(popup, 'at the right and bottom edge')
    const [a, b] = [await popup.boundingBox(), await edge.boundingBox()]
    assert(a && b && a.y + a.height <= b.y + 1, 'did not flip above')
    await shot(page, 'gallery-edge')
  })

  await step(page, '深色和高對比下的圖示是不透明的', async () => {
    for (const [name, media] of [
      ['dark', { colorScheme: 'dark' }],
      ['forced', { colorScheme: 'light', forcedColors: 'active' }],
    ] as const) {
      await page.emulateMedia(media)
      await show(page)
      await opener(field(page, '有值')).click()
      await has(page, '12月23日')
      await keys.press('ArrowRight')
      await shot(page, `gallery-open-${name}`)
      const bad = await checkIconsOpaque(page)
      assert(!bad.length, bad.join())
      await keys.press('Escape')
    }
  })
  await page.context().close()

  const phone = await open(browser, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
  })
  await step(phone, '手指：欄位看起來一樣，按下去是系統自己的輪盤，沒有我們的按鈕', async () => {
    await show(phone)
    assert((await phone.getByRole('button', { name: '打開月曆' }).count()) === 0, 'our button is there')
    const taken = await field(phone, '有值').evaluate(
      (el) => !el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })),
    )
    assert(!taken, 'the tap is taken from the system picker')
    const box = await field(phone, '有值').boundingBox()
    assert(box && box.height >= 42, `${box?.height}px`)
    await shot(phone, 'gallery-phone')
  })
  await phone.context().close()
  await site.stop(true)
  return site
}

/** Safari's engine drives the same button and lists. Firefox is not checked. */
async function inWebKit() {
  const site = Bun.serve({
    port: PORT + 2,
    fetch(req) {
      const path = new URL(req.url).pathname
      const file = join(work, 'gallery', path === '/' ? 'index.html' : path)
      if (!existsSync(file)) return new Response(null, { status: 404 })
      return new Response(readFileSync(file), {
        headers: { 'content-type': types[extname(file)] ?? 'application/octet-stream' },
      })
    },
  })
  const browser = await webkit.launch()
  try {
    const page = await open(browser)
    await step(page, 'WebKit：我們的按鈕打開月曆，選得到日期和時間', async () => {
      await page.goto(`${site.url}#dates`)
      const input = page.getByLabel('日期和時間', { exact: true })
      await input.locator('xpath=..').getByRole('button', { name: '打開月曆' }).click()
      const popup = calendarIn(page)
      await day(popup, '2026年3月9日').click()
      await popup.getByRole('button', { name: '從清單選時間' }).click()
      await page.getByRole('option', { name: '03:00' }).click()
      assert((await input.inputValue()) === '2026-03-09T03:00', await input.inputValue())
      await shot(page, 'webkit')
    })
  } finally {
    await browser.close()
    await site.stop(true)
  }
}

const gitEnv = {
  PATH: process.env.PATH ?? '',
  HOME: work,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Rakazo',
  GIT_AUTHOR_EMAIL: 'agent@example.test',
  GIT_COMMITTER_NAME: 'Rakazo',
  GIT_COMMITTER_EMAIL: 'agent@example.test',
}
const git = async (cwd: string, ...args: string[]) => {
  const proc = Bun.spawn(['git', ...args], { cwd, env: gitEnv, stdout: 'pipe', stderr: 'pipe' })
  const said = (await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])).join('')
  assert((await proc.exited) === 0, `git ${args[0]}: ${said}`)
  return said
}

/** What an agent would write: each way of using a date field that apps already have. */
const app = `import { Button, DateInput, Field, Form, Page, Stack } from '@aina/ui'
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

function Trip() {
  const [from, setFrom] = useState('2026-04-01')
  const [sent, setSent] = useState('')
  const at = useRef<HTMLInputElement>(null)
  return (
    <Page title="訂行程">
      <Form onSubmit={(data) => setSent(JSON.stringify(Object.fromEntries(data)))}>
        <Stack>
          <Field label="出發">
            <DateInput name="from" required value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
          </Field>
          <Field label="回程">
            <DateInput name="to" min={from} />
          </Field>
          <Field label="集合">
            <DateInput ref={at} name="meet" time defaultValue="2026-04-01T07:45" />
          </Field>
          <label>
            訂位
            <DateInput name="booked" />
          </label>
          <Button type="submit" variant="primary">送出</Button>
        </Stack>
      </Form>
      <p role="status">{sent}</p>
      <p data-state="">{from} {at.current?.type}</p>
    </Page>
  )
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<Trip />)
`
type Overview = {
  repo: string
  folder: string
  latest: unknown
  live: { url: string } | null
  versions: { buildId: string }[]
}

async function platform(browser: Browser) {
  const server = startServer(join(work, 'data'), PORT, {})
  try {
    const setup = await setupLink(server)
    const page = await open(browser)
    const keys = page.keyboard
    let projectId = ''
    let node = ''
    const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
    const create = async (kind: string, title: string) =>
      (
        await call<{ id: string }>(page, 'tree.create_node', {
          projectId,
          basis: await basis(),
          parentId: null,
          kind,
          title,
        })
      ).id
    const overview = () => call<Overview>(page, 'apps.get', { projectId, nodeId: node })
    let url = ''

    await step(page, '真的平台：AI 夥伴寫的 APP 建置、上線', async () => {
      await page.goto(setup)
      await page.locator('input[name="username"]').fill('ann')
      await page.locator('input[name="displayName"]').fill('小安')
      await page.getByRole('button', { name: '建立並登入' }).click()
      await removeSamples(page)
      await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
      projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
      node = await create('app', '訂行程')
      await until('the first build', async () => Boolean((await overview()).latest))
      const agent = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo', canCreateProjects: false })
      await call(page, 'agents.set_grant', { agentId: agent.id, projectId, role: 'develop' })
      const { token, mcpUrl } = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', {
        agentId: agent.id,
        name: null,
        projects: [projectId],
        expiresAt: null,
      })
      const client = new Client({ name: 'aina-verify', version: '1.0.0' })
      await client.connect(
        new StreamableHTTPClientTransport(new URL(mcpUrl), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      )
      const got = (await client.callTool({ name: 'get_app', arguments: { projectId, nodeId: node } })) as {
        content: { text: string }[]
      }
      await client.close()
      const { value } = JSON.parse(got.content.map((c) => c.text).join('')) as { value: Overview }
      const clone = join(work, 'clone')
      await git(work, 'clone', '-q', value.repo.replace('://', `://agent:${token}@`), clone)

      writeFileSync(join(clone, value.folder, 'src/main.tsx'), app)
      await git(clone, 'commit', '-qam', '訂行程')
      const said = await git(clone, 'push', 'origin', 'main')
      assert(said.includes('建置成功'), said)
      const { versions } = await overview()
      await call(page, 'apps.publish', { projectId, nodeId: node, basis: await basis(), buildId: versions[0]?.buildId })
      const { live } = await overview()
      assert(live, 'not live')
      url = live.url
    })

    const enter = async (options: BrowserContextOptions) => {
      const visitor = await open(browser, { ...options, storageState: await page.context().storageState() })
      await visitor.goto(url)
      const frame = await (await visitor.waitForSelector('iframe.app-alone')).contentFrame()
      assert(frame, 'no app in the frame')
      await frame.getByRole('heading', { name: '訂行程' }).waitFor()
      return { visitor, frame }
    }

    await step(page, '在上線的 APP 裡選日期、送出表單，值都對', async () => {
      const { visitor, frame } = await enter({})
      const pickOn = async (label: RegExp | string, name: string) => {
        const input = frame.getByLabel(label, { exact: typeof label === 'string' })
        await input.locator('xpath=..').getByRole('button', { name: '打開月曆' }).click()
        await day(calendarIn(frame), name).click()
        return input
      }
      const from = frame.getByLabel('出發', { exact: true })
      await from.locator('xpath=..').getByRole('button', { name: '打開月曆' }).click()
      assert((await calendarIn(frame).getByRole('button', { name: '清除' }).count()) === 0, 'required')
      await day(calendarIn(frame), '2026年4月10日').click()
      await calendarIn(frame).waitFor({ state: 'hidden' })
      await frame.locator('[data-state]', { hasText: '2026-04-10' }).waitFor()
      const back = frame.getByLabel('回程', { exact: true })
      await back.locator('xpath=..').getByRole('button', { name: '打開月曆' }).click()
      await calendarIn(frame).getByLabel('年份').selectOption('2026')
      await calendarIn(frame).getByLabel('月份').selectOption('4')
      assert((await day(calendarIn(frame), '2026年4月9日').getAttribute('aria-disabled')) === 'true', 'before 出發')
      await day(calendarIn(frame), '2026年4月12日').click()
      await calendarIn(frame).waitFor({ state: 'hidden' })
      await pickOn('集合', '2026年4月10日')
      await shot(visitor, 'app-datetime')
      await whole(calendarIn(frame), 'in the app frame')
      await calendarIn(frame).getByRole('button', { name: '完成' }).click()
      await calendarIn(frame).waitFor({ state: 'hidden' })
      const booked = frame.getByLabel(/訂位/).first()
      await booked.locator('xpath=..').getByRole('button', { name: '打開月曆' }).click()
      await calendarIn(frame).getByRole('button', { name: '今天' }).click()
      await shot(visitor, 'app-date')
      await frame.getByRole('button', { name: '送出' }).click()
      const said = JSON.parse((await frame.getByRole('status').filter({ hasText: '{' }).textContent()) ?? '{}')
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(new Date())
      assert(
        JSON.stringify(said) ===
          JSON.stringify({ from: '2026-04-10', to: '2026-04-12', meet: '2026-04-10T07:45', booked: today }),
        JSON.stringify(said),
      )
      await visitor.context().close()
    })

    await step(page, '上線的 APP：深色和手機', async () => {
      const dark = await enter({ colorScheme: 'dark' })
      const meet = dark.frame.getByLabel('集合', { exact: true })
      await meet.locator('xpath=..').getByRole('button', { name: '打開月曆' }).click()
      await dark.frame.getByRole('button', { name: '從清單選時間' }).click()
      await shot(dark.visitor, 'app-datetime-dark')
      await dark.visitor.context().close()
      const phone = await enter({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        colorScheme: 'light',
      })
      assert((await phone.frame.getByRole('button', { name: '打開月曆' }).count()) === 0, 'our button on touch')
      await shot(phone.visitor, 'app-phone')
      await phone.visitor.context().close()
    })

    await step(page, '資料庫：日期格跳年月、時間清單、Esc 只關清單；日期篩選', async () => {
      const table = await create('database', '景點清單')
      await call(page, 'database.write_rows', {
        projectId,
        nodeId: table,
        basis: await basis(),
        rows: [{ cells: { 名稱: '清水寺', 日期: '2026-04-01T09:30' } }, { cells: { 名稱: '嵐山' } }],
        addOptions: true,
      }).catch(async () => {
        await call(page, 'database.change_schema', {
          projectId,
          nodeId: table,
          basis: await basis(),
          ops: [{ op: 'add', name: '日期', type: 'date' }],
        })
        await call(page, 'database.write_rows', {
          projectId,
          nodeId: table,
          basis: await basis(),
          rows: [{ cells: { 名稱: '清水寺', 日期: '2026-04-01T09:30' } }, { cells: { 名稱: '嵐山' } }],
          addOptions: true,
        })
      })
      await page.goto(`${BASE}/p/${projectId}/n/${table}`)
      const grid = page.getByRole('grid', { name: '資料表格' })
      await grid.waitFor()
      const first = grid.getByRole('gridcell', { name: /2026\/4\/1/ })
      await first.click()
      const panel = page.locator('.db-editor')
      await panel.getByRole('gridcell', { name: /2026年4月1日/ }).waitFor()
      await shot(page, 'database-cell')
      await panel.getByRole('button', { name: '從清單選時間' }).click()
      await shown(page.getByRole('option', { name: '09:30' }))
      assert((await page.getByRole('option', { name: '09:30' }).getAttribute('aria-selected')) === 'true', 'not marked')
      await shot(page, 'database-cell-times')
      await keys.press('Escape')
      await page.getByRole('listbox', { name: '時間' }).waitFor({ state: 'hidden' })
      assert(await panel.isVisible(), 'Escape in the list closed the cell editor')
      await panel.getByRole('button', { name: '從清單選時間' }).click()
      await page.getByRole('option', { name: '13:30' }).click()
      assert(await panel.isVisible(), 'picking a time closed the cell editor')
      await panel.getByLabel('年份').selectOption('2027')
      assert(await panel.isVisible(), 'jumping a year closed the cell editor')
      await panel.getByLabel('月份').selectOption('1')
      await panel.getByRole('gridcell', { name: /2027年1月5日/ }).click()
      await panel.getByRole('button', { name: '完成' }).click()
      await until('the date in the cell', async () => /2027\/1\/5.*13:30/.test((await grid.textContent()) ?? ''))

      await page.getByRole('button', { name: /^篩選/ }).click()
      await page.getByRole('button', { name: '新增條件' }).click()
      await page.getByLabel('欄位', { exact: true }).selectOption({ label: '日期' })
      const value = page.getByLabel('值', { exact: true })
      await value.locator('xpath=..').getByRole('button', { name: '打開月曆' }).click()
      await calendarIn(page).getByRole('button', { name: '今天' }).waitFor()
      await whole(calendarIn(page), 'from the filter panel')
      await shot(page, 'database-filter')
      await calendarIn(page).getByLabel('年份').selectOption('2027')
      await calendarIn(page).getByLabel('月份').selectOption('1')
      await day(calendarIn(page), '2027年1月5日').click()
      await calendarIn(page).waitFor({ state: 'hidden' })
      assert((await value.inputValue()) === '2027-01-05', await value.inputValue())
    })

    await step(page, '自動化的時間：打字或從清單選', async () => {
      await page.goto(`${BASE}/p/${projectId}`)
      const main = page.getByRole('main')
      await main.getByRole('button', { name: '「京都旅行」的動作' }).click()
      await page.getByRole('menuitem', { name: '自動化' }).click()
      await main.getByRole('button', { name: '新增', exact: true }).click()
      await main.getByLabel('時間', { exact: true }).fill('07:05')
      await main.getByText(/接下來：.*07:05/).waitFor()
      await main.getByRole('button', { name: '從清單選時間' }).click()
      await shown(page.getByRole('option', { name: '07:00' }))
      await shot(page, 'automation-times')
      await page.getByRole('option', { name: '18:30' }).click()
      await main.getByText(/接下來：.*18:30/).waitFor()
    })

    await page.context().close()
  } finally {
    await stopServer(server)
  }
}

const browser = await chromium.launch()
try {
  await gallery(browser)
  await inWebKit()
  await platform(browser)
} finally {
  await browser.close()
  rmSync(work, { recursive: true, force: true })
}
for (const s of steps) console.log(`${s.ok ? 'ok  ' : 'FAIL'} ${s.step}${s.detail ? `\n     ${s.detail}` : ''}`)
if (problems.length) console.log(`\nconsole:\n${[...new Set(problems)].join('\n')}`)
const failed = steps.some((s) => !s.ok) || problems.length > 0
if (!failed) for (const name of PUBLISH) copyFileSync(join(OUT, `${name}.png`), join(ASSETS, `dates-${name}.png`))
process.exit(failed ? 1 : 0)

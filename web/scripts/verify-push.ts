/**
 * Notifications (decision 72), in Chromium against a real server: the settings page turns this device on and
 * off and lists the devices, the real service worker shows what arrives and a press on it opens the right
 * screen in the tab that is there, also after logging in. The pages apps are on are not the worker's. A
 * rebuilt worker takes over. The browser's subscription is stood in for and no push service is reached, so
 * the way from the server to a phone is in the server's tests, and a real phone in neither.
 *
 *   bun run --cwd web verify push     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-push.ts    when the default port is taken
 */
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type BrowserContext, chromium, type Page } from 'playwright'
import {
  assert,
  atRest,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  createScript,
  dismissToasts,
  setupLink,
  startServer,
  stopServer,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3901)
const origin = `http://localhost:${PORT}`

const { step, open, openTab, shot, finish } = createScript({
  name: 'push',
  // Asked who is there before anyone is, and a test sent to a name that never resolves.
  expected: /401|Unauthorized/i,
  pictures: {
    settings: 'push-settings',
    'settings-mobile': 'push-settings-mobile',
    'iphone-first': 'push-iphone-first',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-push-'))
// The push services are named the HTTPS address. This browser uses the other one, which is secure enough for it.
const server = startServer(join(work, 'data'), PORT, {
  AINA_TERMINAL: 'off',
  AINA_ORIGIN: `${origin},https://aina.example.com`,
})
const built = new URL('../dist/push-sw.js', import.meta.url).pathname
const builtWas = readFileSync(built, 'utf8')

/**
 * In place of the browser's push service, which a headless browser has none of, and which this may not
 * reach: the keys are the standard's example, and the address is under a name that never resolves. The page's
 * storage holds what it is subscribed with, so that a step can change it as a browser does by itself.
 */
const standIn = (context: BrowserContext) =>
  context.addInitScript(() => {
    const p256dh = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'
    const made = () => {
      const key = localStorage.getItem('stand-in-key')
      if (key === null) return null
      const endpoint = `https://push.invalid/send/${localStorage.getItem('stand-in-id') ?? 1}`
      return {
        endpoint,
        options: { applicationServerKey: Uint8Array.from(key.split(','), Number).buffer },
        toJSON: () => ({ endpoint, keys: { p256dh, auth: 'BTBZMqHH6r4Tts7J_aSIgg' } }),
        unsubscribe: async () => {
          localStorage.removeItem('stand-in-key')
          return true
        },
      }
    }
    if (!('PushManager' in window)) return
    Object.assign(PushManager.prototype, {
      getSubscription: async () => made(),
      subscribe: async (options: { applicationServerKey: Uint8Array }) => {
        if (localStorage.getItem('stand-in-refuses')) throw new DOMException('no', 'AbortError')
        localStorage.setItem('stand-in-key', options.applicationServerKey.join())
        return made()
      },
    })
  })

const chrome = await chromium.launch({ channel: 'chromium' })
type Shown = { title: string; body?: string; url?: string }
/** What the worker's own global has that a page's does not, and what this leaves there. */
type WorkerScope = {
  __shown?: { title: string; options?: { body?: string; data: { url?: string } } }[]
  __wrapped?: boolean
  /** Whether it takes no options at all, as an older browser might some of them. */
  __strict?: boolean
  registration: { showNotification(title: string, options?: unknown): Promise<void> }
  clients: { openWindow(url: string): Promise<null> }
  WindowClient: { prototype: { focus(): Promise<unknown> } }
  dispatchEvent(e: Event): boolean
}

const workerOf = async (context: BrowserContext) =>
  context.serviceWorkers().find((w) => w.url().endsWith('/push-sw.js')) ?? context.waitForEvent('serviceworker')

/**
 * What the worker asked the system to show, newest last. A headless browser keeps its own list of
 * notifications by what the system says it displays, so the list is not what to ask.
 */
const shown = async (context: BrowserContext): Promise<Shown[]> =>
  (await workerOf(context)).evaluate(() =>
    ((self as unknown as WorkerScope).__shown ?? []).map((n) => ({
      title: n.title,
      body: n.options?.body,
      url: n.options?.data.url,
    })),
  )

/** What arrives for the worker, as if a push service had brought it, and what it then shows. */
const deliver = (page: Page, message: { body: string; url: string; tag: string }): Promise<Shown> =>
  deliverText(page, JSON.stringify({ title: 'Aina', ...message }))
async function deliverText(page: Page, data: string): Promise<Shown> {
  const worker = await workerOf(page.context())
  await worker.evaluate(() => {
    const scope = self as unknown as WorkerScope
    scope.__shown = []
    if (scope.__wrapped) return
    scope.__wrapped = true
    const show = scope.registration.showNotification.bind(scope.registration)
    scope.registration.showNotification = async (title, options) => {
      if (scope.__strict && options) throw new TypeError('an option is not known')
      // The real one first, so that options a browser refuses fail here.
      await show(title, options)
      scope.__shown?.push({ title, options: options as { body: string; data: { url: string } } | undefined })
    }
  })
  const cdp = await page.context().newCDPSession(page)
  const registration = new Promise<string>((done) => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const found = registrations.find((r) => r.scopeURL === `${origin}/push/` && !r.isDeleted)
      if (found) done(found.registrationId)
    })
  })
  await cdp.send('ServiceWorker.enable')
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin,
    registrationId: await registration,
    data,
  })
  for (const end = Date.now() + 10_000; Date.now() < end; await page.waitForTimeout(100)) {
    const [first] = await shown(page.context())
    if (first) return first
  }
  throw new Error('no notification was shown')
}

/**
 * Presses the one shown last. The press is made up inside the worker, so what only a real one may do,
 * bringing a window to the front and opening one, is noted down and not done.
 */
async function press(context: BrowserContext): Promise<{ opened: string[] }> {
  const worker = await workerOf(context)
  return worker.evaluate(async () => {
    const scope = self as unknown as WorkerScope
    const opened: string[] = []
    scope.clients.openWindow = async (url) => {
      opened.push(url)
      return null
    }
    scope.WindowClient.prototype.focus = async function () {
      return this
    }
    const last = scope.__shown?.at(-1)?.options
    if (!last) throw new Error('there is no notification to press')
    let work: Promise<unknown> = Promise.resolve()
    const event = Object.assign(new Event('notificationclick'), {
      notification: { data: last.data, close: () => {} },
      waitUntil: (p: Promise<unknown>) => {
        work = p
      },
    })
    // An event's own waitUntil refuses one that was made up.
    Object.defineProperty(event, 'waitUntil', {
      value: (p: Promise<unknown>) => {
        work = p
      },
    })
    scope.dispatchEvent(event)
    await work
    return { opened }
  })
}
/** Arrives, is shown, and is pressed. */
async function arriveAndPress(page: Page, url: string, body = '有一件事等你核准') {
  const first = await deliver(page, { body, url, tag: 'verify' })
  assert(first.title === 'Aina' && first.body === body, `the notification says ${JSON.stringify(first)}`)
  return press(page.context())
}

const row = (page: Page) => page.getByRole('switch', { name: '在這台裝置通知我' })
const settingsAt = async (page: Page) => {
  await page.goto(`${origin}/settings/notifications`)
  await page.getByRole('switch', { name: '自動化失敗' }).waitFor()
}
const password = 'verify-only-password-1'

const context = await chrome.newContext({
  viewport: { width: 1360, height: 860 },
  locale: 'zh-TW',
  timezoneId: 'Asia/Taipei',
  colorScheme: 'light',
})
await context.grantPermissions(['notifications'], { origin })
await standIn(context)
try {
  const page = await openTab(context)
  let project = ''
  let app = { nodeId: '', projectId: '' }

  await step(page, 'this device is turned on, listed, and the kinds stay as set', async () => {
    await page.goto(await setupLink(server))
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await page.waitForURL(/\/p\/[^/]+\/n\//, { timeout: 30_000 })
    await call(page, 'account.set_password', { newPassword: password })
    await settingsAt(page)
    assert(!(await row(page).isChecked()), 'on before anyone turned it on')
    await page.getByText('還沒有任何裝置開啟通知。').waitFor()
    await page.getByText('Apple、Google、Mozilla 或 Microsoft').waitFor()
    await row(page).click()
    await page.getByRole('button', { name: /^傳一則給 .+ 試試看$/ }).waitFor()
    assert(await row(page).isChecked(), 'the switch did not stay on')
    await page.getByRole('switch', { name: 'AI 夥伴需要我幫忙' }).click()
    await page.reload()
    await row(page).waitFor()
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[role=switch]')?.checked)
    assert(!(await page.getByRole('switch', { name: 'AI 夥伴需要我幫忙' }).isChecked()), 'the kind came back on')
    await checkNoOverflow(page, '[role=dialog]')
    const faint = await checkIconsOpaque(page)
    assert(faint.length === 0, faint.join('; '))
    await atRest(page.getByRole('dialog'))
    await shot(page, 'settings')
  })

  await step(page, 'a test that cannot be delivered is said so, here and in the list', async () => {
    await page.getByRole('button', { name: /^傳一則給/ }).click()
    await page.getByText('上次沒送到：連不上通知服務', { exact: false }).first().waitFor()
    await dismissToasts(page)
  })

  await step(
    page,
    'a subscription the browser changed or lost is put right when Aina is opened, once a tab',
    async () => {
      const renewed: string[] = []
      page.on('request', (r) => {
        if (r.url().endsWith('/account.push_renew')) renewed.push((r.postDataJSON() as { endpoint: string }).endpoint)
      })
      const opened = async (change: () => void) => {
        renewed.length = 0
        await page.evaluate(change)
        await page.goto(`${origin}/`)
        await page.waitForURL(/\/p\//)
        for (const end = Date.now() + 5_000; !renewed.length && Date.now() < end; ) await page.waitForTimeout(50)
        await page.getByRole('link', { name: '行事曆' }).first().click()
        await page.goBack()
        await page.waitForTimeout(200)
        return renewed.map((e) => e.split('/').at(-1)).join()
      }
      assert((await opened(() => localStorage.setItem('stand-in-id', '2'))) === '2', `renewed ${renewed.join()}`)
      assert((await opened(() => localStorage.removeItem('stand-in-key'))) === '2', `renewed ${renewed.join()}`)
      await settingsAt(page)
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[role=switch]')?.checked)
      await page.evaluate(() => {
        localStorage.removeItem('stand-in-key')
        localStorage.setItem('stand-in-refuses', 'yes')
      })
      await settingsAt(page)
      assert(!(await row(page).isChecked()), 'on although the browser has no subscription')
      await page.evaluate(() => localStorage.removeItem('stand-in-refuses'))
      await settingsAt(page)
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[role=switch]')?.checked)
    },
  )

  await step(page, 'a changed subscription is sent on by the worker, when the browser says which it is', async () => {
    const sent = await (await workerOf(context)).evaluate(async () => {
      const asked: string[] = []
      const { fetch } = self
      const heard = async (url: unknown, init?: { body?: unknown }) => {
        asked.push(`${url} ${(JSON.parse(String(init?.body)) as { endpoint: string }).endpoint}`)
        return new Response()
      }
      self.fetch = Object.assign(heard, { preconnect: fetch.preconnect })
      for (const newSubscription of [null, { endpoint: 'https://push.invalid/3', getKey: () => new ArrayBuffer(1) }]) {
        let work: unknown
        const event = new Event('pushsubscriptionchange')
        for (const [name, value] of Object.entries({
          ...{ oldSubscription: null, newSubscription },
          waitUntil: (p: unknown) => {
            work = p
          },
        })) {
          Object.defineProperty(event, name, { value })
        }
        self.dispatchEvent(event)
        await work
      }
      self.fetch = fetch
      return asked
    })
    assert(sent.join() === '/api/actions/account.push_renew https://push.invalid/3', `sent ${sent.join()}`)
  })

  await step(page, 'without an HTTPS address the page says to have one first', async () => {
    const set = (origins: string | null) =>
      call<{ saved: boolean }>(page, 'admin.update_server_settings', { changes: { origins } })
    assert((await set(origin)).saved, 'the address was not saved')
    await settingsAt(page)
    await page.getByText('這台 Aina 還沒有 HTTPS 的網址', { exact: false }).waitFor()
    assert(await row(page).isDisabled(), 'it can be switched on without an HTTPS address')
    await set(null)
  })

  await step(page, 'whatever arrives is shown, and without the options a browser does not take', async () => {
    for (const data of ['null', '5', '[]', '"words"', '{', '', '{"title":5,"body":{},"tag":[1],"url":7}']) {
      const { title, body } = await deliverText(page, data)
      assert(title === 'Aina' && !body, `${data || 'nothing'} is shown as ${title} ${body}`)
    }
    const strict = async (on: boolean) =>
      (await workerOf(context)).evaluate((s) => {
        ;(self as unknown as WorkerScope).__strict = s
      }, on)
    await strict(true)
    const bare = await deliver(page, { body: '有一件事等你核准', url: '/', tag: 'verify' })
    assert(bare.title === 'Aina' && bare.body === undefined, 'nothing was shown when the options were refused')
    await strict(false)
  })

  await step(page, 'on a phone the page fits', async () => {
    const phone = await open(chrome, { mobile: true, state: await context.storageState() })
    await phone.context.grantPermissions(['notifications'], { origin })
    await standIn(phone.context)
    await settingsAt(phone.page)
    await checkNoOverflow(phone.page, '[role=dialog]')
    await atRest(phone.page.getByRole('dialog'))
    await shot(phone.page, 'settings-mobile')
    await phone.context.close()
  })

  await step(
    page,
    'an iPhone is told to add Aina to the home screen first, a blocked browser how to allow',
    async () => {
      const phone = await open(chrome, { mobile: true, state: await context.storageState() })
      await phone.context.addInitScript(() => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)',
        })
      })
      await settingsAt(phone.page)
      await phone.page.getByText('要先把 Aina 加到主畫面', { exact: false }).waitFor()
      assert(await row(phone.page).isDisabled(), 'an iPhone without the app can switch it on')
      await atRest(phone.page.getByRole('dialog'))
      await shot(phone.page, 'iphone-first')
      await phone.context.close()

      const blocked = await open(chrome, { state: await context.storageState() })
      await blocked.context.addInitScript(() => {
        Object.defineProperty(Notification, 'permission', { get: () => 'denied' })
      })
      await settingsAt(blocked.page)
      await blocked.page.getByText('通知被擋住了', { exact: false }).waitFor()
      assert(await row(blocked.page).isDisabled(), 'a blocked browser can switch it on')
      await blocked.context.close()
    },
  )

  await step(page, 'a press takes the tab that is there to the screen, without loading it again', async () => {
    const { projects } = await call<{ projects: { id: string; name: string }[] }>(page, 'projects.list', {})
    project = projects.find((p) => p.name === '北海道旅遊')?.id ?? ''
    const saved = await call<{ id: string }>(page, 'automation.save', {
      projectId: project,
      name: '每天回報',
      source: { kind: 'webhook' },
      action: { kind: 'call', method: 'POST', url: 'https://report.invalid/in' },
    })
    const triggerId = saved.id
    await page.goto(`${origin}/p/${project}`)
    await page.evaluate(() => Object.assign(window, { stayed: true }))
    const { opened } = await arriveAndPress(page, `/p/${project}/automation?show=${triggerId}`, '有自動化失敗了')
    await page.waitForURL(`${origin}/p/${project}/automation`)
    await page.locator('#automation-details').getByText('每天回報').first().waitFor()
    assert(opened.length === 0, `opened another window: ${opened.join()}`)
    assert(await page.evaluate(() => 'stayed' in window), 'the page was loaded again')
  })

  await step(page, 'to the tab of the browser it is about', async () => {
    const { tree, basis } = await call<{ tree: { id: string; kind: string }[]; basis: number }>(page, 'projects.get', {
      projectId: project,
    })
    let node = tree.find((n) => n.kind === 'browser')?.id
    if (!node) {
      await call(page, 'tree.create_node', {
        ...{ projectId: project, basis, parentId: null, kind: 'browser', title: '訂位' },
      })
      const after = await call<{ tree: { id: string; kind: string }[] }>(page, 'projects.get', { projectId: project })
      node = after.tree.find((n) => n.kind === 'browser')?.id
    }
    const first = await call<{ tab: string }>(page, 'browser.visit', { projectId: project, tab: null, url: null })
    await call(page, 'browser.visit', { projectId: project, tab: null, url: null })
    await page.goto(`${origin}/p/${project}`)
    await arriveAndPress(page, `/p/${project}/n/${node}?show=${first.tab}`)
    await page.waitForURL(`${origin}/p/${project}/n/${node}`)
    await page.locator('.browser-tab').nth(1).waitFor()
    await page.locator('.browser-tab').first().and(page.locator('[data-shown]')).waitFor()
  })

  await step(page, 'with no tab to take, a window is opened; a page that is gone is no error page', async () => {
    await page.goto(`${origin}/healthz`)
    const other = await openTab(context)
    await other.goto(`${origin}/p/${project}`)
    await deliver(other, { body: '有 APP 更新上線了', url: `/p/${project}/automation?show=trg_gone`, tag: 'verify' })
    await other.goto(`${origin}/healthz`)
    const { opened } = await press(context)
    assert(opened.join() === `/p/${project}/automation?show=trg_gone`, `opened ${opened.join() || 'nothing'}`)
    await other.goto(`${origin}${opened[0]}`)
    await other.getByRole('list', { name: '自動化' }).waitFor()
    await other.close()
  })

  await step(page, 'signed out, the press leads to the login and then to the screen', async () => {
    await page.goto(`${origin}/p/${project}`)
    await call(page, 'account.logout', {})
    await page.goto(`${origin}/`)
    await page.locator('input[name="username"]').waitFor()
    await arriveAndPress(page, `/p/${project}/automation`)
    await page.waitForURL(`${origin}/p/${project}/automation`)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="password"]').fill(password)
    await page.locator('input[name="password"]').press('Enter')
    await page.getByRole('list', { name: '自動化' }).waitFor()
    // Logging out ended this device's notifications.
    await settingsAt(page)
    assert(!(await row(page).isChecked()), 'still on after logging out')
    await row(page).click()
    await page.getByRole('button', { name: /^移除 / }).click()
    await page.getByText('還沒有任何裝置開啟通知。').waitFor()
    assert(!(await row(page).isChecked()), 'on after its device was removed')
    await dismissToasts(page)
  })

  await step(page, 'the pages of apps are not the worker’s and cannot reach it', async () => {
    const { projects } = await call<{ projects: { id: string }[] }>(page, 'projects.list', {})
    for (const { id } of projects) {
      const { tree } = await call<{ tree: { id: string; kind: string }[] }>(page, 'projects.get', { projectId: id })
      const found = tree.find((n) => n.kind === 'app')
      if (found) app = { projectId: id, nodeId: found.id }
    }
    await page.goto(`${origin}/p/${app.projectId}/n/${app.nodeId}`)
    // The sample's app is built and not yet live.
    await page.getByRole('button', { name: /^把第 \d+ 版上線$/ }).click()
    await page
      .getByRole('alertdialog')
      .or(page.getByRole('dialog'))
      .getByRole('button', { name: '上線', exact: true })
      .click()
    await page.frameLocator('iframe').locator('#root > *').first().waitFor({ timeout: 60_000 })
    const inside = page.frames().find((f) => new URL(f.url()).pathname.startsWith('/app/'))
    assert(inside, 'no frame of the app')
    const reach = await inside.evaluate(async () => {
      const tried: string[] = []
      for (const work of [
        () => navigator.serviceWorker.register('/push-sw.js', { scope: '/push/' }),
        () => navigator.serviceWorker.getRegistration('/push/'),
      ]) {
        tried.push(
          await Promise.resolve()
            .then(work)
            .then(
              () => 'reached',
              (e: Error) => e.name,
            ),
        )
      }
      return tried.join()
    })
    assert(!reach.includes('reached'), `the app's page reached the worker: ${reach}`)
    assert(await page.evaluate(() => navigator.serviceWorker.controller === null), 'a page is controlled')
  })

  await step(page, 'a rebuilt worker takes over, with a tab left open and on the next one', async () => {
    appendFileSync(built, "\nself.rebuilt = 'yes'\n")
    const rebuilt = async () => {
      for (const end = Date.now() + 10_000; Date.now() < end; await page.waitForTimeout(200)) {
        for (const w of context.serviceWorkers()) {
          const is = await w.evaluate(() => (self as unknown as { rebuilt?: string }).rebuilt).catch(() => null)
          if (is === 'yes') return true
        }
      }
      return false
    }
    const next = await openTab(context)
    await next.goto(`${origin}/p/${project}`)
    assert(await rebuilt(), 'the old worker stayed')
    await next.close()
  })
} finally {
  writeFileSync(built, builtWas)
  await chrome.close()
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()

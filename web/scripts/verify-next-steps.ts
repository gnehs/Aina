/**
 * The two addresses an AI partner hands its person (decision 50), in a browser against a real server with a
 * real MCP client: one to turn a draft project on, one to put an app's version live. Each is opened signed
 * out, leads through the login back to itself, changes and runs nothing by being opened, leaves what the person
 * is doing alone, and says so once there is nothing left to press. The project has each version published by
 * its owner until the last steps, where the partner's push goes live by itself (decision 54): the owner is
 * told, sees what changed above the app and goes back with one press. At the end a version writes bad data:
 * the owner sees what would be lost and takes the data back with the version (decision 71), and undoes that.
 * Desktop and phone, light and dark.
 *
 * Each part of it has a server, a browser and a copy of the app's repository of its own, at the same time, on
 * VERIFY_PORT and the five after it. What the parts before it would have left is made without the browser.
 *
 * Screenshots go to web/out/next-steps/, the chosen ones to docs/decisions/assets/next-steps-*.png. Exits
 * non-zero on any failed step or console error.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-next-steps.ts    when the default port is taken
 */

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { ainaJson } from '../../server/src/testing/aina-json'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  fromVersion,
  must,
  signUp,
  startWorkspace,
  tool,
  toPage,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3995)
const PASSWORD = 'verify-only-password-1'

const variants = [
  { name: 'light', dark: false, mobile: false },
  { name: 'dark', dark: true, mobile: false },
  { name: 'mobile-light', dark: false, mobile: true },
  { name: 'mobile-dark', dark: true, mobile: true },
] as const

const { track, open, shot, finish } = createScript({
  name: 'next-steps',
  // Asked who is there before anyone is.
  expected: /401|Unauthorized/,
  pictures: {
    'draft-light': 'next-steps-draft',
    'draft-mobile-dark': 'next-steps-draft-mobile-dark',
    'publish-light': 'next-steps-publish',
    'publish-mobile-dark': 'next-steps-publish-mobile-dark',
    'notice-light': 'next-steps-notice',
    'notice-mobile-dark': 'next-steps-notice-mobile-dark',
    'bar-light': 'next-steps-published',
    'bar-mobile-dark': 'next-steps-published-mobile-dark',
    'rewind-strip': 'publish-point-strip',
    'rewind-confirm': 'publish-point-confirm',
    'rewind-confirm-mobile': 'publish-point-confirm-mobile',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-next-steps-'))
process.on('exit', () => rmSync(work, { recursive: true, force: true }))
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
const git = (cwd: string, ...args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const proc = spawn('git', args, { cwd, env: gitEnv, stdio: ['ignore', 'ignore', 'pipe'] })
    let said = ''
    proc.stderr.on('data', (b: Buffer) => {
      said += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`git ${args[0]}: ${said}`))))
  })
/** A new version of the app, from the partner's own computer. */
async function push(
  clone: string,
  folder: string,
  code: string,
  message = '改版',
  sites?: readonly string[],
  writes?: readonly string[],
) {
  await git(clone, 'pull', '-q', '--rebase')
  writeFileSync(join(clone, folder, 'src/main.tsx'), code)
  if (sites) writeFileSync(join(clone, folder, 'aina.json'), ainaJson({ read: [], write: [], sites }))
  if (writes) writeFileSync(join(clone, folder, 'aina.json'), ainaJson({ read: [], write: writes }))
  await git(clone, 'add', '-A')
  await git(clone, 'commit', '-qm', message)
  await git(clone, 'push', '-q', 'origin', 'main')
}
const notebook = `document.body.innerHTML = '<input aria-label="筆記">'`
const telling = `import '@aina/sdk'
document.body.textContent = '第三版'
// An event, not a throw: the app hears it and tells Aina, and the browser's console does not.
setTimeout(() => window.dispatchEvent(new ErrorEvent('error', { message: 'third-ran' })))`

const fourth = `document.body.textContent = '第四版'`

/** A version that writes what it should not, when its button is pressed. */
const spoiling = (table: string) => `import { database } from '@aina/sdk'
const button = document.createElement('button')
button.textContent = '整理行程'
button.onclick = async () => {
  for (const 名稱 of ['1970-01-01', 'undefined', 'NaN']) await database('${table}').insert({ 名稱 })
  button.textContent = '整理好了'
}
document.body.append(button)`

async function signIn(page: Page) {
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: '登入', exact: true }).click()
}

async function look(page: Page, name: string) {
  await checkNoOverflow(page, '.main')
  const faint = await checkIconsOpaque(page)
  assert(faint.length === 0, faint.join(', '))
  await shot(page, name)
}

/**
 * 小安, her partner and the draft with an app it made her, in a server and a browser of their own, and what the steps
 * do and look at there.
 */
async function desk(part: string, port: number) {
  const step = track()
  const {
    base: BASE,
    setup,
    browser: chrome,
  } = await startWorkspace(port, { env: { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' } })
  const { page, context } = await open(chrome)
  const clone = join(work, `clone-${port}`)
  let projectId = ''
  let nodeId = ''
  let draftUrl = ''
  let publishUrl = ''
  let token = ''

  await step(page, `${part}: over MCP an AI partner makes a draft with an app and asks for both`, async () => {
    await signUp(page, setup)
    await call(page, 'account.set_password', { newPassword: PASSWORD })
    const { id: agentId } = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })
    const issue = { agentId, name: null, expiresAt: null }
    token = (await call<{ token: string }>(page, 'agents.issue_token', issue)).token
    const mcp = await connect(`${BASE}/mcp`, token)
    const made = must(
      await tool<{ id: string; url: string }>(mcp, 'create_project', { name: '京都旅行', reason: '整理這趟旅行' }),
    )
    projectId = made.id
    draftUrl = made.url
    // Asking is what the owner's agent does where it may not put a version live itself.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    const node = { projectId, basis: 0, parentId: null, kind: 'app', title: '行程表', reason: '做一個行程表' }
    nodeId = must(await tool<{ id: string }>(mcp, 'create_node', node)).id
    must(await tool(mcp, 'get_app', { projectId, nodeId }))
    const note = '列出每天的行程，可以新增和打勾。'
    publishUrl = must(
      await tool<{ url: string }>(mcp, 'publish_app', { projectId, nodeId, note, reason: '第一版做好了' }),
    ).url
    assert(draftUrl === `${BASE}/p/${projectId}?draft`, draftUrl)
    assert(publishUrl === `${BASE}/p/${projectId}/n/${nodeId}?ask=1`, publishUrl)
    await mcp.close()
  })

  const lifecycle = async () => {
    const { projects } = await call<{ projects: { id: string; lifecycle: string }[] }>(page, 'projects.list', {})
    return projects.find((p) => p.id === projectId)?.lifecycle
  }
  type Seen = {
    live: { number: number } | null
    repo: string
    folder: string
    basis: number
    versions: { number: number; buildId: string }[]
    runtimeErrors: { message: string }[]
  }
  const seen = () => call<Seen>(page, 'apps.get', { projectId, nodeId })
  const live = async () => (await seen()).live
  const title = '「行程表」第 4 版上線了'
  const bar = (p: Page) => p.getByRole('region', { name: 'Rakazo 把第 4 版上線了' })
  const toast = (p: Page) => p.locator('.aina-toast').filter({ hasText: title })
  const notices = async () => (await call<{ notices: unknown[] }>(page, 'apps.notices', {})).notices.length
  /** The partner's own copy of the project's repository. */
  const copy = async () => {
    const { repo, folder } = await seen()
    await git(work, 'clone', '-q', repo.replace('://', `://agent:${token}@`), clone)
    return { folder }
  }
  /** The owner puts a version live herself. */
  const publish = async (n: number) => {
    const { basis, versions } = await seen()
    const buildId = versions.find((v) => v.number === n)?.buildId
    assert(buildId, `no version ${n}`)
    await call(page, 'apps.publish', { projectId, nodeId, basis, buildId })
  }
  const autoPublish = (on: boolean) => call(page, 'apps.set_auto_publish', { projectId, on })
  /** The project is on and has versions up to the `n`th, which the owner put live. The partner's next ones go live by themselves. */
  const upTo = async (n: number, code: string, writes?: readonly string[]) => {
    // What the owner makes in a draft herself has turned it on already.
    if ((await lifecycle()) === 'draft') await call(page, 'projects.activate', { projectId })
    const { folder } = await copy()
    for (let i = 2; i <= n; i++)
      await push(clone, folder, `${i === n ? code : notebook}\n// ${i}`, '改版', undefined, writes)
    await publish(n)
    await autoPublish(true)
    return { folder }
  }

  let table = ''
  const makeTable = async () => {
    const node = { projectId, basis: 0, parentId: null, kind: 'database', title: '景點' }
    table = (await call<{ id: string }>(page, 'tree.create_node', node)).id
    return table
  }
  const names = async () => {
    const found = await call<{ rows: { cells: Record<string, unknown> }[] }>(page, 'database.query', {
      projectId,
      nodeId: table,
    })
    return found.rows.map((r) => String(r.cells.名稱)).sort()
  }
  /** The owner in one write and the partner with one row, neither through the app. */
  const others = async (mine: readonly string[], theirs: string) => {
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const rows = mine.map((名稱) => ({ cells: { 名稱 } }))
    await call(page, 'database.write_rows', { projectId, nodeId: table, basis, rows })
    const mcp = await connect(`${BASE}/mcp`, token)
    const at = must(await tool<{ basis: number }>(mcp, 'get_project', { projectId })).basis
    const written = { projectId, nodeId: table, basis: at, rows: [{ cells: { 名稱: theirs } }], reason: '加一筆' }
    must(await tool(mcp, 'write_rows', written))
    await mcp.close()
  }
  const press = () => page.getByRole('button', { name: '連資料一起倒回', exact: true })
  const question = (p: Page) => p.getByRole('alertdialog')
  const toasted = (words: string) => page.locator('.aina-toast').filter({ hasText: words })
  const published = (n: number) => page.getByRole('region', { name: `Rakazo 把第 ${n} 版上線了` })
  const spoil = async () => {
    const app = page.frameLocator('.app-frame iframe')
    await app.getByRole('button', { name: '整理行程' }).click()
    await app.getByRole('button', { name: '整理好了' }).waitFor()
  }
  /** The pictures all as large, over each other's middle and beside the middle of their words, which begin on one line. */
  const assertAligned = async (p: Page) => {
    // It opens a little smaller than it is.
    await p.waitForFunction(() => {
      const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')
      return dialog && Math.abs(dialog.getBoundingClientRect().width - dialog.offsetWidth) < 0.01
    })
    const rows = await question(p)
      .locator('.app-rewind li')
      .evaluateAll((all) =>
        all.map((li) => {
          const picture = li.firstElementChild as Element
          const ring = Number.parseFloat(
            getComputedStyle(picture.querySelector('.avatar-picture') ?? picture).outlineWidth,
          )
          const agent = picture.hasAttribute('data-agent')
          const [box, words] = [picture.getBoundingClientRect(), document.createRange()]
          words.selectNodeContents(li.lastChild as Node)
          const said = words.getBoundingClientRect()
          return {
            size: box.width + (agent ? 2 * ring : 0),
            middle: box.x + box.width / 2,
            off: Math.abs(box.y + box.height / 2 - (said.y + said.height / 2)),
            words: said.x,
          }
        }),
      )
    const [first] = rows
    assert(first && rows.length >= 4, `rows: ${rows.length}`)
    for (const r of rows) {
      const apart = [r.size - 20, r.middle - first.middle, r.words - first.words].map(Math.abs)
      assert(Math.max(...apart) < 0.1 && r.off <= 1, JSON.stringify(rows))
    }
  }
  /** Another version that writes the same, and the page with it. */
  const again = async (n: number) => {
    const { folder } = await seen()
    await push(clone, folder, `${spoiling(table)}\n// ${n}`, `再整理一次 ${n}`)
    assert((await live())?.number === n, `live is ${(await live())?.number}`)
  }

  return {
    ...{ step, BASE, chrome, page, clone, projectId, nodeId, draftUrl, publishUrl, token },
    ...{ signedIn: await context.storageState(), lifecycle, seen, live, bar, toast, notices },
    ...{ copy, publish, upTo, makeTable, names, others },
    ...{ press, question, toasted, published, spoil, assertAligned, again },
  }
}

async function asked(port: number) {
  const {
    step,
    BASE,
    chrome,
    page,
    clone,
    projectId,
    nodeId,
    draftUrl,
    publishUrl,
    token,
    signedIn,
    lifecycle,
    seen,
    live,
    copy,
    publish,
  } = await desk('asks', port)

  const each = variants.map((v) =>
    track()(page, `${v.name}: both addresses lead through the login back to themselves`, async () => {
      for (const [url, button, picture] of [
        [draftUrl, '啟用', 'draft'],
        [publishUrl, '把第 1 版上線', 'publish'],
      ] as const) {
        const out = await open(chrome, v)
        await out.page.goto(url)
        await out.page.locator('input[name="password"]').waitFor()
        assert(out.page.url() === url, `the login page stays at the address, not ${out.page.url()}`)
        await signIn(out.page)
        await out.page.getByRole('button', { name: button, exact: true }).waitFor()
        assert(out.page.url() === url, `back to ${url}, not ${out.page.url()}`)
        if (picture === 'publish') {
          await out.page.getByText('列出每天的行程').waitFor()
          await out.page.getByRole('button', { name: '預覽第 1 版' }).waitFor()
          await out.page.waitForTimeout(1000)
          assert((await out.page.locator('iframe').count()) === 0, 'opening the address ran the version')
          assert((await seen()).runtimeErrors.length === 0, 'something ran and failed')
        }
        await look(out.page, `${picture}-${v.name}`)
        await out.context.close()
      }
      assert((await lifecycle()) === 'draft', 'opening the address turned the draft on')
      assert((await live()) === null, 'opening the address put the app live')
    }),
  )
  await Promise.all(each)

  await step(page, '按「啟用」, and the same address then says it is on', async () => {
    await page.goto(draftUrl)
    await page.getByRole('button', { name: '啟用', exact: true }).click()
    await page.getByText('已啟用「京都旅行」').waitFor()
    assert((await lifecycle()) === 'active', 'still a draft')
    assert(page.url() === `${BASE}/p/${projectId}`, `the address still asks: ${page.url()}`)
    await page.goto(draftUrl)
    await page.getByText('這個專案已經啟用了').waitFor()
    await look(page, 'draft-again')
  })

  await step(page, '按「上線」, and the same address then says it is live', async () => {
    const phone = await open(chrome, { mobile: true, state: signedIn })
    await phone.page.goto(publishUrl)
    await phone.page.getByRole('button', { name: '把第 1 版上線', exact: true }).click()
    await phone.page.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
    await phone.page.getByRole('alertdialog').waitFor({ state: 'detached' })
    await phone.page.waitForURL(`${BASE}/p/${projectId}/n/${nodeId}`)
    assert((await live())?.number === 1, 'not live')
    await phone.page.goto(publishUrl)
    await phone.page.getByText('第 1 版已經上線了').waitFor()
    await look(phone.page, 'publish-again')
    await phone.context.close()
  })

  await step(page, 'a new request leaves the live app and what is typed in it, and runs nothing', async () => {
    const { folder } = await copy()
    await push(clone, folder, notebook)
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await page.getByRole('button', { name: '詳細資訊' }).waitFor()
    await publish(2)
    // The address of the first request, which has been passed by.
    await page.goto(publishUrl)
    await page.getByText('第 1 版不用上線了').waitFor()
    const typed = page.frameLocator('.app-frame iframe').getByRole('textbox', { name: '筆記' })
    await typed.fill('打到一半的字')

    await push(clone, folder, telling)
    const mcp = await connect(`${BASE}/mcp`, token)
    must(await tool(mcp, 'publish_app', { projectId, nodeId, note: '第三版好了', reason: '改好了' }))
    await mcp.close()
    await page.getByText('第三版好了').waitFor()
    await page.getByText('這個連結要你上線第 1 版，後來改成第 3 版').waitFor()
    assert((await typed.inputValue()) === '打到一半的字', 'what was typed is gone')
    await shot(page, 'typing')

    const other = await open(chrome, { state: signedIn })
    await other.page.goto(`${BASE}/p/${projectId}/n/${nodeId}?ask=999`)
    await other.page.getByText('沒有第 999 版的上線請求。現在等你上線的是第 3 版。').waitFor()
    await other.page.locator('.app-cover').waitFor({ state: 'detached' })
    await other.page.waitForTimeout(1000)
    const src = await other.page.locator('.app-frame iframe').getAttribute('src')
    assert(!src?.includes('/preview/'), `the frame runs ${src}`)
    assert((await seen()).runtimeErrors.length === 0, 'the version asked for ran')
    // Pressing 預覽 is what runs it, and then its failure is heard: the two checks above can fail.
    await other.page.getByRole('button', { name: '預覽第 3 版' }).click()
    for (const end = Date.now() + 10_000; (await seen()).runtimeErrors.length === 0; ) {
      assert(Date.now() < end, 'the preview reports nothing')
      await other.page.waitForTimeout(200)
    }
    await other.context.close()
  })

  await step(page, 'an address to nothing says what one to something kept from you says', async () => {
    await page.goto(`${BASE}/p/${projectId}/n/nd_01JEXAMPLE0000000000000000?ask=1`)
    await page.getByRole('heading', { name: '找不到這個頁面' }).waitFor()
  })
}

async function goesLive(port: number) {
  const {
    step,
    BASE,
    chrome,
    page,
    clone,
    projectId,
    nodeId,
    signedIn,
    seen,
    live,
    bar,
    toast,
    notices,
    copy,
    publish,
  } = await desk('goes live', port)

  await step(page, '擁有者自己上線了第 2 版，第 3 版還在等她', async () => {
    await call(page, 'projects.activate', { projectId })
    const { folder } = await copy()
    await publish(1)
    await push(clone, folder, notebook)
    await publish(2)
    await push(clone, folder, telling)
  })

  const gone = async () => {
    await page.locator('.aina-toast').filter({ hasText: '版上線了' }).waitFor({ state: 'detached' })
    assert((await notices()) === 0, 'the notice is still there')
  }

  await step(page, '在「成員與分享」打開自動上線，AI 夥伴推上去就自己上線', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    await page.getByRole('button', { name: '成員與分享' }).click()
    const dialog = page.getByRole('dialog', { name: /^「.*」的設定$/ })
    const auto = dialog.getByRole('switch', { name: 'AI 夥伴的新版自動上線' })
    assert(!(await auto.isChecked()), 'on though it was turned off')
    await auto.click()
    await page.getByText('之後推上來的新版會自己上線').waitFor()
    assert(await auto.isChecked(), 'not turned on')
    await dismissToasts(page)
    await look(page, 'auto-switch')
    await dialog.getByRole('button', { name: '關閉' }).first().click()
    const { folder } = await seen()
    await push(clone, folder, fourth, '行程表加上地圖', ['tiles.example.com'])
    assert((await live())?.number === 4, `live is ${(await live())?.number}`)
    assert((await notices()) === 1, 'no notice')
  })

  await step(page, '擁有者回到 Aina 就看到通知；「看看」到 APP，通知還算沒看過', async () => {
    await page.goto(`${BASE}/`)
    await toast(page).getByText('Rakazo 上線的，新增連到 tiles.example.com').waitFor()
    await look(page, 'notice-light')
    await toast(page).getByRole('button', { name: '看看' }).click()
    await page.waitForURL(`${BASE}/p/${projectId}/n/${nodeId}`)
    await bar(page).getByText('「行程表加上地圖」').waitFor()
    await bar(page).getByRole('listitem').filter({ hasText: 'tiles.example.com' }).waitFor()
    await bar(page).getByRole('button', { name: '回到第 2 版' }).waitFor()
    assert((await notices()) === 1, 'looking counted as seen')
  })

  const each = variants.map((v) =>
    track()(page, `${v.name}: 通知和上面的提示列`, async () => {
      const other = await open(chrome, { ...v, state: signedIn })
      await other.page.goto(`${BASE}/`)
      await toast(other.page).waitFor()
      await look(other.page, `notice-${v.name}`)
      await other.page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
      await bar(other.page).waitFor()
      await other.page.waitForLoadState('networkidle')
      assert((await toast(other.page).count()) === 0, 'the app says it twice')
      if (v.mobile) {
        const widths = await bar(other.page)
          .locator('.ask-actions > *')
          .evaluateAll((all) => all.map((b) => b.getBoundingClientRect().width))
        assert(widths.length === 2 && Math.abs((widths[0] ?? 0) - (widths[1] ?? 0)) < 1, `two buttons: ${widths}`)
      }
      await look(other.page, `bar-${v.name}`)
      await other.context.close()
    }),
  )
  await Promise.all(each)

  await step(page, '一鍵回到上一版，提示列和通知都消失', async () => {
    await bar(page).getByRole('button', { name: '回到第 2 版' }).click()
    await bar(page).waitFor({ state: 'detached' })
    assert((await live())?.number === 2, `live is ${(await live())?.number}`)
    await gone()
  })

  await step(page, '之後推上去的照樣自己上線；按「知道了」，提示列和通知都消失', async () => {
    const { folder } = await seen()
    await push(clone, folder, notebook, '改回筆記本')
    await page.goto(`${BASE}/p/${projectId}`)
    await page.locator('.aina-toast').filter({ hasText: '第 5 版上線了' }).waitFor()
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    const shown = page.getByRole('region', { name: 'Rakazo 把第 5 版上線了' })
    await shown.getByRole('button', { name: '知道了' }).click()
    await shown.waitFor({ state: 'detached' })
    await gone()
    assert((await live())?.number === 5, 'seeing it changed what is live')
  })

  await step(page, '修改紀錄寫著誰上線了第幾版、新增連到哪裡', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    await page
      .locator('.titlebar')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await page.getByRole('menuitem', { name: '修改紀錄' }).click()
    const history = page.getByRole('dialog', { name: /^修改紀錄/ })
    for (const words of [
      '打開「AI 夥伴的新版自動上線」',
      '把「行程表」的第 4 版上線，新增連到 tiles.example.com',
      '把「行程表」回到第 2 版',
    ]) {
      await history.locator('.change').filter({ hasText: words }).first().waitFor()
    }
    await look(page, 'history')
  })
}

async function takesBack(port: number) {
  const {
    step,
    BASE,
    chrome,
    page,
    clone,
    projectId,
    nodeId,
    signedIn,
    seen,
    live,
    upTo,
    makeTable,
    names,
    others,
    press,
    question,
    toasted,
    published,
    spoil,
    assertAligned,
  } = await desk('takes back', port)

  await step(page, '第 2 版上線了，之後的會自己上線', async () => {
    await upTo(2, notebook)
  })

  let ledger = ''
  const ledgerFolder = async () =>
    (await call<{ folder: string }>(page, 'apps.get', { projectId, nodeId: ledger })).folder
  const pushLedger = async (says: string) =>
    push(clone, await ledgerFolder(), `document.body.textContent = '${says}'`, `記帳${says}`)

  await step(page, '壞的版本上線：上線後還沒有人寫過資料，就沒有「連資料一起倒回」', async () => {
    const node = { projectId, basis: 0, parentId: null }
    const table = await makeTable()
    ledger = (await call<{ id: string }>(page, 'tree.create_node', { ...node, kind: 'app', title: '記帳' })).id
    await others(['清水寺'], '金閣寺')
    await pushLedger('第一版')
    const { folder } = await seen()
    await push(clone, folder, spoiling(table), '整理行程資料', undefined, [table])
    assert((await live())?.number === 3, `live is ${(await live())?.number}`)
    // Another app's new version is no data either.
    await pushLedger('第二版')
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await published(3).waitFor()
    assert((await press().count()) === 0, 'offered with nothing to lose')
  })

  await step(page, 'APP 寫壞資料、別人也寫了：開著的頁面自己出現按鈕，按了先看到會失去什麼', async () => {
    await spoil()
    const forty = Array.from({ length: 40 }, (_, i) => `伏見稻荷 ${i + 1}`)
    await others(forty, '嵐山')
    await press().waitFor()
    await dismissToasts(page)
    await look(page, 'rewind-strip')
    // By keyboard alone.
    await press().focus()
    await page.keyboard.press('Enter')
    const asked = question(page)
    await asked.getByText('把整個專案倒回第 3 版上線前？').waitFor()
    await asked.getByText('之後改了 6 次，共 44 筆資料，會一起退掉').waitFor()
    await asked.getByText('「行程表」APP 改了 3 次', { exact: true }).waitFor()
    await asked.getByText('小安改了 1 次，共 40 筆資料', { exact: true }).waitFor()
    // One row, and the code of the other app.
    await asked.getByText('Rakazo（代表小安）改了 2 次', { exact: true }).waitFor()
    await asked.getByText('APP 換回第 2 版。').waitFor()
    await asked.getByText('「記帳」也會換回第 2 版', { exact: true }).waitFor()
    const cancel = asked.getByRole('button', { name: '取消' })
    assert(await cancel.evaluate((b) => b === document.activeElement), 'cancel is not where the focus starts')
    // What is written while it is asked shows up in it.
    await others(['天龍寺'], '銀閣寺')
    await asked.getByText('之後改了 8 次，共 46 筆資料，會一起退掉').waitFor()
    const described = await asked.evaluate(
      (d) => document.getElementById(d.getAttribute('aria-describedby') ?? '')?.textContent,
    )
    for (const said of ['小安改了 2 次', '「記帳」也會', 'APP 換回第 2 版', '收不回來', '可以復原'])
      assert(described?.includes(said), `not read out: ${said} in ${described}`)
    await assertAligned(page)
    await look(page, 'rewind-confirm')
    await page.keyboard.press('Enter')
    await asked.waitFor({ state: 'detached' })
    assert((await live())?.number === 3, 'cancelling changed the version')

    const phone = await open(chrome, { mobile: true, state: signedIn })
    await phone.page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await phone.page.getByRole('button', { name: '知道了' }).waitFor()
    await dismissToasts(phone.page)
    await look(phone.page, 'rewind-strip-mobile')
    await phone.page.getByRole('button', { name: '連資料一起倒回' }).click()
    await question(phone.page).getByText('之後改了 8 次，共 46 筆資料').waitFor()
    await assertAligned(phone.page)
    await look(phone.page, 'rewind-confirm-mobile')
    // The longest labels, where three buttons have the least room.
    const locales = [
      ['en', 'Roll back the data too'],
      ['ja', 'データも一緒に巻き戻す'],
    ] as const
    const each = locales.map(async ([locale, press]) => {
      const abroad = await open(chrome, { mobile: true, state: signedIn, screen: { locale } })
      await abroad.page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
      const offered = abroad.page.getByRole('button', { name: press })
      await offered.waitFor()
      await dismissToasts(abroad.page)
      await look(abroad.page, `rewind-strip-mobile-${locale}`)
      await offered.click()
      await question(abroad.page).waitFor()
      await look(abroad.page, `rewind-confirm-mobile-${locale}`)
      await abroad.context.close()
    })
    await Promise.all(each)
    await phone.context.close()
  })

  await step(page, '倒回：資料和版本都回來，提示列和按鈕消失；按「復原」又回到第 3 版', async () => {
    const written = await names()
    const other = async () =>
      (await call<{ live: { number: number } | null }>(page, 'apps.get', { projectId, nodeId: ledger })).live?.number
    await press().click()
    await question(page).getByRole('button', { name: '倒回', exact: true }).click()
    await toasted('已倒回').waitFor()
    await published(3).waitFor({ state: 'detached' })
    assert((await live())?.number === 2 && (await other()) === 2, `live is ${(await live())?.number}, ${await other()}`)
    assert(String(await names()) === String(['清水寺', '金閣寺'].sort()), `rows are ${await names()}`)
    await page.frameLocator('.app-frame iframe').getByRole('textbox', { name: '筆記' }).waitFor()
    assert((await press().count()) === 0, 'still offered')
    await toasted('已倒回').getByRole('button', { name: '復原' }).click()
    await toasted('已回到倒回之前').waitFor()
    await page.frameLocator('.app-frame iframe').getByRole('button', { name: '整理行程' }).waitFor()
    assert((await live())?.number === 3 && (await other()) === 3, `live is ${(await live())?.number}, ${await other()}`)
    assert(String(await names()) === String(written), `rows are ${await names()}`)
    assert((await press().count()) === 0, 'offered again after it was chosen')
  })
}

async function pointGone(port: number) {
  const { step, BASE, page, projectId, nodeId, live, upTo, makeTable, question, toasted, published, spoil, again } =
    await desk('point gone', port)

  await step(page, '寫壞資料的第 2 版上線了', async () => {
    const table = await makeTable()
    await upTo(2, spoiling(table), [table])
  })

  await step(page, '先按「回到第 2 版」也來得及；還原點在問的時候刪掉了，視窗就關上並說明', async () => {
    await dismissToasts(page)
    await again(3)
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await published(3).waitFor()
    await spoil()
    await published(3).getByRole('button', { name: '回到第 2 版' }).click()
    await page.getByText('第 3 版上線後寫的資料還在').waitFor()
    await toasted('第 2 版上線了').getByRole('button', { name: '連資料一起倒回' }).click()
    await question(page).getByText('把整個專案倒回第 3 版上線前？').waitFor()
    const { rewind } = await call<{ rewind: { point: string } | null }>(page, 'apps.get', { projectId, nodeId })
    await call(page, 'timemachine.delete_restore_point', { projectId, pointId: rewind?.point })
    await question(page).waitFor({ state: 'detached' })
    await toasted('這個還原點不能用了，所以沒有倒回').waitFor()
    assert((await live())?.number === 2, 'something was rolled back')
  })
}

async function overtaken(port: number) {
  const {
    step,
    BASE,
    page,
    projectId,
    nodeId,
    live,
    upTo,
    makeTable,
    press,
    question,
    toasted,
    published,
    spoil,
    again,
  } = await desk('overtaken', port)

  await step(page, '寫壞資料的第 2 版上線了', async () => {
    const table = await makeTable()
    await upTo(2, spoiling(table), [table])
  })

  await step(page, '問的時候又上線了新版：不會改成問另一版，視窗關上並說明', async () => {
    await dismissToasts(page)
    await again(3)
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await published(3).waitFor()
    await spoil()
    await press().click()
    await question(page).getByText('把整個專案倒回第 3 版上線前？').waitFor()
    await again(4)
    await question(page).waitFor({ state: 'detached' })
    await toasted('第 4 版剛上線，所以沒有倒回').waitFor()
    assert((await live())?.number === 4, 'something was rolled back')
  })
}

async function partnerGoesBack(port: number) {
  const {
    step,
    BASE,
    chrome,
    page,
    projectId,
    nodeId,
    token,
    signedIn,
    live,
    upTo,
    makeTable,
    names,
    others,
    question,
    toasted,
    published,
    spoil,
    again,
  } = await desk('partner goes back', port)

  await step(page, '寫壞過三次資料，第 3 版自己上線了', async () => {
    const table = await makeTable()
    await others(['清水寺'], '金閣寺')
    await upTo(2, spoiling(table), [table])
    for (let i = 0; i < 3; i++) await others(['1970-01-01', 'undefined', 'NaN'], `前面第 ${i + 1} 次`)
    await again(3)
  })

  await step(page, 'AI 夥伴自己換回舊版：提示列寫清楚倒回的是哪一版上線前，手機放得下', async () => {
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await published(3).waitFor()
    await spoil()
    const mcp = await connect(`${BASE}/mcp`, token)
    must(await tool(mcp, 'publish_app', { projectId, nodeId, number: 2, note: '第 3 版寫壞了', reason: '先換回來' }))
    await mcp.close()
    await published(2).getByRole('button', { name: '連資料倒回第 3 版上線前' }).waitFor()
    await look(page, 'rewind-agent-back')
    const locales = [
      ['zh-TW', '連資料倒回第 3 版上線前'],
      ['en', 'Roll back the data to before version 3'],
      ['ja', 'データごとバージョン3の公開前に巻き戻す'],
    ] as const
    const each = locales.map(async ([locale, press]) => {
      const phone = await open(chrome, { mobile: true, state: signedIn, screen: { locale } })
      await phone.page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
      await phone.page.getByRole('button', { name: press }).waitFor()
      await look(phone.page, `rewind-agent-back-mobile-${locale}`)
      await phone.context.close()
    })
    await Promise.all(each)
  })

  await step(page, '下線之後、再換上舊版之後，都還找得到「連資料一起倒回」', async () => {
    const before = (await names()).filter((n) => !['1970-01-01', 'undefined', 'NaN'].includes(n))
    const details = page.locator('#node-details')
    const three = page.getByRole('menuitem', { name: '連資料一起倒回' })
    const openThree = () => details.getByRole('button', { name: '第 3 版的動作' }).click()
    await page.getByRole('button', { name: '詳細資訊' }).click()
    await fromVersion(details, 2, '下線')
    await question(page).getByRole('button', { name: '下線', exact: true }).click()
    await toasted('已下線').getByRole('button', { name: '連資料一起倒回' }).waitFor()
    await toPage(details, 'versions')
    await openThree()
    await three.waitFor()
    await page.keyboard.press('Escape')
    assert((await live()) === null, 'still live')
    // Not `look`, which would open every fold of the list first.
    await shot(page, 'rewind-taken-down')
    await dismissToasts(page)
    await fromVersion(details, 2, '回到這版')
    await toasted('第 2 版上線了').getByRole('button', { name: '連資料一起倒回' }).waitFor()
    await page.getByText('第 3 版上線後寫的資料還在').waitFor()
    await shot(page, 'rewind-went-back')
    await openThree()
    await three.click()
    await question(page).getByText('APP 換回第 2 版。').waitFor()
    await question(page).getByRole('button', { name: '倒回', exact: true }).click()
    await page.getByText('第 3 版上線後寫的資料還在').waitFor({ state: 'detached' })
    await toasted('已倒回').waitFor()
    assert((await live())?.number === 2, `live is ${(await live())?.number}`)
    const kept = (await names()).filter((n) => !['1970-01-01', 'undefined', 'NaN'].includes(n))
    assert(String(kept) === String(before), `rows are ${kept}`)
    // Those of the three times before were there before the third version.
    assert((await names()).filter((n) => n === 'NaN').length === 3, `rows are ${await names()}`)
  })
}

const parts = [asked, goesLive, takesBack, pointGone, overtaken, partnerGoesBack]
await Promise.all(parts.map((part, i) => part(PORT + i)))
finish()

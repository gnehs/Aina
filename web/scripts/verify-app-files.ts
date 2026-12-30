/**
 * An app's own files in headless Chromium, against a real server, with a real `git push`. The agent takes the
 * example for photos out of the AGENTS.md it cloned, as it stands, checks its types and pushes it: 小安 picks a
 * photo, it goes into a row and shows. She finds the folder in the library with the app's name on it, moves it,
 * and the app goes on. A second app tries the rest of the SDK: a large file through a lost connection and called
 * off halfway, thirty at once, a hostile HTML and SVG that must never run, and a sheet someone else changes.
 *
 * Screenshots go to web/out/app-files/, the chosen ones to docs/decisions/assets/app-files-*.png. Exits non-zero
 * on any failed step or console error (CSP violations included).
 *
 *   VERIFY_PORT=4000 bun scripts/verify-app-files.ts    when the default port is taken
 */

import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { chromium, type Frame, type Page } from 'playwright'
import { ainaJson } from '../../server/src/testing/aina-json'
import {
  access,
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  must,
  openDetails,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
  tool,
  toPage,
} from './harness'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const PORT = Number(process.env.VERIFY_PORT ?? 3995)
const BASE = `http://localhost:${PORT}`
const PROJECT = '京都旅行'
const AGENT = 'Rakazo'

const { step, open, openTab, shot, finish } = createScript({
  name: 'app-files',
  // On purpose: a browser that is offline or loses an answer, a piece at an old place, and writes that are refused.
  expected:
    /Failed to load resource: (the server responded with a status of (403|404|409)|net::ERR_(?:INTERNET_DISCONNECTED|CONNECTION_RESET))/,
  pictures: {
    wall: 'app-files-page',
    library: 'app-files-library',
    'library-dark': 'app-files-library-mobile-dark',
    'wall-dark': 'app-files-page-mobile-dark',
    'access-files': 'app-files-access',
  },
})
const work = mkdtempSync(join(tmpdir(), 'aina-verify-app-files-'))

type Listed = { files: { id: string; name: string; folder: string; size: number }[]; total: number }
type Built = { buildId: string; number: number | null; previewUrl: string | null; live: boolean }
type Overview = {
  repo: string
  folder: string
  howTo: string
  latest: { number: number; ok: boolean; issues: { text: string }[] } | null
  live: { number: number; url: string } | null
  versions: Built[]
  runtimeErrors: { message: string; stack: string }[]
}

const gitEnv = {
  PATH: process.env.PATH ?? '',
  HOME: work,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: AGENT,
  GIT_AUTHOR_EMAIL: 'agent@example.test',
  GIT_COMMITTER_NAME: AGENT,
  GIT_COMMITTER_EMAIL: 'agent@example.test',
}
/** The agent's own git on the agent's own computer. */
const git = (cwd: string, ...args: string[]) =>
  new Promise<string>((resolve, reject) => {
    const proc = spawn('git', args, { cwd, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    proc.stdout.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.stderr.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`git ${args[0]}: ${out}`))))
  })
const clone = join(work, 'clone')
async function push(files: Record<string, string>, message: string): Promise<string> {
  await git(clone, 'pull', '-q', '--rebase')
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(clone, path)), { recursive: true })
    writeFileSync(join(clone, path), body)
  }
  await git(clone, 'add', '-A')
  await git(clone, 'commit', '-qm', message)
  return git(clone, 'push', 'origin', 'main')
}

async function appFrame(page: Page): Promise<Frame> {
  const frame = await (await page.waitForSelector('iframe')).contentFrame()
  assert(frame, 'no app in a frame')
  return frame
}

/** An app that is nothing but the SDK, for the steps to call. */
const benchApp = `import * as sdk from '@aina/sdk'
import { createRoot } from 'react-dom/client'
Object.assign(window, { sdk })
document.body.append(Object.assign(document.createElement('h1'), { textContent: '工具' }))
const Kept = () => <output aria-label="檔案數">{sdk.useFiles().data?.total}</output>
createRoot(document.body.appendChild(document.createElement('div'))).render(<Kept />)
`
type Sdk = typeof import('../../sdk/src/index')
declare const sdk: Sdk

const server = startServer(join(work, 'data'), PORT, {})

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  let projectId = ''
  let trips = ''
  let budget = ''
  let wall = ''
  let bench = ''
  let mcp: Client | null = null
  let tab: Page = page
  /** The app in `tab`: a frame with no origin, inside Aina's page around it. */
  let app: Frame = page.mainFrame()
  const photo = join(work, '清水寺.png')
  /** Where someone without an account opens the first app. */
  let link = ''
  const details = page.locator('#node-details')
  const openAccess = async () => {
    await page.goto(`${BASE}/p/${projectId}/n/${wall}`)
    await toPage(await openDetails(page), 'access')
  }

  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const act = async <T>(name: string, input: object) =>
    call<T>(page, name, { projectId, basis: await basis(), ...input })
  const create = async (kind: string, title: string) =>
    (await act<{ id: string }>('tree.create_node', { parentId: null, kind, title })).id
  const appOf = async (nodeId: string) => {
    assert(mcp, 'no MCP client')
    return must(await tool<Overview & { filesFolder: string | null }>(mcp, 'get_app', { projectId, nodeId }))
  }
  /** Pushes, puts the build live as 小安, and opens it. */
  const release = async (nodeId: string, manifest: object, main: string, file = 'main.tsx') => {
    const { folder } = await appOf(nodeId)
    const said = await push({ [`${folder}/aina.json`]: ainaJson(manifest), [`${folder}/src/${file}`]: main }, '新版')
    assert(said.includes('建置成功'), said)
    await act('apps.publish', { nodeId, buildId: (await appOf(nodeId)).versions[0]?.buildId })
    const at = (await appOf(nodeId)).live?.url
    assert(at, 'it is not live')
    return at
  }
  const visit = async (url: string) => {
    tab = await openTab(ann.context)
    tab.setDefaultTimeout(15000)
    await tab.goto(url)
    app = await appFrame(tab)
  }
  const library = async (folder = '') =>
    (await call<Listed>(page, 'files.list', { projectId, limit: 20_000, ...(folder && { folder }) })).files

  await step(page, '小安準備好資料庫、試算表和兩個 APP，Agent 把 repo 拿下來', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    // What goes live here is what the owner puts live.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    trips = await create('database', '行程')
    await act('database.change_schema', { nodeId: trips, ops: [{ op: 'add', name: '照片', type: 'file' }] })
    budget = await create('sheet', '預算')
    wall = await create('app', '相片牆')
    bench = await create('app', '工具')
    const agent = await call<{ id: string }>(page, 'agents.create', { name: AGENT })
    const issued = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', {
      agentId: agent.id,
      name: null,
      expiresAt: null,
    })
    mcp = await connect(issued.mcpUrl, issued.token)
    const { repo } = await appOf(wall)
    await git(work, 'clone', '-q', repo.replace('://', `://agent:${issued.token}@`), clone)
    writeFileSync(photo, await page.screenshot())
  })

  /** The photos on the wall, each a button that opens it. They are named after what was picked. */
  const photos = (at: { getByRole: Frame['getByRole'] }) => at.getByRole('button', { name: /清水寺\.png/ })

  const example = () => {
    const guide = readFileSync(join(clone, 'AGENTS.md'), 'utf8')
    const found = [...guide.matchAll(/```tsx\n([\s\S]*?)```/g)]
      .map((m) => m[1] ?? '')
      .find((code) => code.includes('files.upload('))
    assert(found, 'no example for photos')
    return found.replace('nd_…', trips)
  }

  await step(page, 'APP 還沒有檔案時開放連結：畫面說之後存的檔案訪客看不到', async () => {
    await release(wall, { write: [trips] }, example(), 'App.tsx')
    await openAccess()
    await access(details).choose('有連結的人')
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('listitem').filter({ hasText: '行程' }).waitFor()
    await dialog.getByText('之後存的檔案訪客看不到').waitFor()
    await shot(page, 'access-no-files')
    await dialog.getByRole('button', { name: '開放', exact: true }).click()
    link = await details.getByRole('textbox', { name: '公開連結' }).inputValue()
    await details.getByText('訪客看不到這個 APP 自己存的檔案。').waitFor()
  })

  await step(page, 'AGENTS.md 裡的相片範例照抄就能用：型別正確，選照片、上傳、寫進一列、顯示出來', async () => {
    await visit((await appOf(wall)).live?.url ?? '')
    symlinkSync(join(WEB, 'node_modules'), join(clone, 'node_modules'))
    await new Promise<void>((resolve, reject) => {
      const tsc = spawn(join(REPO, 'node_modules/.bin/tsc'), ['--noEmit', '-p', clone], {
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let out = ''
      tsc.stdout.on('data', (b: Buffer) => {
        out += b.toString()
      })
      tsc.once('close', (code) => (code === 0 ? resolve() : reject(new Error(out))))
    })
    rmSync(join(clone, 'node_modules'))
    await app.locator('input[type=file]').setInputFiles(photo)
    const picture = photos(app).locator('img')
    await picture.waitFor()
    await picture.evaluate((img: HTMLImageElement) => img.decode())
    assert((await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)) === 1360, 'the picture shows')
    await shot(tab, 'wall')
    const [kept] = await library()
    assert(kept?.folder === '相片牆/照片' && kept.name === '清水寺.png', JSON.stringify(kept))
    assert((await appOf(wall)).filesFolder === '相片牆', 'get_app says where')
  })

  await step(page, '檔案庫標出這是哪個 APP 的資料夾，從選單打開 APP；資料夾改名後 APP 照常', async () => {
    await page.goto(`${BASE}/p/${projectId}/files`)
    const row = page.locator('.files-row').filter({ hasText: '相片牆' })
    await row.getByText('APP「相片牆」的資料夾').waitFor({ state: 'attached' })
    await row.click()
    await page.keyboard.press('F2')
    await page.locator('.files-rename').fill('牆上的照片')
    await page.keyboard.press('Enter')
    const moved = page.locator('.files-row').filter({ hasText: '牆上的照片' })
    await moved.getByText('APP「相片牆」的資料夾').waitFor({ state: 'attached' })
    // The pane is still open from the step before: it stays as the person left it.
    await page.getByText('這個 APP 可以新增、改名和刪除裡面的檔案。').waitFor()
    await shot(page, 'library')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
    await app.locator('input[type=file]').setInputFiles(photo)
    await photos(app).nth(1).locator('img').waitFor()
    assert((await library('牆上的照片/照片')).length === 2, 'the next one goes along')
    await moved.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '打開 APP' }).click()
    await page.waitForURL(`${BASE}/p/${projectId}/n/${wall}`)
    // And the app inside Aina takes a photo just as well.
    const inside = await appFrame(page)
    assert((await inside.evaluate(() => self.origin)) === 'null', 'a frame with no origin')
    await inside.locator('input[type=file]').setInputFiles(photo)
    await photos(inside).nth(2).locator('img').waitFor()
    await tab.close()
  })

  await step(page, '有連結的人看不到照片，直到擁有者看過這一項並同意；同意後也只能看', async () => {
    const guest = await open(browser)
    await guest.page.goto(link)
    const shown = guest.page.frameLocator('iframe')
    const row = photos(shown).first()
    // Its rows are read once the skeleton is gone. The photo one of them names is not told to a guest.
    await shown.getByRole('heading', { name: '相片牆' }).waitFor()
    await shown.locator('.aina-skeleton').waitFor({ state: 'detached' })
    assert((await shown.locator('.aina-notice').count()) === 0, 'the guest cannot read the rows at all')
    assert((await photos(shown).count()) === 0, 'a guest is told of a photo nobody agreed to show')
    assert((await shown.locator('img').count()) === 0, 'a guest sees a photo nobody agreed to show')

    await openAccess()
    await details.getByText('訪客看不到這個 APP 自己存的檔案。').waitFor()
    await details.getByRole('button', { name: '看看是哪些' }).click()
    const dialog = page.getByRole('alertdialog')
    const own = dialog.getByRole('listitem').filter({ hasText: '這個 APP 自己的檔案，包含之後加入的' })
    await own.getByText('新增', { exact: true }).waitFor()
    assert((await dialog.getByText('新增', { exact: true }).count()) === 1, 'only what is new is marked')
    await shot(page, 'access-files')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
    await dialog.getByRole('button', { name: '開放', exact: true }).click()
    await details.getByText('訪客看不到這個 APP 自己存的檔案。').waitFor({ state: 'detached' })

    await guest.page.reload()
    const picture = row.locator('img')
    await picture.waitFor()
    await picture.evaluate((img: HTMLImageElement) => img.decode())
    assert((await shown.locator('input[type=file]').count()) === 0, 'a guest is offered to add a photo')
    await shot(guest.page, 'guest')
    await guest.context.close()
  })

  await step(
    page,
    '大檔案：斷線後接著傳，內容一個位元組都不差；取消後什麼都沒留下；一次三十個；沒收到回應也只有一份',
    async () => {
      await visit(await release(bench, { write: [budget, trips] }, benchApp))
      await app.getByRole('heading', { name: '工具' }).waitFor()
      const big = randomBytes(20 * 1024 * 1024)
      const path = join(work, '影片.bin')
      writeFileSync(path, big)
      await app.evaluate(() => {
        const input = Object.assign(document.createElement('input'), { type: 'file', id: 'pick' })
        document.body.append(input)
      })
      await app.locator('#pick').setInputFiles(path)
      const cdp = await ann.context.newCDPSession(tab)
      const line = (offline: boolean, uploadThroughput = 3 * 1024 * 1024) =>
        cdp.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput })
      await cdp.send('Network.enable')
      const start = () =>
        app.evaluate(() => {
          const file = (document.querySelector('#pick') as HTMLInputElement).files?.[0]
          if (!file) throw new Error('nothing picked')
          const stop = new AbortController()
          const state = { sent: 0, stop: () => stop.abort(), result: '' }
          Object.assign(window, { state })
          const onProgress = (sent: number) => {
            state.sent = sent
          }
          sdk.files.upload(file, { folder: '影片', onProgress, signal: stop.signal }).then(
            (f) => {
              state.result = f.id
            },
            (e) => {
              state.result = (e as Error).name
            },
          )
        })
      const state = () =>
        app.evaluate(() => ({ ...(window as unknown as { state: { sent: number; result: string } }).state }))
      const until = async (what: string, done: (s: { sent: number; result: string }) => boolean) => {
        for (let i = 0; i < 300; i++) {
          const s = await state()
          if (done(s)) return s
          await app.waitForTimeout(100)
        }
        throw new Error(`${what}: ${JSON.stringify(await state())}`)
      }
      await line(false)
      await start()
      // Past the first piece, with five seconds of sending left: a busy machine is late to cut the line.
      await until('under way', (s) => s.sent > 5 * 1024 * 1024)
      await line(true)
      await app.waitForTimeout(1500)
      const cut = await state()
      assert(cut.result === '', `it waits for the connection: ${JSON.stringify(cut)}`)
      await line(false, -1)
      const { result } = await until('arrived', (s) => s.result !== '')
      const back = await app.evaluate(async (id) => {
        const bytes = await (await fetch(sdk.fileUrl({ id }))).arrayBuffer()
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
        return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('')
      }, result)
      assert(back === createHash('sha256').update(big).digest('hex'), 'not the same bytes')

      await line(false)
      await start()
      await until('under way again', (s) => s.sent > 1024 * 1024)
      await app.evaluate(() => (window as unknown as { state: { stop: () => void } }).state.stop())
      await until('called off', (s) => s.result === 'AbortError')
      await line(false, -1)
      assert((await library('工具')).length === 1, 'nothing is left of it')

      const many = await app.evaluate(async () => {
        const made = Array.from({ length: 30 }, (_, i) => new Blob([`第 ${i} 個`]))
        const saved = await Promise.all(made.map((b, i) => sdk.files.upload(b, { name: `${i}.txt`, folder: '很多' })))
        return saved.length
      })
      assert(many === 30 && (await library('工具/很多')).length === 30, 'all thirty are kept')

      // The file is kept, and the connection goes before the page is told.
      let lost = 0
      const sending = /\/_aina\/uploads\//
      await tab.route(sending, async (route) => {
        if (lost > 0) return route.continue()
        const answer = await route.fetch()
        assert(answer.ok(), `the first request was refused: ${answer.status()}`)
        lost++
        await route.abort('connectionreset')
      })
      const told = await app.evaluate(() => sdk.files.upload(new Blob(['一次']), { name: '一次.txt', folder: '斷線' }))
      await tab.unroute(sending)
      const once = await library('工具/斷線')
      assert(lost === 1 && once.length === 1 && once[0]?.name === told.name, JSON.stringify({ lost, told, once }))
    },
  )

  await step(page, 'APP 錄的影片存進檔案庫，在 APP 裡播得出來，也能只拿中間一段', async () => {
    const played = await app.evaluate(async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 })
      const draw = canvas.getContext('2d')
      const recorder = new MediaRecorder(canvas.captureStream(15), { mimeType: 'video/webm' })
      const parts: Blob[] = []
      recorder.ondataavailable = (e) => parts.push(e.data)
      const stopped = new Promise((r) => {
        recorder.onstop = r
      })
      recorder.start()
      for (let i = 0; i < 15; i++) {
        draw?.fillRect(i * 20, 0, 20, 180)
        await new Promise((r) => setTimeout(r, 66))
      }
      recorder.stop()
      await stopped
      const saved = await sdk.files.upload(new Blob(parts), { name: '鴨川.webm', folder: '影片' })
      const video = Object.assign(document.createElement('video'), { muted: true, src: sdk.fileUrl(saved) })
      document.body.append(video)
      await video.play()
      const width = video.videoWidth
      const part = await fetch(video.src, { headers: { range: 'bytes=10-19' } })
      return [width, part.status, (await part.arrayBuffer()).byteLength]
    })
    assert(played.join() === '320,206,10', played.join())
  })

  await step(page, '下載、改名、刪除；上傳的 HTML 和 SVG 只會下載，不會執行', async () => {
    const urls = await app.evaluate(async () => {
      const evil = '<script>top.stolen = 1; parent.stolen = 1</script>'
      const page = await sdk.files.upload(new Blob([evil]), { name: 'evil.html' })
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="top.stolen = 1"><rect width="9" height="9"/></svg>'
      const picture = await sdk.files.upload(new Blob([svg]), { name: 'evil.svg' })
      return [page, picture].map((f) => sdk.fileUrl(f))
    })
    for (const url of urls) {
      const [download] = await Promise.all([
        tab.waitForEvent('download'),
        app.evaluate((href) => {
          const a = Object.assign(document.createElement('a'), { href })
          document.body.append(a)
          a.click()
        }, url),
      ])
      assert(download.suggestedFilename().startsWith('evil.'), download.suggestedFilename())
    }
    assert(!(await app.evaluate(() => 'stolen' in window)) && !(await tab.evaluate(() => 'stolen' in window)), 'it ran')
    const names = await app.evaluate(async () => {
      const { files } = await sdk.files.list()
      const [first, second] = files
      if (!first || !second) throw new Error('no files')
      const renamed = await sdk.files.rename(first.id, '改過.html')
      await sdk.files.remove(second.id)
      return [renamed.name, ...(await sdk.files.list({ query: '改過' })).files.map((f) => f.name)]
    })
    assert(names.join() === '改過.html,改過.html', names.join())
  })

  await step(page, '畫面一直看著檔案清單時，別人改過的列照樣不會被蓋掉', async () => {
    const rowId = await app.evaluate(async (id) => {
      const rowId = await sdk.database(id).insert({ 名稱: '清水寺' })
      await sdk.database(id).query()
      return rowId
    }, trips)
    await app
      .getByLabel('檔案數')
      .filter({ hasText: /^[1-9]/ })
      .waitFor()
    const before = await basis()
    // The page looks at its files again once anything in the project changed.
    const looked = tab.waitForResponse(
      async (r) =>
        r.url().endsWith('/files.list_own') && ((await r.json()) as { value: { basis: number } }).value.basis > before,
    )
    await act('database.write_rows', { nodeId: trips, rows: [{ rowId, cells: { 名稱: '嵐山' } }] })
    await looked
    const said = await app.evaluate(
      ([id, rowId]) =>
        sdk
          .database(id)
          .update(rowId, { 名稱: '蓋掉' })
          .then(
            () => 'written',
            (e) => (e as { code: string }).code,
          ),
      [trips, rowId] as const,
    )
    assert(said === 'conflict', said)
  })

  await step(page, '寫入試算表；別人插入一列之後，舊的位置被退回，重新讀取就能寫', async () => {
    const wrote = await app.evaluate(async (id) => {
      const [tab] = await sdk.sheetTabs(id)
      if (!tab) throw new Error('no tab')
      await sdk.writeSheet(id, tab.name, 'A1:B2', [
        ['機票', 12000],
        ['兩人', '=B1*2'],
      ])
      await sdk.writeSheet(id, tab.name, 'B1', [[13000]])
      return (await sdk.readSheet(id, tab.name, 'A1:B2')).values
    }, budget)
    assert(JSON.stringify(wrote) === '[["機票",13000],["兩人",26000]]', JSON.stringify(wrote))
    await act('sheet.edit_structure', { nodeId: budget, tab: '工作表1', op: 'insert', at: '1', count: 1 })
    const said = await app.evaluate(async (id) => {
      // Reading something else in between is not having seen the rows that moved.
      await sdk.files.list()
      const refused = await sdk.writeSheet(id, '工作表1', 'B1', [[1]]).then(
        () => 'written',
        (e) => (e as { code: string }).code,
      )
      const { values } = await sdk.readSheet(id, '工作表1', 'A1:B3')
      await sdk.writeSheet(id, '工作表1', 'B2', [[14000]])
      return [refused, values[0]?.[1] ?? 'empty', (await sdk.readSheet(id, '工作表1', 'B2')).values[0]?.[0]]
    }, budget)
    assert(said.join() === 'conflict,empty,14000', said.join())
    await tab.close()
  })

  await step(page, '什麼都沒宣告的 APP，上線前也說它會在自己的資料夾存檔', async () => {
    const { folder } = await appOf(bench)
    const said = await push({ [`${folder}/aina.json`]: ainaJson() }, '不用資料了')
    assert(said.includes('建置成功'), said)
    await page.goto(`${BASE}/p/${projectId}/n/${bench}`)
    await toPage(await openDetails(page), 'versions')
    await page.getByRole('button', { name: '把第 3 版上線' }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('listitem').filter({ hasText: '檔案庫裡它自己的資料夾' }).getByText('讀取和寫入').waitFor()
    await dialog.getByText('它不讀寫這個專案的其他資料。').waitFor()
    await shot(page, 'publish-files-only')
    await dialog.getByRole('button', { name: '取消' }).click()
  })

  await step(page, '手機、深色：檔案庫的標示和 APP 都不超出畫面，icon 不透明', async () => {
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    const m = phone.page
    await m.goto(`${BASE}/p/${projectId}/files`)
    await m.locator('.files-app').first().waitFor()
    await shot(m, 'library-dark')
    await checkNoOverflow(m, '.files')
    const icons = await checkIconsOpaque(m)
    assert(icons.length === 0, icons.join('; '))
    await m.goto((await appOf(wall)).live?.url ?? '')
    await photos(await appFrame(m))
      .first()
      .locator('img')
      .waitFor()
    await shot(m, 'wall-dark')
    await phone.context.close()
  })

  await (mcp as Client | null)?.close()
  await browser.close()
} finally {
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()

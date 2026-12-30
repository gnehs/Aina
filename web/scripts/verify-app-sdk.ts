/**
 * What an app can do from a page that has no origin, in headless Chromium against a real server: every way
 * the SDK reads and writes, and what a page does in its own frame (moving about, being loaded again at the
 * same place, saving, picking and copying). Once opened by itself and once inside Aina.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-app-sdk.ts    when the default port is taken
 */

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium, type Frame, type Page } from 'playwright'
import { ainaJson } from '../../server/src/testing/aina-json'
import { assert, call, createScript, removeSamples, setupLink, startServer, stopServer } from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3983)
const BASE = `http://localhost:${PORT}`
const work = mkdtempSync(join(tmpdir(), 'aina-verify-app-sdk-'))
const script = createScript({
  name: 'app-sdk',
  // The app asks for a database it did not declare, and for a column that is not there.
  expected: /Failed to load resource: the server responded with a status of (400|404|422)/,
  pictures: {},
})

/** 1×1, red. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='

const source = (n: { trips: string; places: string; doc: string; sheet: string; hidden: string }) => `
import { database, fileUrl, links, listFiles, me, openDoc, readDoc, readSheet, sql, useRows, watch } from '@aina/sdk'
import '@aina/sdk/style.css'
import { Gallery, Image as Picture } from '@aina/ui'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import red from './紅.png'

const trips = database('${n.trips}')
const results: Record<string, unknown> = {}
const check = async (name: string, f: () => unknown) => {
  try {
    results[name] = await f()
  } catch (e) {
    results[name] = 'failed: ' + ((e as { code?: string }).code ?? '') + ' ' + (e as Error).message
  }
}
const names = async () => (await trips.query({ sort: [{ column: '名稱' }] })).rows.map((r) => r.cells['名稱'])
const until = async (done: () => boolean) => {
  for (let i = 0; i < 80 && !done(); i++) await new Promise((r) => setTimeout(r, 100))
  return done()
}
const pixel = (src: string) =>
  new Promise((ok, no) => {
    const image = Object.assign(new Image(), { crossOrigin: 'anonymous', src })
    image.onerror = () => no(new Error('the picture did not load'))
    image.onload = () => {
      const c = document.createElement('canvas').getContext('2d')!
      c.drawImage(image, 0, 0)
      ok([...c.getImageData(0, 0, 1, 1).data].slice(0, 3).join())
    }
  })

async function all() {
  const person = await me()
  results.me = person.name
  await check('query', names)
  let seen: unknown[] = []
  let calls = 0
  const stop = trips.watch({}, (r) => { calls++; seen = r.rows.map((x) => x.cells['名稱']) })
  let told = 0
  const stopWatch = watch(['${n.trips}'], () => { told++ })
  await until(() => calls > 0)
  let id = ''
  await check('insert', async () => { id = await trips.insert({ 名稱: '新的', 預算: 5, 地點: ['京都'] }); return id.length > 5 })
  await check('watch', () => until(() => seen.includes('新的')))
  await check('watch-nodes', () => until(() => told > 0))
  await check('update', async () => { await trips.update(id, { 預算: 7 }); return (await trips.query({ rowIds: [id] })).rows[0]?.cells['預算'] })
  await check('relation', async () => links((await trips.query({ rowIds: [id] })).rows[0]?.cells['地點']).map((l) => l.name))
  await check('sql', async () => (await sql('SELECT t."名稱" AS n, p."名稱" AS p FROM "行程" t, json_each(t."地點") j JOIN "地點" p ON p._row_id = j.value')).rows)
  await check('write', async () => { await trips.write({ rows: [{ cells: { 名稱: '甲' } }, { cells: { 名稱: '乙' } }], deletes: [id] }); return names() })
  await check('remove', async () => {
    for (const r of (await trips.query({ filter: [{ column: '名稱', op: 'neq', value: '清水寺' }] })).rows) await trips.remove(r.rowId)
    return names()
  })
  stop(); stopWatch()
  await check('doc', async () => (await readDoc('${n.doc}')).markdown.trim())
  await check('sheet', async () => (await readSheet('${n.sheet}', '工作表1', 'A1:B1')).values)
  await check('files', async () => (await listFiles()).files.map((f) => f.name).sort())
  const { files } = await listFiles({ query: 'red' })
  await check('file-picture', () => pixel(fileUrl(files[0]!)))
  results.photo = fileUrl(files[0]!)
  await check('own-picture', () => pixel(red))
  await check('undeclared', () => database('${n.hidden}').query())
  await check('storage', () => { localStorage.setItem('a', '1'); return localStorage.getItem('a') })
  await check('sent-elsewhere', () => performance.getEntriesByType('resource').filter((e) => !new URL(e.name).pathname.startsWith(new URL(document.baseURI).pathname.split('/').slice(0, 3).join('/'))).length)
  results.download = fileUrl((await listFiles({ query: 'note' })).files[0]!, { download: true })
}

function Sorted() {
  const [by, setBy] = useState('名稱')
  const { data, error } = useRows('${n.trips}', { sort: [{ column: by }] })
  return <p id="sorted"><button onClick={() => setBy(by === '名稱' ? '沒有' : '名稱')}>換排序</button><b>{error ? '不能排' : data?.total}</b></p>
}
function App() {
  const { data } = useRows('${n.trips}')
  const [said, setSaid] = useState('')
  const [picked, setPicked] = useState('')
  return (
    <main>
      <h1>測試</h1>
      <p id="count">{data?.total}</p>
      <Sorted />
      <p id="where">{location.pathname.split('/').slice(3).join('/') + location.search + location.hash}</p>
      <button onClick={() => { location.hash = '#/設定' }}>換到設定</button>
      <button onClick={() => { history.pushState(null, '', new URL('list/3?tab=2', document.baseURI)) }}>換到清單</button>
      <button onClick={() => location.reload()}>重新整理</button>
      <button onClick={async () => {
        const [card] = (await trips.query()).rows
        openDoc(card!.docId ?? (await trips.addDoc(card!.rowId, '## 清水寺筆記')))
      }}>打開筆記</button>
      <button onClick={() => navigator.clipboard.writeText('複製的字').then(() => setSaid('複製了'), (e) => setSaid(String(e)))}>複製</button>
      <button onClick={() => {
        const url = URL.createObjectURL(new Blob(['a,b'], { type: 'text/csv' }))
        Object.assign(document.createElement('a'), { href: url, download: '匯出.csv' }).click()
      }}>匯出</button>
      <a id="save" href={String(results.download ?? '#')} download>下載檔案</a>
      <label>選檔 <input type="file" onChange={async (e) => setPicked(await e.target.files![0]!.text())} /></label>
      <p id="said">{said}</p><p id="picked">{picked}</p>
      {results.photo ? <><Picture alt="一張" src={String(results.photo)} /><Gallery label="照片" images={[String(results.photo)]} /></> : null}
    </main>
  )
}
const root = createRoot(document.getElementById('root')!)
root.render(<App />)
window.addEventListener('hashchange', () => root.render(<App key={location.hash} />))
if (!/list|設定|%E8/.test(location.href)) {
  await all()
  root.render(<App key="done" />)
  document.body.append(Object.assign(document.createElement('pre'), { id: 'results', textContent: JSON.stringify(results) }))
}
`

const run = (cwd: string, args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const who = { NAME: 'Rakazo', EMAIL: 'agent@example.test' }
    const env = {
      PATH: process.env.PATH ?? '',
      HOME: work,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: who.NAME,
      GIT_AUTHOR_EMAIL: who.EMAIL,
      GIT_COMMITTER_NAME: who.NAME,
      GIT_COMMITTER_EMAIL: who.EMAIL,
    }
    const proc = spawn('git', args, { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] })
    let said = ''
    proc.stderr.on('data', (b: Buffer) => {
      said += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`git ${args[0]}: ${said}`))))
  })

const server = startServer(join(work, 'data'), PORT, {})
try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await script.open(browser)
  const { page } = ann
  let projectId = ''
  let node = ''
  let live = ''
  let trips = ''

  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const act = async <T>(name: string, input: object) =>
    call<T>(page, name, { projectId, basis: await basis(), ...input })
  const create = async (kind: string, title: string) =>
    (await act<{ id: string }>('tree.create_node', { parentId: null, kind, title })).id
  const upload = async (name: string, base64: string) => {
    const bytes = Buffer.from(base64, 'base64')
    const { uploadId } = await call<{ uploadId: string }>(page, 'files.start_upload', {
      projectId,
      folder: '',
      name,
      size: bytes.length,
    })
    const status = await page.evaluate(
      async ([url, data]) => {
        const body = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
        return (await fetch(url, { method: 'PUT', body })).status
      },
      [`/api/files/uploads/${projectId}/${uploadId}?offset=0`, base64] as const,
    )
    assert(status === 200, `upload: ${status}`)
  }

  await script.step(page, '準備：兩個有關聯的資料庫、文件、試算表、檔案，和一個用到全部的 APP', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    // What goes live here is what the owner puts live.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    trips = await create('database', '行程')
    const places = await create('database', '地點')
    const hidden = await create('database', '薪資')
    const doc = await create('doc', '說明')
    const sheet = await create('sheet', '預算表')
    await act('database.write_rows', { nodeId: places, rows: [{ cells: { 名稱: '京都' } }] })
    const ops = [
      { op: 'add', name: '預算', type: 'number' },
      { op: 'add', name: '地點', type: 'relation', database: places },
    ]
    await act('database.change_schema', { nodeId: trips, ops })
    await act('database.write_rows', { nodeId: trips, rows: [{ cells: { 名稱: '清水寺' } }] })
    await act('doc.insert_blocks', { nodeId: doc, afterBlockId: null, markdown: '第一天' })
    await act('sheet.edit_range', { nodeId: sheet, tab: '工作表1', range: 'A1:B1', values: [['機票', 12000]] })
    await upload('red.png', PNG)
    await upload('note.txt', Buffer.from('檔案庫的字').toString('base64'))

    node = await create('app', '測試')
    const agent = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })
    const { token } = await call<{ token: string }>(page, 'agents.issue_token', {
      agentId: agent.id,
      name: null,
      expiresAt: null,
    })
    type App = { repo: string; folder: string; versions: { buildId: string; number: number }[] }
    const get = () => call<App & { live: { url: string } | null }>(page, 'apps.get', { projectId, nodeId: node })
    const { repo, folder } = await get()
    const clone = join(work, 'clone')
    await run(work, ['clone', '-q', repo.replace('://', `://agent:${token}@`), clone])
    const put = (path: string, body: string | Buffer) => {
      mkdirSync(dirname(join(clone, folder, path)), { recursive: true })
      writeFileSync(join(clone, folder, path), body)
    }
    put('aina.json', ainaJson({ read: [places, doc, sheet], write: [trips], files: true }))
    put('src/main.tsx', source({ trips, places, doc, sheet, hidden }))
    put('src/紅.png', Buffer.from(PNG, 'base64'))
    await run(clone, ['add', '-A'])
    await run(clone, ['commit', '-qm', '用到全部'])
    await run(clone, ['push', '-q', 'origin', 'main'])
    const { versions } = await get()
    assert(versions[0]?.number === 2, JSON.stringify(versions))
    await act('apps.publish', { nodeId: node, buildId: versions[0].buildId })
    live = (await get()).live?.url ?? ''
  })

  /** The app's own frame, found again each time: it is a new one after the app is loaded again. */
  const inner = async (tab: Page): Promise<Frame> => {
    const frame = await (await tab.waitForSelector('iframe')).contentFrame()
    assert(frame, 'no app in a frame')
    return frame
  }
  /** After the app was loaded again the frame is a new one, so ask until the right one answers. */
  const whereIs = async (tab: Page, want: string) => {
    let got = ''
    for (let i = 0; i < 60 && got !== want; i++) {
      await tab.waitForTimeout(100)
      got = decodeURI(
        await inner(tab)
          .then((f) => f.locator('#where').innerText({ timeout: 500 }))
          .catch(() => got),
      )
    }
    assert(got === want, `the app is at “${got}”, not “${want}”`)
  }

  for (const [how, at] of [
    ['直接打開', () => live],
    ['嵌在 Aina 裡', () => `${BASE}/p/${projectId}/n/${node}`],
  ] as const) {
    const embedded = how !== '直接打開'
    const { page: tab, context } = await script.open(browser, {
      dark: embedded,
      state: await ann.context.storageState(),
    })
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
    await script.step(tab, `${how}：SDK 的每一種讀寫、監看和圖片`, async () => {
      await tab.goto(at())
      const app = await inner(tab)
      const got = JSON.parse(await app.locator('#results').innerText({ timeout: 40000 })) as Record<string, unknown>
      writeFileSync(join(script.out, `${how}.json`), JSON.stringify(got, null, 1))
      const want: Record<string, unknown> = {
        me: '小安',
        query: ['清水寺'],
        insert: true,
        watch: true,
        'watch-nodes': true,
        update: 7,
        relation: ['京都'],
        sql: [['新的', '京都']],
        write: ['乙', '清水寺', '甲'],
        remove: ['清水寺'],
        doc: '第一天',
        sheet: [['機票', 12000]],
        files: ['note.txt', 'red.png'],
        'file-picture': '255,0,0',
        'own-picture': '255,0,0',
        storage: '1',
        'sent-elsewhere': 0,
      }
      for (const [name, value] of Object.entries(want)) {
        const same = (v: unknown) => JSON.stringify(Array.isArray(v) && name === 'write' ? [...v].sort() : v)
        assert(same(got[name]) === same(value), `${name}: ${JSON.stringify(got[name])}`)
      }
      // @aina/ui asks for the smaller copy of an address fileUrl() made, and the app's page is answered.
      for (const [img, size] of [
        [app.locator('img[alt="一張"]'), 'large'],
        [app.getByRole('list', { name: '照片' }).locator('img'), 'small'],
      ] as const) {
        const src = await img.getAttribute('src')
        assert(src?.endsWith(`?size=${size}`), `${src} does not ask for ${size}`)
        // Both load only once they are near the screen.
        await img.scrollIntoViewIfNeeded()
        let width = 0
        for (let i = 0; i < 100 && width === 0; i++, await tab.waitForTimeout(100))
          width = await img.evaluate((el) => (el as HTMLImageElement).naturalWidth)
        assert(width > 0, `${src} did not load`)
      }
      assert(String(got.undeclared).startsWith('failed: not_found'), String(got.undeclared))
      // Aina's own tree says the same, so it was not only the page that thought so.
      const { total } = await call<{ total: number }>(page, 'database.query', { projectId, nodeId: trips })
      assert(total === 1, `${total} rows are left`)
      const scheme = await tab.locator('iframe').evaluate((e) => getComputedStyle(e).colorScheme)
      const dark = await app.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)
      assert(scheme === 'light dark' && dark === embedded, `the frame is ${scheme}, the app thinks dark: ${dark}`)
      // And what someone does in Aina shows here by itself.
      await act('database.write_rows', { nodeId: trips, rows: [{ cells: { 名稱: '清水寺' } }] })
      await app.locator('#count').getByText('2').waitFor()
      const { rows } = await call<{ rows: { rowId: string }[] }>(page, 'database.query', { projectId, nodeId: trips })
      await act('database.write_rows', { nodeId: trips, rows: [], deletes: [rows.at(-1)?.rowId] })
      await app.locator('#count').getByText('1', { exact: true }).waitFor()
      // A question that is refused says so only for as long as it is the one asked.
      const sorted = app.locator('#sorted')
      await sorted.locator('b').getByText('1', { exact: true }).waitFor()
      await sorted.getByRole('button').click()
      await sorted.locator('b').getByText('不能排').waitFor()
      await sorted.getByRole('button').click()
      await sorted.locator('b').getByText('1', { exact: true }).waitFor({ timeout: 5000 })
    })

    await script.step(tab, `${how}：下載、匯出、選檔和複製，都要人按`, async () => {
      const app = await inner(tab)
      const saved = async (click: () => Promise<void>) => {
        const [download] = await Promise.all([tab.waitForEvent('download'), click()])
        return [download.suggestedFilename(), readFileSync(await download.path(), 'utf8')].join(' ')
      }
      const file = await saved(() => app.locator('#save').click())
      assert(file === 'note.txt 檔案庫的字', file)
      const made = await saved(() => app.getByRole('button', { name: '匯出' }).click())
      assert(made === '匯出.csv a,b', made)
      const [chooser] = await Promise.all([tab.waitForEvent('filechooser'), app.getByLabel('選檔').click()])
      await chooser.setFiles({ name: 'mine.txt', mimeType: 'text/plain', buffer: Buffer.from('電腦裡的字') })
      await app.locator('#picked').getByText('電腦裡的字').waitFor()
      await app.getByRole('button', { name: '複製' }).click()
      await app.locator('#said').getByText('複製了').waitFor()
      assert((await tab.evaluate(() => navigator.clipboard.readText())) === '複製的字', 'copied')
      await script.shot(tab, how)
    })

    await script.step(tab, `${how}：換頁和在 APP 裡重新整理，都留在同一處`, async () => {
      const press = async (name: string) => (await inner(tab)).getByRole('button', { name }).click()
      await press('換到設定')
      await whereIs(tab, '#/設定')
      await press('重新整理')
      await whereIs(tab, '#/設定')
      await press('換到清單')
      await press('重新整理')
      await whereIs(tab, 'list/3?tab=2')
      if (embedded) {
        assert(tab.url() === at(), tab.url())
        return
      }
      assert(tab.url() === `${live}list/3?tab=2`, tab.url())
      await tab.reload()
      await whereIs(tab, 'list/3?tab=2')
      // Someone who is given that address gets the same place.
      const other = await context.newPage()
      await other.goto(`${live}#/%E8%A8%AD%E5%AE%9A`)
      await whereIs(other, '#/設定')
      await other.close()
    })
    await script.step(tab, `${how}：卡片打開那一列的內文，上一頁回到 APP 原來的地方`, async () => {
      const before = tab.url()
      await (await inner(tab)).getByRole('button', { name: '打開筆記' }).click()
      await tab.waitForURL((url) => url.href !== before && url.pathname.startsWith(`/p/${projectId}/n/`))
      await tab.getByRole('region', { name: '欄位' }).waitFor()
      await tab.locator('.bn-editor').getByText('清水寺筆記').waitFor()
      await tab.goBack()
      await whereIs(tab, 'list/3?tab=2')
    })
    await context.close()
  }
  await browser.close()
} finally {
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
script.finish()

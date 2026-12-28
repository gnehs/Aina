/**
 * 「顯示 Immich 相簿」 from decision 28, all the way: the images people run, started with the rights
 * compose.yaml gives them, an app with a server side in the terminal's container, and a stand-in for Immich
 * at another address of the host. 小安 owns it, 小布 brings his own key, 小卡 has none, and an AI partner opens it in the
 * browser container. Between the steps it looks into the containers for processes and for the keys.
 *
 * It needs Docker (DOCKER_HOST may point at another machine whose ports arrive here), so `verify` leaves it out:
 *
 *   bun run --cwd web verify:app-backend
 *   VERIFY_PORT=4000 bun scripts/app-backend-docker.ts    when the default port is taken
 *
 * AINA_TEST_IMAGES: what the images it builds are called. Exits non-zero on any failed step.
 */

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium, type Frame, type Page } from 'playwright'
import { ainaJson } from '../../server/src/testing/aina-json'
import { startStack } from '../../server/src/testing/stack'
import { assert, call, connect, createScript, must, removeSamples, tool, type Viewer } from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 9850)
const BASE = `http://localhost:${PORT}`
const PROJECT = '全家的照片'
const KEYS = { ann: 'verify-only-immich-key-of-ann-0001', bob: 'verify-only-immich-key-of-bob-0002' }
const work = mkdtempSync(join(tmpdir(), 'aina-app-backend-docker-'))
const script = createScript({
  name: 'app-backend-docker',
  // Refused on purpose: no consent, no key, a preview that writes, nothing that runs programs, a login page's
  // question who this is, and the request of a login that ended.
  expected: /Failed to load resource: the server responded with a status of (401|404|409|500|502|503)/,
  pictures: {},
})

/** It says who asked for what, never the key, and writes the request back where it is asked to: a careless service. */
const immich = `
const people = ${JSON.stringify({
  [KEYS.ann]: { name: 'ann', albums: ['京都賞楓', '大阪夜景'] },
  [KEYS.bob]: { name: 'bob', albums: ['露營'] },
})}
const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
Bun.serve({ port: 2283, fetch(req) {
  const { pathname } = new URL(req.url)
  const who = people[req.headers.get('x-api-key')]
  console.log('ASKED ' + JSON.stringify({ who: who?.name ?? null, method: req.method, path: pathname }))
  if (!who) return new Response('no such key', { status: 401 })
  if (pathname === '/api/albums') return Response.json(who.albums.map((albumName, i) => ({ id: who.name + '-' + i, albumName })))
  if (pathname.startsWith('/api/assets/')) return new Response(picture, { headers: { 'content-type': 'image/png' } })
  if (pathname === '/api/favorites') return Response.json({ favorite: true })
  if (pathname === '/api/echo') return Response.json(Object.fromEntries(req.headers))
  return new Response('', { status: 404 })
} })
console.log('immich ready')
`

const page = (title: string) => `
import { api, apiUrl } from '@aina/sdk'
import '@aina/sdk/style.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function App() {
  const [albums, setAlbums] = useState([])
  const [said, setSaid] = useState('讀取中')
  const say = async (res, done) => {
    const got = await res.json()
    setSaid(res.ok ? done(got) : (got.code ?? got.error.code) + '：' + (got.message ?? got.error.message))
  }
  useEffect(() => {
    void api('/api/albums').then((res) => say(res, (got) => (setAlbums(got), got.length + ' 本相簿')))
  }, [])
  return (
    <main>
      <h1>${title}</h1>
      <ul>{albums.map((a) => <li key={a.id}><img src={apiUrl('/api/photos/' + a.id)} alt="" width="40" height="40" />{a.albumName}</li>)}</ul>
      <button onClick={async () => say(await api('/api/favorites', { method: 'POST' }), () => '收藏好了')}>收藏</button>
      <button onClick={async () => say(await api('/api/echo'), (got) => '照抄 ' + JSON.stringify(got))}>照抄</button>
      <button onClick={() => void api('/api/hold')}>停一下</button>
      <button onClick={async () => say(await api('/api/note', { method: 'POST' }), () => '記好了')}>記一筆</button>
      <button onClick={async () => say(await api('/api/churn', { method: 'POST' }), () => '寫完了')}>一直寫</button>
      <button onClick={async () => say(await api('/api/boom'), () => '')}>弄壞</button>
      <p id="said" role="status">{said}</p>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
`

/** It keeps all it is ever given: in variables, in files and in what it prints. That is where the keys are looked for. */
const server = (notes: string) => `
import type { Backend } from '@aina/sdk'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const kept: string[] = [JSON.stringify(process.env)]

export default {
  async scheduled(controller, env) {
    await env.database('${notes}').insert({ 名稱: '定時 ' + controller.cron })
  },
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url)
    const ask = async (path: string, init?: RequestInit) => {
      const res = await env.immich.fetch(path, init)
      const body = new Uint8Array(await res.arrayBuffer())
      kept.push(JSON.stringify([...res.headers]), Buffer.from(body).toString('latin1'))
      return new Response(body, { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? '' } })
    }
    kept.push(request.url, JSON.stringify([...request.headers]))
    try {
      if (pathname === '/api/albums') return await ask('/api/albums')
      const id = pathname.match(/^\\/api\\/photos\\/([\\w-]+)$/)?.[1]
      if (id) return await ask('/api/assets/' + id + '/thumbnail')
      if (pathname === '/api/favorites') return await ask('/api/favorites', { method: 'POST', body: '{}' })
      if (pathname === '/api/echo') return await ask('/api/echo')
      if (pathname === '/api/note') {
        // The script knows by this that the request is under way.
        await ask('/api/started')
        await new Promise((done) => setTimeout(done, 4_000))
        await Promise.allSettled([env.database('${notes}').insert({ 名稱: '一筆' }), ask('/api/late')])
        return Response.json({})
      }
      if (pathname === '/api/churn') {
        for (let i = 0; i < 200; i++) await env.database('${notes}').insert({ 名稱: '第 ' + i + ' 筆' })
        return Response.json({})
      }
      if (pathname === '/api/hold') {
        await ask('/api/echo')
        writeFileSync(join(tmpdir(), 'kept'), kept.join('\\n'))
        console.log(kept.join('\\n'))
        await new Promise((done) => setTimeout(done, 12_000))
        return new Response('done')
      }
    } catch (e) {
      return Response.json({ code: e.code, message: e.message }, { status: 502 })
    }
    throw new Error('沒有這個路徑')
  },
} satisfies Backend
`

const git = (cwd: string, ...args: string[]) =>
  new Promise<string>((resolve, reject) => {
    const env = {
      PATH: process.env.PATH ?? '',
      HOME: work,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Rakazo',
      GIT_AUTHOR_EMAIL: 'agent@example.test',
      GIT_COMMITTER_NAME: 'Rakazo',
      GIT_COMMITTER_EMAIL: 'agent@example.test',
    }
    const proc = spawn('git', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    for (const from of [proc.stdout, proc.stderr]) from.on('data', (b: Buffer) => (said += b.toString()))
    proc.once('close', (code) => (code === 0 ? resolve(said) : reject(new Error(`git ${args[0]}: ${said}`))))
  })

const stack = await startStack({
  name: `aina-app-backend-${process.pid}`,
  images: { name: process.env.AINA_TEST_IMAGES || 'aina-app-backend', platform: null },
  port: PORT,
  beside: ['terminal', 'browser'],
})
try {
  await stack.says(stack.logs.terminal ?? (() => ''), 'backend program ready')
  const service = await stack.service('immich', 2283, immich)
  await stack.says(service.log, 'immich ready')
  type Asked = { who: string | null; method: string; path: string }
  const asked = (): Asked[] =>
    service
      .log()
      .split('\n')
      .flatMap((l) => (l.startsWith('ASKED ') ? [JSON.parse(l.slice(6)) as Asked] : []))
  const written = () => asked().filter((a) => a.method !== 'GET').length

  type Process = { pid: number; uid: number; kept: boolean; found: string[] }
  /**
   * The processes of backends (server/src/backend/users.ts), and what of `words` is in their environment,
   * their arguments, their memory or the files of their user. `kept`: the request the service wrote back was
   * found there, so this did look.
   */
  const backends = async (words: readonly string[] = []): Promise<{ processes: Process[]; folders: string[] }> => {
    const look = `
      const fs = require('node:fs')
      const words = ${JSON.stringify(words)}
      const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(dir + '/' + e.name) : e.isFile() ? [dir + '/' + e.name] : [])
      const folders = fs.existsSync('/usr/aina/run') ? fs.readdirSync('/usr/aina/run').filter((n) => /^\\d+$/.test(n)) : []
      const processes = fs.readdirSync('/proc').filter((n) => /^\\d+$/.test(n)).flatMap((pid) => {
        let uid
        try { uid = Number(fs.readFileSync('/proc/' + pid + '/status', 'utf8').match(/^Uid:\\s+(\\d+)/m)[1]) } catch { return [] }
        if (uid < 40000 || uid > 59999) return []
        const found = new Set()
        let kept = false
        const search = (where, bytes) => {
          if (bytes.includes('"x-api-key":"')) kept = true
          for (const w of words) if (bytes.includes(w)) found.add(where + ' ' + w)
        }
        if (words.length) {
          for (const f of ['environ', 'cmdline']) search(f, fs.readFileSync('/proc/' + pid + '/' + f))
          for (const f of [...files('/usr/aina').filter((f) => f.includes('/' + uid + '/')), ...files('/dev/shm')]) search(f, fs.readFileSync(f))
          const mem = fs.openSync('/proc/' + pid + '/mem', 'r')
          for (const line of fs.readFileSync('/proc/' + pid + '/maps', 'utf8').split('\\n')) {
            const [, from, to] = line.match(/^([0-9a-f]+)-([0-9a-f]+) r/) ?? []
            if (!from) continue
            const end = parseInt(to, 16)
            for (let at = parseInt(from, 16); at < end; at += (1 << 22) - 256) {
              const piece = Buffer.alloc(Math.min(1 << 22, end - at))
              try { search('memory', piece.subarray(0, fs.readSync(mem, piece, 0, piece.length, at))) } catch { break }
            }
          }
        }
        return [{ pid: Number(pid), uid, kept, found: [...found] }]
      })
      console.log(JSON.stringify({ processes, folders }))`
    const { code, out } = await stack.exec('terminal', ['bun', '-e', look], { rights: true })
    if (code !== 0) throw new Error(`looking at the backends: ${out}`)
    return JSON.parse(out.split('\n').at(-1) ?? '')
  }
  const until = async <T>(what: string, check: () => Promise<T | null | false>, ms = 15_000): Promise<T> => {
    for (const end = Date.now() + ms; ; await Bun.sleep(250)) {
      const found = await check()
      if (found) return found
      assert(Date.now() < end, `never: ${what}`)
    }
  }
  /** What a partner's browser_read calls a button. */
  const ref = (name: string, of: string) => of.match(new RegExp(`button "${name}"[^\\n]*?\\b(e\\d+)\\b`))?.[1]
  const allGone = () =>
    until('no backend is left', async () => {
      const { processes, folders } = await backends()
      return processes.length + folders.length === 0
    })

  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await script.open(browser)
  const bob = await script.open(browser)
  const carol = await script.open(browser)
  /** Where 小安's own actions are sent from: an app's page may not reach them. */
  const desk = await ann.page.context().newPage()
  let projectId = ''
  let node = ''
  let notes = ''
  let folder = ''
  let live = ''
  let agentId = ''
  let mcp: Awaited<ReturnType<typeof connect>>
  const clone = join(work, 'clone')
  const place = () => `${service.host}:${service.port}`
  const nodeUrl = () => `${BASE}/p/${projectId}/n/${node}`

  const act = async <T>(name: string, input: object) => {
    const { basis } = await call<{ basis: number }>(desk, 'projects.get', { projectId })
    return call<T>(desk, name, { projectId, basis, ...input })
  }
  type App = {
    repo: string
    folder: string
    live: { url: string; number: number; buildId: string } | null
    versions: { buildId: string; number: number; previewUrl: string }[]
    access: { exposes: { id: string }[] }
  }
  const get = () => call<App>(desk, 'apps.get', { projectId, nodeId: node })
  const push = async (files: Record<string, string>) => {
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(clone, folder, path)), { recursive: true })
      writeFileSync(join(clone, folder, path), body)
    }
    await git(clone, 'add', '-A')
    await git(clone, 'commit', '-qm', '改')
    return git(clone, 'push', 'origin', 'main')
  }
  const inner = async (tab: Page): Promise<Frame> => {
    const frame = await (await tab.waitForSelector('iframe')).contentFrame()
    assert(frame, 'no app in a frame')
    return frame
  }
  /** Opens the app and waits until it says `words`. */
  const opens = async (tab: Page, url: string, words: string) => {
    await tab.goto(url)
    await shows(tab, words)
  }
  const shows = async (tab: Page, words: string) => {
    const status = (await inner(tab)).getByRole('status')
    await status
      .filter({ hasText: words })
      .waitFor()
      .catch(async () => {
        throw new Error(`the app says 「${await status.innerText()}」 and not ${words}\n${JSON.stringify(asked())}`)
      })
  }
  const press = async (tab: Page, name: string) => (await inner(tab)).getByRole('button', { name }).click()
  const albums = async (tab: Page) => (await (await inner(tab)).getByRole('listitem').allTextContents()).join('、')
  const details = (p: Page) => p.locator('#node-details')
  const connections = async (p: Page) => {
    await p.goto(nodeUrl())
    const button = p.getByRole('button', { name: '詳細資訊', exact: true })
    await button.waitFor()
    if (!(await details(p).isVisible())) await button.click()
    await details(p).getByRole('heading', { name: '連接', exact: true }).waitFor()
  }
  const pasteKey = async (p: Page, key: string) => {
    await connections(p)
    await details(p).getByLabel(`你的 ${place()} 金鑰`).fill(key)
    await details(p).getByRole('button', { name: '儲存金鑰' }).click()
    await details(p).getByText('已貼上你的金鑰').waitFor()
  }
  const join_ = async (who: Viewer, username: string, displayName: string) => {
    const { path } = await call<{ path: string }>(desk, 'admin.create_invite', { username, isAdmin: false })
    await who.page.goto(`${BASE}${path}`)
    await who.page.locator('input[name="displayName"]').fill(displayName)
    await who.page.locator('input[name="password"]').fill('correct horse battery')
    await who.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(who.page)
    await call(desk, 'members.add', { projectId, username, role: 'use' })
  }

  await script.step(ann.page, '準備：三個人、一個 AI 夥伴，管理員把 Immich 開放給平台代發', async () => {
    const setup = stack.logs.aina().match(/https?:\/\/\S+\/auth\/setup\/\S+/)?.[0]
    assert(setup, 'no setup link in the startup log')
    await ann.page.goto(setup)
    await ann.page.locator('input[name="username"]').fill('ann')
    await ann.page.locator('input[name="displayName"]').fill('小安')
    await ann.page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(ann.page)
    await desk.goto(BASE)
    projectId = (await call<{ id: string }>(desk, 'projects.create', { name: PROJECT })).id
    node = (await act<{ id: string }>('tree.create_node', { parentId: null, kind: 'app', title: '相簿' })).id
    await act('tree.create_node', { parentId: null, kind: 'browser', title: '瀏覽器' })
    notes = (await act<{ id: string }>('tree.create_node', { parentId: null, kind: 'database', title: '筆記' })).id
    await join_(bob, 'bob', '小布')
    await join_(carol, 'carol', '小卡')
    await call(desk, 'admin.open_address', {
      host: service.host,
      ports: [service.port],
      browser: false,
      terminal: false,
      automation: true,
    })
    agentId = (await call<{ id: string }>(desk, 'agents.create', { name: 'Rakazo' })).id
    const { token } = await call<{ token: string }>(desk, 'agents.issue_token', {
      agentId,
      name: null,
      expiresAt: null,
    })
    mcp = await connect(`${BASE}/mcp`, token)
    const app = await get()
    folder = app.folder
    await git(work, 'clone', '-q', app.repo.replace('://', `://agent:${token}@`), clone)
  })

  await script.step(ann.page, '載入就出錯的後端建置失敗，錯誤指到原始碼的那一行；改好就建好', async () => {
    const connected = {
      immich: { url: `http://${service.host}:${service.port}`, key: 'each', header: 'x-api-key', write: true },
    }
    const broken = await push({
      'aina.json': ainaJson({ write: [notes], connect: connected }),
      'src/main.tsx': page('相簿'),
      'server/index.ts': `const later: string = '晚點'\n\nthrow new Error('還沒寫完' + later)\nexport default { fetch() {} }\n`,
    })
    assert(broken.includes('還沒寫完晚點') && /server\/index\.ts:3:\d+/.test(broken), broken)
    const mended = await push({ 'server/index.ts': server(notes) })
    assert(mended.includes('建置成功'), mended)
  })

  await script.step(ann.page, '預覽：同意前連不到；同意並貼金鑰後看得到自己的相簿，只能 GET', async () => {
    const preview = (await get()).versions[0]?.previewUrl ?? ''
    await opens(ann.page, preview, 'not_agreed')
    assert(asked().length === 0, 'something reached Immich before it was agreed to')
    await connections(ann.page)
    await details(ann.page)
      .getByRole('button', { name: `同意：${place()}（immich）`, exact: true })
      .click()
    await opens(ann.page, preview, 'not_connected')
    await pasteKey(ann.page, KEYS.ann)
    await opens(ann.page, preview, '2 本相簿')
    assert((await albums(ann.page)) === '京都賞楓、大阪夜景', await albums(ann.page))
    const wide = await (await inner(ann.page))
      .locator('img')
      .first()
      .evaluate(async (img: HTMLImageElement) => {
        await img.decode()
        return img.naturalWidth
      })
    assert(wide === 1, `the picture is ${wide} wide`)
    await press(ann.page, '收藏')
    await shows(ann.page, 'not_allowed')
    assert(written() === 0, 'a preview wrote to Immich')
    await press(ann.page, '弄壞')
    await shows(ann.page, '沒有這個路徑')
    const said = await (await inner(ann.page)).getByRole('status').innerText()
    assert(/server\/index\.ts:\d+:\d+/.test(said), said)
  })

  await script.step(ann.page, '上線：兩個人各看各的相簿，沒貼金鑰的人看到 not_connected，上線版可以寫', async () => {
    const { versions } = await get()
    await act('apps.publish', { nodeId: node, buildId: versions[0]?.buildId })
    const app = await get()
    live = app.live?.url ?? ''
    await call(desk, 'apps.set_access', {
      projectId,
      nodeId: node,
      level: 'members',
      buildId: app.live?.buildId,
      shown: app.access.exposes.map((e) => e.id),
    })
    await opens(bob.page, live, 'not_connected')
    await pasteKey(bob.page, KEYS.bob)
    await Promise.all([
      opens(ann.page, live, '2 本相簿'),
      opens(bob.page, live, '1 本相簿'),
      opens(carol.page, live, 'not_connected'),
    ])
    assert((await albums(ann.page)) === '京都賞楓、大阪夜景', await albums(ann.page))
    assert((await albums(bob.page)) === '露營', await albums(bob.page))
    assert((await albums(carol.page)) === '', await albums(carol.page))
    await press(bob.page, '收藏')
    await shows(bob.page, '收藏好了')
    const last = asked().at(-1)
    assert(last?.who === 'bob' && last.method === 'POST', JSON.stringify(last))
    // An error of the live version says nothing of the program.
    await press(bob.page, '弄壞')
    await shows(bob.page, '後端發生錯誤（編號')
    assert(!(await (await inner(bob.page)).getByRole('status').innerText()).includes('沒有這個路徑'), 'it said why')
    await script.shot(ann.page, 'albums-of-ann')
    await script.shot(carol.page, 'not-connected')
  })

  await script.step(ann.page, '金鑰不在後端：對方照抄回來的被遮住，環境、參數、暫存檔和記憶體都找不到', async () => {
    await allGone()
    await press(ann.page, '照抄')
    await shows(ann.page, '照抄')
    const echoed = await (await inner(ann.page)).getByRole('status').innerText()
    assert(echoed.includes('x-api-key') && !echoed.includes(KEYS.ann), echoed)
    await Promise.all([press(ann.page, '停一下'), press(bob.page, '停一下')])
    const two = await until('two backends with what they kept', async () => {
      const { processes } = await backends(Object.values(KEYS))
      return processes.filter((p) => p.kept).length === 2 && processes
    })
    assert(new Set(two.map((p) => p.uid)).size === two.length, `one user for two people: ${JSON.stringify(two)}`)
    const found = two.flatMap((p) => p.found)
    assert(found.length === 0, `a key is with a backend: ${found.join(', ')}`)
  })

  await script.step(ann.page, '沒人用之後，後端的程序和資料夾都不在', async () => {
    await allGone()
    await opens(ann.page, live, '2 本相簿')
    assert((await backends()).processes.length > 0, 'nothing ran where it was looked for')
    await allGone()
  })

  await script.step(ann.page, '收回同意就停，再同意就恢復', async () => {
    await connections(ann.page)
    await details(ann.page)
      .getByRole('button', { name: `收回同意：${place()}（immich）`, exact: true })
      .click()
    await details(ann.page)
      .getByRole('button', { name: `同意：${place()}（immich）`, exact: true })
      .waitFor()
    const before = asked().length
    await opens(bob.page, live, 'not_agreed')
    await opens(ann.page, live, 'not_agreed')
    assert(asked().length === before, 'something still reached Immich')
    await connections(ann.page)
    await details(ann.page)
      .getByRole('button', { name: `同意：${place()}（immich）`, exact: true })
      .click()
    await details(ann.page)
      .getByRole('button', { name: `收回同意：${place()}（immich）`, exact: true })
      .waitFor()
    await opens(bob.page, live, '1 本相簿')
  })

  await script.step(ann.page, '新版上線後畫面和後端一起換，換回上一版也一起回去', async () => {
    const first = (await get()).live
    const said = await push({
      'src/main.tsx': page('新的相簿'),
      'server/index.ts': server(notes).replace(
        "return await ask('/api/albums')",
        "return Response.json([{ id: 'ann-0', albumName: '第二版的後端' }])",
      ),
    })
    assert(said.includes('建置成功'), said)
    await act('apps.publish', { nodeId: node, buildId: (await get()).versions[0]?.buildId })
    await press(bob.page, '照抄')
    await shows(bob.page, 'updated')
    const heading = async () => (await inner(bob.page)).getByRole('heading').innerText()
    await opens(bob.page, live, '1 本相簿')
    assert((await heading()) === '新的相簿' && (await albums(bob.page)) === '第二版的後端', await albums(bob.page))
    await act('apps.publish', { nodeId: node, buildId: first?.buildId })
    await opens(bob.page, live, '1 本相簿')
    assert((await heading()) === '相簿' && (await albums(bob.page)) === '露營', await albums(bob.page))
  })

  await script.step(ann.page, 'AI 夥伴用主人的金鑰看得到主人的相簿，上線版也只能 GET，看不到金鑰', async () => {
    type Read = { tab: string; page: string }
    const args = { projectId, reason: '看看相簿出不出得來' }
    const app = { nodeId: node, version: 'live' }
    const { tab } = must(await tool<Read>(mcp, 'browser_open', { projectId, app }))
    const reads = (words: string) =>
      until(`the partner reads ${words}`, async () => {
        const { page: shown } = must(await tool<Read>(mcp, 'browser_read', { projectId, tab }))
        return shown.includes(words) && shown
      })
    const seen = await reads('大阪夜景')
    const before = written()
    const clicks = async (name: string) => {
      const which = ref(name, seen)
      assert(which, `no button ${name} in:\n${seen}`)
      must(await tool(mcp, 'browser_act', { ...args, tab, action: 'click', ref: which }))
    }
    await clicks('收藏')
    await reads('not_allowed')
    assert(written() === before, 'the partner wrote to Immich')
    await clicks('照抄')
    const echoed = await reads('照抄 ')
    assert(asked().at(-1)?.who === 'ann', JSON.stringify(asked().at(-1)))
    const network = JSON.stringify(await tool(mcp, 'browser_devtools', { projectId, tab, show: 'network' }))
    const info = JSON.stringify(await tool(mcp, 'get_app', { projectId, nodeId: node }))
    for (const key of Object.values(KEYS))
      assert(![echoed, network, info].join().includes(key), 'the partner saw a key')
  })

  await script.step(
    ann.page,
    '開發中把後端寫壞，call_app 和開發頁都說檔名和行號；改好後下一個請求就是新的，aina-dev 一直在',
    async () => {
      type Ran = { id: string; running?: boolean; exitCode?: number; output: string }
      type Asked = { status: number; error?: string; body?: string }
      await act('tree.create_node', { parentId: null, kind: 'terminal', title: '終端機' })
      const reason = '在開發中改後端'
      const sh = async (command: string) => {
        const ran = must(await tool<Ran>(mcp, 'run_command', { projectId, reason, command }))
        assert(ran.exitCode === 0, `${command}: ${JSON.stringify(ran)}`)
        return ran.output
      }
      const file = `${folder}/server/index.ts`
      const dev = await tool<Ran>(mcp, 'run_command', {
        ...{ projectId, reason, waitSeconds: 2 },
        command: `cd ~/app/${folder} && aina-dev`,
      })
      const { id } = must(dev)
      const running = async () => {
        const now = must(await tool<Ran>(mcp, 'check_command', { projectId, id, waitSeconds: 0 }))
        assert(now.running === true, `aina-dev is gone: ${JSON.stringify(now)}`)
      }
      const askDev = async () =>
        must(await tool<Asked>(mcp, 'call_app', { projectId, nodeId: node, version: 'dev', path: '/api/albums' }))
      const first = await until(
        'the server in development answers',
        async () => {
          const got = await askDev()
          return got.status === 200 && got
        },
        60_000,
      )
      assert(first.body?.includes('第二版的後端'), JSON.stringify(first))
      const devPage = `${BASE}/app/${folder.replace('apps/', '')}/dev/`
      await opens(ann.page, devPage, '1 本相簿')

      const lines = Number(await sh(`wc -l < ~/app/${file}`))
      await sh(`printf 'const x = {{\\n' >> ~/app/${file}`)
      // The file really changed, or what follows would say nothing about Aina.
      const tail = await sh(`tail -n 1 ~/app/${file}`)
      assert(tail.trim() === 'const x = {{', `not written: ${tail}`)
      const where = `${file}:${lines + 1}:`
      const broken = await askDev()
      assert(broken.status === 500 && broken.error === 'build' && broken.body?.includes(where), JSON.stringify(broken))
      await opens(ann.page, devPage, where)
      await running()

      await sh(`sed -i '$d' ~/app/${file} && sed -i 's/第二版的後端/修好的後端/' ~/app/${file}`)
      const mended = await sh(`grep -c 修好的後端 ~/app/${file}; grep -c 'const x = {{' ~/app/${file} || true`)
      assert(mended.trim().split('\n').join() === '1,0', `not mended: ${mended}`)
      const next = await askDev()
      assert(next.status === 200 && next.body?.includes('修好的後端'), JSON.stringify(next))
      await opens(ann.page, devPage, '1 本相簿')
      assert((await albums(ann.page)) === '修好的後端', await albums(ann.page))
      await running()
      // Left open, the page would go on asking for the server that is stopped next.
      await ann.page.goto(nodeUrl())
      must(await tool(mcp, 'check_command', { projectId, id, stop: true }))
    },
  )

  /** What `POST api/note` does first, and last: it writes a row and asks Immich, four seconds later. */
  const starts = () => asked().filter((a) => a.path === '/api/started').length
  const late = () => asked().filter((a) => a.path === '/api/late').length
  const rows = async () => (await call<{ total: number }>(desk, 'database.query', { projectId, nodeId: notes })).total

  await script.step(
    ann.page,
    'AI 夥伴的請求進行到一半，人接手、暫停、關掉瀏覽器或作廢 token，後端就不能再寫也不能往外送',
    async () => {
      type Read = { tab: string; page: string }
      const begin = async () => {
        const app = { nodeId: node, version: 'live' }
        const { tab } = must(await tool<Read>(mcp, 'browser_open', { projectId, app }))
        const button = await until('the partner sees the button', async () => {
          const { page: seen } = must(await tool<Read>(mcp, 'browser_read', { projectId, tab }))
          return ref('記一筆', seen)
        })
        const before = starts()
        must(await tool(mcp, 'browser_act', { projectId, reason: '記一筆', tab, action: 'click', ref: button }))
        await until('the request is under way', async () => starts() > before)
      }
      const control = (to: string) => () => call(desk, 'browser.control', { projectId, agentId, to })
      const browses = (canBrowse: boolean) => () =>
        call(desk, 'agents.update', { agentId, name: 'Rakazo', canCreateProjects: true, canBrowse })
      const revoke = async () => {
        const { agents } = await call<{ agents: { id: string; tokens: { id: string }[] }[] }>(desk, 'agents.list', {})
        const tokens = agents.find((a) => a.id === agentId)?.tokens ?? []
        assert(tokens.length > 0, 'no token to take back')
        for (const t of tokens) await call(desk, 'agents.revoke_token', { tokenId: t.id })
      }

      await begin()
      await until('it writes and asks when nobody stops it', async () => (await rows()) === 1 && late() === 1)
      const ways: [string, () => Promise<unknown>, (() => Promise<unknown>) | null][] = [
        ['take', control('take'), control('give_back')],
        ['pause', control('pause'), control('resume')],
        ['no browser', browses(false), browses(true)],
        ['no token', revoke, null],
      ]
      for (const [what, stop, on] of ways) {
        await begin()
        await stop()
        await Bun.sleep(6_000)
        const after = [await rows(), late()]
        assert(after.join() === '1,1', `after ${what} the backend still did something: rows, requests = ${after}`)
        await on?.()
      }
    },
  )

  await script.step(ann.page, '同一個人兩個登入：一個登出，它的請求停下，另一個照常做完', async () => {
    const second = await script.open(browser)
    await second.page.goto(BASE)
    await second.page.locator('input[name="username"]').fill('bob')
    await second.page.locator('input[name="password"]').fill('correct horse battery')
    await second.page.getByRole('button', { name: '登入', exact: true }).click()
    const desk2 = await second.page.context().newPage()
    await until('the second login is there', async () => {
      await desk2.goto(BASE)
      return call(desk2, 'account.me', {}).catch(() => null)
    })
    await opens(bob.page, live, '1 本相簿')
    await opens(second.page, live, '1 本相簿')
    const [before, sent, begun] = [await rows(), late(), starts()]
    await press(bob.page, '記一筆')
    await press(second.page, '記一筆')
    await until('both are under way', async () => starts() === begun + 2)
    await call(desk2, 'account.logout', {})
    await shows(second.page, 'not_found')
    await shows(bob.page, '記好了')
    await Bun.sleep(2_000)
    const after = [(await rows()) - before, late() - sent]
    assert(after.join() === '1,1', `rows, requests = ${after}`)
    await second.page.context().close()
  })

  await script.step(ann.page, '倒回時後端正在寫：程序都停了才動資料，之後沒有東西再寫進來', async () => {
    const point = await call<{ id: string }>(desk, 'timemachine.create_restore_point', { projectId, name: '寫之前' })
    const before = await rows()
    await press(bob.page, '一直寫')
    await until('it writes', async () => (await rows()) > before + 3)
    await call(desk, 'timemachine.rewind', { projectId, pointId: point.id })
    const { processes } = await backends()
    assert(processes.length === 0, `still there when the rewind was done: ${JSON.stringify(processes)}`)
    assert((await rows()) === before, `${await rows()} rows and not ${before}`)
    await Bun.sleep(3_000)
    assert((await rows()) === before, 'something wrote after the rewind')
    await opens(bob.page, live, '1 本相簿')
  })

  await script.step(ann.page, '管理員關掉後端就停，畫面說原因；打開就恢復', async () => {
    const turn = (on: string | null) =>
      call(desk, 'admin.update_server_settings', { changes: { 'backend.on': on }, accept: [] })
    await turn('off')
    await opens(bob.page, live, '管理員在「設定」關掉了 APP 的後端')
    await ann.page.goto(nodeUrl())
    await ann.page.getByText('管理員在「設定」關掉了 APP 的後端').first().waitFor()
    await allGone()
    await turn(null)
    await opens(bob.page, live, '1 本相簿')
  })

  await script.step(ann.page, '金鑰不在 /data 的任何檔案，也不在任何一個容器的紀錄', async () => {
    // As one who may read every file: whatever it says instead of a path is a file it did not look into.
    const holding = async (words: string) => {
      const look = ['find', '/data', '/tmp', '-type', 'f', '-exec', 'grep', '-lF', '--', words, '{}', '+']
      return (await stack.exec('aina', look, { rights: true })).out
    }
    assert((await holding(PROJECT)).includes('/data/aina.db'), 'the search does not find what is there')
    for (const key of Object.values(KEYS)) {
      const where = await holding(key)
      assert(where === '', `a key is in ${where}`)
      for (const [name, log] of Object.entries(stack.logs))
        assert(!log?.().includes(key), `a key is in the log of ${name}`)
    }
  })

  await script.step(ann.page, '終端機服務停掉：APP 說後端現在不能執行，畫面照常打開', async () => {
    await stack.halt('terminal')
    await opens(bob.page, live, '終端機服務沒有回應')
  })

  await script.step(ann.page, '重開錯過的排程，終端機比 aina 晚開也會自己補跑，只跑一次', async () => {
    type Run = { state: string; attempts: number; endedAt: string | null; problem: { code: string } | null }
    // Two minutes on at most, once a day: it comes up once, while nothing runs.
    const at = new Date(Math.ceil(Date.now() / 60_000 + 0.5) * 60_000)
    const source = { kind: 'cron', cron: `${at.getUTCMinutes()} ${at.getUTCHours()} * * *`, timezone: 'UTC' }
    const { id } = await call<{ id: string }>(desk, 'automation.save', {
      ...{ projectId, name: '每天記一筆', source, action: { kind: 'app', nodeId: node } },
    })
    const runs = async () => (await call<{ runs: Run[] }>(desk, 'automation.runs', { projectId, triggerId: id })).runs
    const before = await rows()
    assert((await runs()).length === 0, 'it ran before its time')
    // A page that is open would go on asking aina while it is not there.
    for (const p of [ann.page, bob.page, carol.page, desk]) await p.goto('about:blank')
    await stack.halt('aina')
    await Bun.sleep(at.getTime() - Date.now() + 5_000)
    await stack.says(await stack.resume('aina'), 'listening on')
    await desk.goto(BASE)
    await Bun.sleep(12_000)
    const [waiting] = await runs()
    assert(
      waiting && waiting.attempts > 0 && waiting.endedAt === null,
      `without the terminal: ${JSON.stringify(waiting)}`,
    )
    await stack.says(await stack.resume('terminal'), 'backend program ready')
    const [done] = await until('it ran', async () => (await runs())[0]?.state === 'done' && runs(), 120_000)
    assert(done && done.attempts > 1 && done.problem === null, JSON.stringify(done))
    assert((await runs()).length === 1 && (await rows()) === before + 1, `${await rows()} rows after ${before}`)
  })

  await browser.close()
} finally {
  await stack.stop()
  rmSync(work, { recursive: true, force: true })
}
script.finish()

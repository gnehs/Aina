/**
 * Pictures in docs (decision 37) in headless Chromium against a real server, with a real MCP client. 小安
 * pastes a screenshot and drops two photos, which go to the file library with a progress line; an upload
 * the server refuses leaves no block and goes through on 重試. Text copied from another site brings links,
 * and nothing is fetched from it. A picture comes from the library through 「/」 and through the button, gets
 * alt text and a width, and keeps its room while its bytes are on the way. The agent writes one in
 * Markdown. A new version of a file leaves the doc showing the one it names; a deleted file shows a quiet line
 * with no name in it. A phone, light and dark. Then the keyboard alone, a paste into another project, and a
 * plain HTTP address on a LAN name.
 *
 * Screenshots go to web/out/doc-images/, the chosen ones to docs/decisions/assets/doc-images-*.png. Exits
 * non-zero on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-doc-images.ts    when the default port is taken
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { chromium, type Page } from 'playwright'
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
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3990)
const BASE = `http://localhost:${PORT}`
const AGENT = 'Rakazo'
const SECRET = '內部樓層圖'

const { step, open, shot, finish } = createScript({
  name: 'doc-images',
  // The upload this script has the server refuse; BlockNote's own drop handler, which warns when a file is let
  // go while a picture is selected and then carries on; and the policy stopping the editor's copy of a picture
  // from loading its aina:// address (decision 37).
  expected: /status of 413|TextSelection endpoint not pointing into|image 'aina:\/\/|img-src blocked aina/,
  pictures: {
    uploading: 'doc-images-uploading',
    written: 'doc-images-written',
    picker: 'doc-images-picker',
    settings: 'doc-images-settings',
    quiet: 'doc-images-quiet',
    'desktop-dark': 'doc-images-dark',
    'mobile-picker': 'doc-images-mobile-picker',
    'mobile-dark': 'doc-images-mobile-dark',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-doc-images-'))
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' })

/** A drawn picture as PNG bytes, so it is real and has something to look at. */
const drawn = (page: Page, width: number, height: number, hue: number) =>
  page.evaluate(
    ([w, h, c]) => {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const g = canvas.getContext('2d') as CanvasRenderingContext2D
      g.fillStyle = `hsl(${c} 45% 70%)`
      g.fillRect(0, 0, w, h)
      g.fillStyle = `hsl(${c} 45% 35%)`
      g.beginPath()
      g.moveTo(0, h)
      g.lineTo(w * 0.35, h * 0.35)
      g.lineTo(w * 0.6, h * 0.75)
      g.lineTo(w * 0.75, h * 0.55)
      g.lineTo(w, h)
      g.fill()
      return canvas.toDataURL('image/png').split(',')[1] ?? ''
    },
    [width, height, hue] as const,
  )

/** A paste or a drop, as the browser would send it to what has the cursor or lies under the pointer. */
async function give(
  page: Page,
  how: 'paste' | 'drop',
  data: { files?: { name: string; type: string; base64: string }[]; html?: string; text?: string },
) {
  await page.evaluate(
    ([kind, given]) => {
      const transfer = new DataTransfer()
      for (const f of given.files ?? []) {
        const bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))
        transfer.items.add(new File([bytes], f.name, { type: f.type }))
      }
      if (given.html) transfer.setData('text/html', given.html)
      if (given.text) transfer.setData('text/plain', given.text)
      const editor = document.querySelector('.bn-editor') as HTMLElement
      if (kind === 'paste') {
        editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
        return
      }
      const last = [...editor.querySelectorAll('.bn-block-outer')].at(-1) as HTMLElement
      const at = last.getBoundingClientRect()
      const where = { clientX: at.left + 20, clientY: at.top + at.height / 2 }
      for (const type of ['dragover', 'drop']) {
        const init = { dataTransfer: transfer, bubbles: true, cancelable: true, ...where }
        last.dispatchEvent(new DragEvent(type, init))
      }
    },
    [how, data] as const,
  )
}

/** Every picture on the page has its bytes. */
const loaded = (page: Page, count: number) =>
  page.waitForFunction(
    (n) => {
      const all = [...document.querySelectorAll<HTMLImageElement>('.doc-image img')]
      return all.length === n && all.every((i) => i.complete && i.naturalWidth > 0)
    },
    count,
    { timeout: 10000 },
  )

const saved = (page: Page) => page.locator('.save-status', { hasText: '已儲存' }).waitFor()

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  const outside: string[] = []
  page.on('request', (r) => {
    if (!r.url().startsWith(BASE) && !/^(data|blob):/.test(r.url())) outside.push(r.url())
  })
  let projectId = ''
  let nodeId = ''
  let mcp: Client | null = null
  const read = async () => (await call<{ markdown: string }>(page, 'doc.read', { projectId, nodeId })).markdown
  const library = async () =>
    (await call<{ files: { id: string; folder: string; name: string }[] }>(page, 'files.list', { projectId })).files
  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const images = page.locator('.doc-image img')
  const editor = page.locator('.bn-editor')
  /** From the details, for whoever does not know the slash menu. */
  async function insertPicture(p: Page) {
    await p.getByRole('button', { name: '詳細資訊', exact: true }).click()
    await p.locator('#node-details').getByRole('button', { name: '插入圖片' }).click()
  }
  // A click on a picture selects it, and a paste would take its place: Enter makes a line after it first.
  const endOfDoc = async () => {
    const last = editor.locator('.bn-block-content').last()
    await last.click()
    if ((await last.getAttribute('data-content-type')) === 'image') await page.keyboard.press('Enter')
  }

  await step(page, '小安寫一段文字，貼上一張截圖：上傳中有進度，存進檔案庫，文件只記編號', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    const node = { projectId, basis: await basis(), parentId: null, kind: 'doc', title: '遊記' }
    nodeId = (await call<{ id: string }>(page, 'tree.create_node', node)).id
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await editor.click()
    await page.keyboard.type('第一天去伏見稻荷。')
    await page.keyboard.press('Enter')
    const held = Promise.withResolvers<void>()
    await page.route('**/api/files/uploads/**', async (route) => {
      await held.promise
      await route.continue()
    })
    await give(page, 'paste', {
      files: [{ name: 'image.png', type: 'image/png', base64: await drawn(page, 900, 600, 20) }],
    })
    // The doc itself says how it is getting on, so the upload panel does not while the doc is open.
    const mine = page.locator('.doc-uploads li').filter({ hasText: /圖片-\w{8}\.png/ })
    await mine.getByRole('progressbar').waitFor()
    assert((await mine.count()) === 1, 'one picture, one line')
    assert((await page.locator('.uploads').count()) === 0, 'the upload panel says it a second time')
    assert((await images.count()) === 0, 'a block was made before the upload ended')
    await shot(page, 'uploading')
    held.resolve()
    await loaded(page, 1)
    await page.unroute('**/api/files/uploads/**')
    await saved(page)
    const md = await read()
    assert(/!\[\]\(aina:\/\/file\/fl_\w+\/1\?size=900x600\)/.test(md), md)
    assert(!md.includes('base64') && !md.includes('data:'), md)
    const [file] = await library()
    assert(file?.folder === '文件圖片' && /^圖片-\w{8}\.png$/.test(file.name), JSON.stringify(file))
    const box = await images.first().boundingBox()
    assert(box && Math.abs(box.width / box.height - 1.5) < 0.02 && box.width < 900, JSON.stringify(box))
  })

  await step(page, '貼上後接著打的字在圖片下面；點選圖片再打字或組字，也不會取代它', async () => {
    const lines = () =>
      editor
        .locator('.bn-block-content')
        .evaluateAll((all) =>
          all.map((b) => (b.getAttribute('data-content-type') === 'image' ? '圖' : (b.textContent ?? ''))).join('|'),
        )
    await page.keyboard.type('最下面')
    assert((await lines()) === '第一天去伏見稻荷。|圖|最下面', await lines())
    await images.first().click()
    await page.keyboard.press('a')
    assert((await lines()) === '第一天去伏見稻荷。|圖|a|最下面', await lines())
    await images.first().click()
    // What an input method does: a key it takes, then the words.
    const key = { type: 'rawKeyDown', windowsVirtualKeyCode: 229, key: 'Process' } as const
    await ann.cdp.send('Input.dispatchKeyEvent', key)
    await ann.cdp.send('Input.imeSetComposition', { text: 'ㄕㄢ', selectionStart: 2, selectionEnd: 2 })
    await ann.cdp.send('Input.insertText', { text: '山' })
    assert((await lines()) === '第一天去伏見稻荷。|圖|山|a|最下面', await lines())
    await saved(page)
  })

  await step(page, '拖進兩張照片，照放下的順序插入', async () => {
    const files = [
      { name: '鳥居.png', type: 'image/png', base64: await drawn(page, 640, 480, 140) },
      { name: '竹林.png', type: 'image/png', base64: await drawn(page, 480, 640, 100) },
    ]
    await give(page, 'drop', { files })
    await loaded(page, 3)
    await saved(page)
    const names = new Map((await library()).map((f) => [f.id, f.name]))
    const order = [...(await read()).matchAll(/aina:\/\/file\/(fl_\w+)/g)].map((m) => names.get(m[1] ?? ''))
    assert(order[1]?.startsWith('鳥居-') && order[2]?.startsWith('竹林-'), order.join())
  })

  await step(page, '上傳被拒絕時不留下區塊，按重試就好', async () => {
    await page.route('**/api/files/uploads/**', (route) =>
      route.fulfill({ status: 413, json: { ok: false, error: { code: 'too_large', message: '檔案太大' } } }),
    )
    await give(page, 'paste', {
      files: [{ name: 'image.png', type: 'image/png', base64: await drawn(page, 300, 200, 260) }],
    })
    await page.getByText(/沒傳成功：檔案太大/).waitFor()
    assert((await images.count()) === 3, 'a failed upload left a block')
    await page.unroute('**/api/files/uploads/**')
    await page.locator('.doc-uploads').getByRole('button', { name: '重試' }).click()
    await loaded(page, 4)
    await page.locator('.doc-uploads').waitFor({ state: 'detached' })
    await saved(page)
  })

  await step(page, '從別的網站貼來的圖片變成連結，什麼都沒有去抓', async () => {
    await endOfDoc()
    await give(page, 'paste', {
      html: '<p>看這個</p><img src="https://pictures.example.invalid/a.png" alt="別人的照片">',
      text: '看這個',
    })
    await editor.getByRole('link', { name: '別人的照片' }).waitFor()
    await saved(page)
    const md = await read()
    assert(md.includes('[別人的照片](https://pictures.example.invalid/a.png)'), md)
    assert(!md.includes('![別人的照片]'), md)
    assert(outside.length === 0, `went outside: ${outside}`)
    assert((await images.count()) === 4, 'the paste took the place of a picture')
  })

  await step(page, '用「/圖片」從檔案庫挑一張', async () => {
    await endOfDoc()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/圖片')
    await page.getByRole('option', { name: /圖片/ }).first().click()
    const picker = page.getByRole('dialog', { name: '插入圖片' })
    await picker.locator('.doc-picker img').first().waitFor()
    await shot(page, 'picker')
    await picker.getByRole('button', { name: /插入 鳥居-/ }).click()
    await loaded(page, 5)
    await saved(page)
  })

  await step(page, '改替代文字和寬度，再改回原圖大小', async () => {
    const first = page.locator('.doc-image').first()
    await first.hover()
    await first.getByRole('button', { name: '圖片設定' }).click()
    const dialog = page.getByRole('dialog', { name: '圖片設定' })
    await dialog.getByLabel('替代文字').fill('千本鳥居的地圖')
    await dialog.getByRole('radio', { name: '小', exact: true }).click()
    await shot(page, 'settings')
    await dialog.getByRole('button', { name: '儲存' }).click()
    await page.getByRole('img', { name: '千本鳥居的地圖' }).waitFor()
    await saved(page)
    assert(Math.round((await images.first().boundingBox())?.width ?? 0) === 240, 'not 240 wide')
    assert((await read()).includes('![千本鳥居的地圖](aina://file/'), await read())
    assert((await read()).includes('?width=240&size=900x600'), await read())
    await first.hover()
    await first.getByRole('button', { name: '圖片設定' }).click()
    await dialog.getByRole('radio', { name: /原圖大小/ }).click()
    await dialog.getByRole('button', { name: '儲存' }).click()
    await page.waitForFunction(
      () => (document.querySelector('.doc-image img')?.getBoundingClientRect().width ?? 0) > 240,
    )
    await saved(page)
    assert(!(await read()).includes('width='), await read())
    await shot(page, 'written')
  })

  await step(page, '圖片還沒下載完，版面已經留好位置', async () => {
    const held = Promise.withResolvers<void>()
    await page.route('**/api/files/content/**', async (route) => {
      await held.promise
      await route.continue()
    })
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await images.nth(4).waitFor({ state: 'attached' })
    const boxes = () => images.evaluateAll((all) => all.map((i) => `${i.getBoundingClientRect().height}`))
    const before = await boxes()
    held.resolve()
    await loaded(page, 5)
    assert((await boxes()).join() === before.join(), `moved: ${before} → ${await boxes()}`)
    await page.unroute('**/api/files/content/**')
  })

  await step(page, 'AI 夥伴用 Markdown 插入一張，大小由伺服器補上；外部網址被退回', async () => {
    const agentId = (await call<{ id: string }>(page, 'agents.create', { name: AGENT })).id
    const issue = { agentId, name: null, projects: 'all', expiresAt: null }
    const { token } = await call<{ token: string }>(page, 'agents.issue_token', issue)
    mcp = await connect(`${BASE}/mcp`, token)
    const [file] = (await library()).filter((f) => f.name.startsWith('竹林-'))
    const write = async (markdown: string) =>
      tool(mcp as Client, 'insert_doc', {
        projectId,
        nodeId,
        basis: await basis(),
        afterBlockId: null,
        markdown,
        reason: '補上照片',
      })
    const refused = await write('![](https://pictures.example.invalid/b.png)')
    assert(!refused.ok && refused.error.code === 'invalid', JSON.stringify(refused))
    must(await write(`![嵐山竹林](aina://file/${file?.id}/1)`))
    await page.getByRole('img', { name: '嵐山竹林' }).waitFor()
    await loaded(page, 6)
    assert((await read()).includes(`![嵐山竹林](aina://file/${file?.id}/1?size=480x640)`), await read())
  })

  await step(page, '換新版時照舊顯示原本那版並標「有新版」，刪掉才是不帶檔名的佔位', async () => {
    const upload = async (name: string, base64: string) => {
      await page.evaluate(
        async ([p, n, b]) => {
          const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0))
          const post = async (action: string, input: object) =>
            (
              await fetch(`/api/actions/${action}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(input),
              })
            ).json()
          const start = await post('files.start_upload', { projectId: p, folder: '', name: n, size: bytes.length })
          await fetch(`/api/files/uploads/${p}/${start.value.uploadId}?offset=0`, { method: 'PUT', body: bytes })
        },
        [projectId, name, base64] as const,
      )
    }
    await upload(`${SECRET}.png`, await drawn(page, 400, 300, 0))
    await endOfDoc()
    await insertPicture(page)
    await page.getByRole('button', { name: `插入 ${SECRET}.png` }).click()
    await loaded(page, 7)
    await saved(page)
    await upload(`${SECRET}.png`, await drawn(page, 400, 200, 200))
    await page.getByText('有新版').waitFor()
    await loaded(page, 7)
    const newest = images.last()
    assert((await newest.getAttribute('src'))?.endsWith('/1'), 'not the version the doc names')
    const gone = (await library()).find((f) => f.name.startsWith('竹林-'))
    await call(page, 'files.delete', { projectId, basis: await basis(), fileIds: [gone?.id] })
    await page.getByText('這張圖片現在看不到').first().waitFor()
    await page.getByText('這張圖片現在看不到').first().scrollIntoViewIfNeeded()
    await shot(page, 'quiet')
    const shown = await page.locator('.doc').innerHTML()
    assert(!shown.includes(SECRET) && !shown.includes('竹林-'), 'a file name shows')
    // Someone who may only read sees the picture, and nothing to press.
    const left = 7 - (await page.locator('.doc-image-quiet').count())
    await call(page, 'projects.retire', { projectId })
    await page.reload()
    await loaded(page, left)
    assert((await page.getByText('有新版').count()) === 0, 'a reader is told of a new version')
    assert((await page.getByRole('button', { name: /改用新版|圖片設定/ }).count()) === 0, 'a reader has buttons')
    await call(page, 'projects.activate', { projectId })
    await page.reload()
    await loaded(page, left)
    await page.getByRole('button', { name: '改用新版' }).click()
    await page.getByText('有新版').waitFor({ state: 'detached' })
    await saved(page)
    assert((await read()).includes('/2?size=400x200'), await read())
  })

  await step(page, '深色主題，icon 不透明', async () => {
    const dark = await open(browser, { dark: true, state: await ann.context.storageState() })
    await dark.page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await dark.page.locator('.doc-image img').first().waitFor()
    await dark.page.waitForLoadState('networkidle')
    await dark.page.locator('.doc-image').first().hover()
    await shot(dark.page, 'desktop-dark')
    const bad = await checkIconsOpaque(dark.page)
    assert(bad.length === 0, bad.join(', '))
    await dark.context.close()
  })

  for (const theme of ['light', 'dark'] as const) {
    await step(page, `手機（${theme}）從按鈕上傳一張`, async () => {
      const phone = await open(browser, {
        mobile: true,
        dark: theme === 'dark',
        state: await ann.context.storageState(),
      })
      const p = phone.page
      await p.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
      await p.locator('.doc-image img').first().waitFor()
      const before = await p.locator('.doc-image img').count()
      await insertPicture(p)
      const picker = p.getByRole('dialog', { name: '插入圖片' })
      await picker.locator('.doc-picker img').first().waitFor()
      await checkNoOverflow(p, '[role="dialog"]')
      await shot(p, theme === 'light' ? 'mobile-picker' : 'mobile-picker-dark')
      const chooser = p.waitForEvent('filechooser')
      await picker.getByRole('button', { name: '選擇檔案' }).tap()
      const buffer = Buffer.from(await drawn(p, 800, 500, 320), 'base64')
      await (await chooser).setFiles({ name: 'IMG_0001.png', mimeType: 'image/png', buffer })
      await p.waitForFunction((n) => document.querySelectorAll('.doc-image img').length > n, before)
      await checkNoOverflow(p, '.doc')
      await p.locator('.doc-image img').last().scrollIntoViewIfNeeded()
      await shot(p, `mobile-${theme}`)
      const bad = await checkIconsOpaque(p)
      assert(bad.length === 0, bad.join(', '))
      await phone.context.close()
    })
  }
  const inEditor = () => page.evaluate(() => !!document.activeElement?.closest('.bn-editor'))
  const newDoc = async (title: string, project = projectId) => {
    const at = (await call<{ basis: number }>(page, 'projects.get', { projectId: project })).basis
    const node = { projectId: project, basis: at, parentId: null, kind: 'doc', title }
    return (await call<{ id: string }>(page, 'tree.create_node', node)).id
  }

  await step(page, '只用鍵盤打開圖片設定', async () => {
    nodeId = await newDoc('鍵盤')
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await editor.click()
    await page.keyboard.type('上面一行')
    await page.keyboard.press('Enter')
    await give(page, 'paste', {
      files: [{ name: 'key.png', type: 'image/png', base64: await drawn(page, 500, 300, 190) }],
    })
    await loaded(page, 1)
    await saved(page)
    // From the line under the picture, where the paste left the cursor.
    await page.keyboard.press('ArrowUp')
    await page.locator('.doc-toolbar-image').waitFor()
    await page.keyboard.press('Tab')
    assert(
      await page.evaluate(() => document.activeElement?.classList.contains('doc-toolbar-image')),
      'Tab did not reach the toolbar button',
    )
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '圖片設定' })
    await dialog.waitFor()
    const alt = dialog.getByLabel('替代文字')
    for (let i = 0; i < 6 && !(await alt.evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press('Tab')
    }
    await page.keyboard.type('鍵盤寫的說明')
    await page.keyboard.press('Enter')
    await page.getByRole('img', { name: '鍵盤寫的說明' }).waitFor()
    await dialog.waitFor({ state: 'detached' })
    await saved(page)
    assert(await inEditor(), 'focus did not come back to the doc')
  })

  await step(page, '貼上別的專案的圖片：留下替代文字，通知，之後打的字照樣存', async () => {
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ControlOrMeta+c')
    const other = (await call<{ id: string }>(page, 'projects.create', { name: '別的專案' })).id
    const there = await newDoc('貼過來', other)
    await page.goto(`${BASE}/p/${other}/n/${there}`)
    await editor.click()
    await page.keyboard.press('ControlOrMeta+v')
    await page.getByText('這張圖片在別的專案，請重新上傳').waitFor()
    await editor.getByText('鍵盤寫的說明').click()
    await page.keyboard.press('End')
    await page.keyboard.type('後來打的字')
    await saved(page)
    const doc = await call<{ markdown: string }>(page, 'doc.read', { projectId: other, nodeId: there })
    assert(doc.markdown.includes('後來打的字') && !doc.markdown.includes('aina://'), doc.markdown)
  })

  await step(page, '區網的一般 HTTP 網址：貼上和從檔案庫挑都能用', async () => {
    const lanBase = `http://aina.test:${PORT + 1}`
    const lanServer = startServer(join(work, 'lan'), PORT + 1, {
      AINA_ORIGIN: lanBase,
      AINA_BROWSER: 'off',
      AINA_TERMINAL: 'off',
    })
    // aina.test resolves to this machine, never through a proxy from the environment.
    const lanBrowser = await chromium.launch({
      args: ['--host-resolver-rules=MAP aina.test 127.0.0.1', '--proxy-server=direct://'],
    })
    try {
      const lan = (await open(lanBrowser)).page
      await lan.goto(await setupLink(lanServer))
      await lan.locator('input[name="username"]').fill('ann')
      await lan.locator('input[name="displayName"]').fill('小安')
      await lan.getByRole('button', { name: '建立並登入' }).click()
      await removeSamples(lan)
      await lan.getByRole('navigation', { name: '側邊欄' }).waitFor()
      assert(!(await lan.evaluate(() => window.isSecureContext)), 'this address is a secure context')
      const project = (await call<{ id: string }>(lan, 'projects.create', { name: '區網' })).id
      const at = (await call<{ basis: number }>(lan, 'projects.get', { projectId: project })).basis
      const node = { projectId: project, basis: at, parentId: null, kind: 'doc', title: '區網' }
      const id = (await call<{ id: string }>(lan, 'tree.create_node', node)).id
      await lan.goto(`${lanBase}/p/${project}/n/${id}`)
      await lan.locator('.bn-editor').click()
      await give(lan, 'paste', {
        files: [{ name: 'image.png', type: 'image/png', base64: await drawn(lan, 300, 200, 60) }],
      })
      await loaded(lan, 1)
      await insertPicture(lan)
      await lan.getByRole('button', { name: /插入 圖片-/ }).click()
      await loaded(lan, 2)
      await saved(lan)
    } finally {
      await lanBrowser.close()
      await stopServer(lanServer)
    }
  })
  await browser.close()
} finally {
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()

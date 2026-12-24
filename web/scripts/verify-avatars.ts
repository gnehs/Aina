/**
 * Avatars (decision 42) in a browser against a real server, with a real MCP client. 小安 picks a photo, moves
 * and zooms it by mouse, uses it, takes it away and brings it back. She changes it with the keyboard alone.
 * A file that is no picture is refused in words. Her agent uploads a see-through logo with its one tool, and
 * she takes it away in the settings. Then a phone in the dark, with two fingers, and WebKit, which makes a
 * PNG of the crop where Chromium makes a WebP.
 *
 * Screenshots go to web/out/avatars/, the chosen ones to docs/decisions/assets/avatars-*.png. Exits non-zero
 * on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-avatars.ts    when the default port is taken
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Locator, type Page, webkit } from 'playwright'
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
import { openSettings, pickMore, settingsDialog } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3995)
const BASE = `http://localhost:${PORT}`

const { step, open, openTab, shot, finish } = createScript({
  name: 'avatars',
  // The address of a picture that was taken away, asked for on purpose.
  expected: /status of 404/,
  pictures: {
    crop: 'avatars-crop',
    profile: 'avatars-profile',
    agent: 'avatars-agent',
    'desktop-dark': 'avatars-crop-dark',
    'mobile-light': 'avatars-crop-mobile',
    'mobile-dark': 'avatars-crop-mobile-dark',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-avatars-'))
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' })

/** A drawn picture. `photo`: a face to the right of the middle. `logo`: a dark shape on nothing. */
const drawn = async (page: Page, what: 'photo' | 'logo') =>
  Buffer.from(
    await page.evaluate((kind) => {
      const canvas = document.createElement('canvas')
      canvas.width = kind === 'photo' ? 900 : 400
      canvas.height = kind === 'photo' ? 600 : 400
      const g = canvas.getContext('2d') as CanvasRenderingContext2D
      const disc = (x: number, y: number, r: number, color: string) => {
        g.fillStyle = color
        g.beginPath()
        g.arc(x, y, r, 0, Math.PI * 2)
        g.fill()
      }
      if (kind === 'photo') {
        g.fillStyle = '#bfe0ee'
        g.fillRect(0, 0, 900, 600)
        g.fillStyle = '#5f9a63'
        g.fillRect(0, 430, 900, 170)
        disc(560, 330, 150, '#f2c9a0')
        disc(510, 310, 16, '#3a2a20')
        disc(610, 310, 16, '#3a2a20')
        disc(560, 390, 30, '#c2453d')
      } else {
        disc(130, 200, 120, '#1c2a4a')
        disc(280, 200, 110, '#2f4a86')
      }
      return canvas.toDataURL('image/png').split(',')[1] ?? ''
    }, what),
    'base64',
  )

const crop = (page: Page) => page.getByRole('dialog', { name: '調整頭貼' })
const stage = (page: Page) => crop(page).getByRole('button', { name: '移動圖片，可以用方向鍵' })
const zoom = (page: Page) => crop(page).getByRole('slider', { name: '放大' })
const profile = (page: Page) => settingsDialog(page).locator('.avatar-row')
const picture = (page: Page) => profile(page).locator('img')
const pixels = (canvas: Locator) => canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL())
const large = (page: Page) => crop(page).getByRole('img', { name: '64 像素' })

async function pick(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await profile(page).locator('input[type=file]').setInputFiles(file)
}
const png = (buffer: Buffer) => ({ name: 'IMG_0001.png', mimeType: 'image/png', buffer })
/** Runs `act` and makes sure the preview is another one after it. */
async function changes(page: Page, what: string, act: () => Promise<unknown>) {
  const before = await pixels(large(page))
  await act()
  await page.waitForTimeout(80)
  assert((await pixels(large(page))) !== before, `${what} changes nothing`)
}
async function shown(page: Page): Promise<string> {
  await crop(page).waitFor({ state: 'hidden' })
  await picture(page).waitFor()
  const src = (await picture(page).getAttribute('src')) ?? ''
  const width = await picture(page).evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth))
  assert(width === 256, `the avatar is ${width} wide`)
  return src
}

const chrome = await chromium.launch()
try {
  const setup = await setupLink(server)
  const desk = await open(chrome)
  const { page } = desk
  let photo = Buffer.alloc(0)
  let first = ''

  await step(page, 'a new account has a letter, and no 移除', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    photo = await drawn(page, 'photo')
    await openSettings(page, '個人資料')
    await profile(page).getByText('小', { exact: true }).waitFor()
    assert((await profile(page).getByRole('button', { name: '移除' }).count()) === 0, '移除 is there without a picture')
  })

  await step(page, 'what is no picture is refused in words', async () => {
    await pick(page, {
      name: 'a.png',
      mimeType: 'image/png',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    })
    await page.getByText('頭貼只收 PNG、JPEG 和 WebP').waitFor()
    assert(!(await crop(page).isVisible()), 'the crop opened')
  })

  await step(page, 'a photo is moved, zoomed and used, with the sizes shown beside it', async () => {
    await pick(page, png(photo))
    await crop(page).waitFor()
    const box = await stage(page).boundingBox()
    assert(box && Math.abs(box.width - box.height) < 1, 'the picture is not square')
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
    await changes(page, 'dragging', async () => {
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x - 60, y, { steps: 6 })
      await page.mouse.up()
    })
    await changes(page, 'the slider', () => zoom(page).fill('1.6'))
    await changes(page, 'a click beside the middle', () => page.mouse.click(x, y + 40))
    await checkNoOverflow(page, '.aina-dialog:not(.settings)')
    await shot(page, 'crop')
    await crop(page).getByRole('button', { name: '使用' }).click()
    first = await shown(page)
    await shot(page, 'profile')
  })

  await step(page, 'it is taken away, and brought back', async () => {
    await profile(page).getByRole('button', { name: '移除' }).click()
    await page.getByText('已移除頭貼').waitFor()
    assert((await picture(page).count()) === 0, 'the picture is still there')
    const gone = await page.evaluate((src) => fetch(src, { cache: 'no-store' }).then((r) => r.status), first)
    assert(gone === 404, `the old address answers ${gone}`)
    await page.getByRole('button', { name: '撤銷' }).click()
    await shown(page)
  })

  await step(page, 'the keyboard alone does all of it', async () => {
    const before = await picture(page).getAttribute('src')
    // It cannot be pressed until the picture is back on the server too, a moment after it shows.
    await profile(page).getByRole('button', { name: '換圖片', disabled: false }).focus()
    const chooser = page.waitForEvent('filechooser')
    await page.keyboard.press('Enter')
    await (await chooser).setFiles(png(photo))
    await crop(page).waitFor()
    for (let i = 0; i < 6 && !(await stage(page).evaluate((e) => e === document.activeElement)); i++) {
      await page.keyboard.press('Tab')
    }
    assert(await stage(page).evaluate((e) => e === document.activeElement), 'Tab does not reach the picture')
    await changes(page, 'an arrow', () => page.keyboard.press('Shift+ArrowLeft'))
    await changes(page, '+', () => page.keyboard.press('+'))
    const near = Number(await zoom(page).inputValue())
    await changes(page, '-', () => page.keyboard.press('-'))
    assert(Number(await zoom(page).inputValue()) < near, '- does not zoom out')
    await changes(page, 'an arrow up after zooming', async () => {
      for (let i = 0; i < 5; i++) await page.keyboard.press('+')
      await page.keyboard.press('ArrowUp')
    })
    await page.keyboard.press('Tab')
    assert(await zoom(page).evaluate((e) => e === document.activeElement), 'the slider does not follow the picture')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    assert((await shown(page)) !== before, 'the picture is the same')
  })

  await step(
    page,
    'an agent sets its own with one tool, the open page follows, and its person takes it away',
    async () => {
      const { id: agentId } = await call<{ id: string }>(page, 'agents.create', {
        name: 'Rakazo',
      })
      const { id: projectId } = await call<{ id: string }>(page, 'projects.create', { name: '讀書會' })
      const issue = { agentId, name: null, expiresAt: null }
      const { token } = await call<{ token: string }>(page, 'agents.issue_token', issue)
      const mcp = await connect(`${BASE}/mcp`, token)
      const { basis } = must(await tool<{ basis: number }>(mcp, 'get_project', { projectId }))
      const node = { projectId, basis, parentId: null, kind: 'doc', title: '書單', reason: '開一份書單' }
      must(await tool(mcp, 'create_node', node))
      // The list of who is in the project is read as it opens, before there is any picture, and not again.
      await page.goto(`${BASE}/p/${projectId}`)
      await page.getByRole('button', { name: '成員與分享' }).click()
      const beside = page.locator('.aina-dialog .avatar[data-agent] .avatar-picture').first()
      await beside.waitFor()
      assert((await beside.locator('img').count()) === 0, 'there is a picture already')
      const upload = async (bytes: Buffer) => {
        const { url } = must(
          await tool<{ url: string }>(mcp, 'set_avatar', { image: 'upload', reason: '讓人認得出我' }),
        )
        const sent = await fetch(url, { method: 'PUT', body: new Uint8Array(bytes) })
        assert(sent.status === 200, `the address answers ${sent.status}`)
      }
      await upload(await drawn(page, 'logo'))
      await beside.locator('img').waitFor()
      const before = await beside.locator('img').getAttribute('src')
      await upload(photo)
      await beside.locator(`img:not([src="${before}"])`).waitFor()
      await call(page, 'agents.remove_avatar', { agentId })
      await beside.locator('img').waitFor({ state: 'detached' })
      await upload(await drawn(page, 'logo'))
      await beside.locator('img').waitFor()
      const { total } = must(await tool<{ total: number }>(mcp, 'list_files', { projectId }))
      assert(total === 0, `the picture went into the library: ${total}`)
      await mcp.close()
      await page.keyboard.press('Escape')
      await openSettings(page, 'AI 夥伴')
      const own = settingsDialog(page).locator('.agent-head .avatar-picture img')
      await own.waitFor()
      await own.evaluate((i: HTMLImageElement) => i.decode())
      await shot(page, 'agent')
      await pickMore(page, 'Rakazo', '移除頭貼')
      await own.waitFor({ state: 'detached' })
    },
  )

  const state = await desk.context.storageState()
  for (const [name, dark, mobile] of [
    ['desktop-dark', true, false],
    ['mobile-light', false, true],
    ['mobile-dark', true, true],
  ] as const) {
    await step(page, `${name}: the same, with room for a finger`, async () => {
      const v = await open(chrome, { dark, mobile, state })
      await v.page.goto(BASE)
      if (mobile) await v.page.getByRole('button', { name: '打開側邊欄' }).click()
      await openSettings(v.page, '個人資料')
      await pick(v.page, png(dark ? await drawn(v.page, 'logo') : photo))
      await crop(v.page).waitFor()
      if (mobile) {
        const box = await stage(v.page).boundingBox()
        assert(box, 'no picture')
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
        const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', apart: number | null) =>
          v.cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints:
              apart === null
                ? []
                : [
                    { x: x - apart, y, id: 0 },
                    { x: x + apart, y, id: 1 },
                  ],
          })
        await changes(v.page, 'two fingers', async () => {
          await touch('touchStart', 40)
          for (const apart of [46, 52, 58, 64]) await touch('touchMove', apart)
          await touch('touchEnd', null)
        })
        const now = Number(await zoom(v.page).inputValue())
        assert(now > 1.4 && now < 1.8, `two fingers zoom to ${now}`)
        for (const b of await crop(v.page).getByRole('button').all()) {
          const h = (await b.boundingBox())?.height ?? 0
          // What a button of @aina/ui is to a finger.
          assert(h >= 40, `${await b.textContent()} is only ${h} high`)
        }
      }
      await checkNoOverflow(v.page, '.aina-dialog:not(.settings)')
      const faint = await checkIconsOpaque(v.page)
      assert(faint.length === 0, faint.join(', '))
      await shot(v.page, name)
      await v.context.close()
    })
  }

  const safari = await webkit.launch()
  const context = await safari.newContext({
    viewport: { width: 1360, height: 860 },
    locale: 'zh-TW',
    storageState: state,
  })
  const other = await openTab(context)
  await step(other, 'WebKit: picked, used and shown', async () => {
    await other.goto(BASE)
    await openSettings(other, '個人資料')
    const before = await picture(other).getAttribute('src')
    await pick(other, png(photo))
    await crop(other).waitFor()
    await changes(other, 'the slider', () => zoom(other).fill('2'))
    await crop(other).getByRole('button', { name: '使用' }).click()
    await crop(other).waitFor({ state: 'hidden' })
    assert((await shown(other)) !== before, 'the picture is the same')
  })
  await safari.close()
} finally {
  await chrome.close()
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()

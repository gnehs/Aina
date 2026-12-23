/**
 * Several AI partners behind one connection (decision 44) in a browser against a real server, with a real MCP
 * client. Rakazo registers six bots with `introduce`, one gives itself a picture, and three of them write. The
 * settings show them as a tree under the connection, the history says which one did what, and 小安 removes a
 * picture and then a bot. Desktop and phone, light and dark.
 *
 * Screenshots go to web/out/personas/, the chosen ones to docs/decisions/assets/personas-*.png. Exits non-zero
 * on any failed step or console error.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-personas.ts    when the default port is taken
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
import { openSettings, pickMore, settingsDialog } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3996)
const BASE = `http://localhost:${PORT}`

const { step, open, shot, finish } = createScript({
  name: 'personas',
  expected: /^$/,
  pictures: {
    'settings-light': 'personas-settings',
    'settings-dark': 'personas-settings-dark',
    'mobile-light': 'personas-mobile',
    'mobile-dark': 'personas-mobile-dark',
    record: 'personas-record',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-personas-'))
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' })

const bots = ['健身絲揪', '菜單絲揪', '讀書絲揪', '旅行絲揪', '記帳絲揪', '絲揪']

/** A little drawn face, as a bot would upload one. */
const face = async (page: Page) =>
  Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      const g = canvas.getContext('2d') as CanvasRenderingContext2D
      const disc = (x: number, y: number, r: number, color: string) => {
        g.fillStyle = color
        g.beginPath()
        g.arc(x, y, r, 0, Math.PI * 2)
        g.fill()
      }
      g.fillStyle = '#f4c542'
      g.fillRect(0, 0, 256, 256)
      disc(128, 140, 82, '#fff3dc')
      disc(100, 128, 11, '#3a2a20')
      disc(156, 128, 11, '#3a2a20')
      disc(128, 170, 20, '#d9534f')
      return canvas.toDataURL('image/png').split(',')[1] ?? ''
    }),
    'base64',
  )

const tree = (page: Page) => settingsDialog(page).locator('.agent-tree')
const rows = (page: Page) => tree(page).getByRole('listitem')

async function look(page: Page, name: string) {
  await rows(page).first().waitFor()
  await tree(page)
    .locator('img')
    .first()
    .evaluate((i: HTMLImageElement) => i.decode())
  await checkNoOverflow(page, '.settings')
  const faint = await checkIconsOpaque(page)
  assert(faint.length === 0, faint.join(', '))
  await shot(page, name)
}

const chrome = await chromium.launch()
try {
  const setup = await setupLink(server)
  const desk = await open(chrome)
  const { page } = desk
  let projectId = ''

  await step(page, 'Rakazo’s bots register, one with a picture, and three of them write', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    ;({ id: projectId } = await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' }))
    const token = async (name: string) => {
      const { id: agentId } = await call<{ id: string }>(page, 'agents.create', { name })
      const issue = { agentId, name: null, projects: 'all', expiresAt: null }
      return (await call<{ token: string }>(page, 'agents.issue_token', issue)).token
    }
    await token('Claude Code')
    const mcp = await connect(`${BASE}/mcp`, await token('Rakazo'))
    for (const name of bots) must(await tool(mcp, 'introduce', { name, reason: '讓主人分得出是誰' }))

    const input = { projectId, name: 'face.png', reason: '上傳頭貼', as: '絲揪' }
    const { url } = must(await tool<{ url: string }>(mcp, 'create_upload_url', input))
    const sent = await fetch(url, { method: 'PUT', body: new Uint8Array(await face(page)) })
    const { value } = (await sent.json()) as { value: { id: string } }
    must(await tool(mcp, 'set_avatar', { image: { projectId, fileId: value.id }, reason: '讓人認得出我', as: '絲揪' }))

    for (const [as, title, reason] of [
      ['旅行絲揪', '行程', '開一份行程'],
      ['記帳絲揪', '花費', '記這趟的花費'],
      ['絲揪', '行李清單', '先列出要帶的東西'],
    ] as const) {
      const got = must(await tool<{ basis: number }>(mcp, 'get_project', { projectId }))
      const node = { projectId, basis: got.basis, parentId: null, kind: 'doc', title, reason, as }
      must(await tool(mcp, 'create_node', node))
    }
    const unsaid = await tool(mcp, 'create_project', { name: '沒有名字', reason: '試' })
    assert(!unsaid.ok && unsaid.error.code === 'invalid', 'a write without `as` went through')
    await mcp.close()
  })

  await step(page, 'the history says which one did it', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    await page
      .locator('.titlebar')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await page.getByRole('menuitem', { name: '修改紀錄' }).click()
    for (const who of ['絲揪', '記帳絲揪', '旅行絲揪']) {
      await page
        .locator('.change')
        .getByText(new RegExp(`^${who} on Rakazo，你的 AI 夥伴`))
        .first()
        .waitFor()
    }
    await page
      .locator('.change img[src^="/api/avatars/psn_"]')
      .first()
      .evaluate((i: HTMLImageElement) => i.decode())
    await shot(page, 'record')
    await page
      .getByRole('dialog', { name: /^修改紀錄/ })
      .getByRole('button', { name: '關閉' })
      .click()
  })

  await step(page, 'the settings list five under the connection, and the rest when asked', async () => {
    await openSettings(page, 'AI 夥伴')
    await rows(page).first().waitFor()
    assert((await rows(page).count()) === 5, `${await rows(page).count()} rows`)
    await settingsDialog(page).getByText('6 個 AI 夥伴').waitFor()
    assert((await settingsDialog(page).locator('.agent-tree').count()) === 1, 'the other connection has a tree')
    await look(page, 'settings-light')
    const all = tree(page).getByRole('button', { name: '顯示全部 6 個' })
    await all.press('Enter')
    await tree(page).getByRole('heading', { name: '健身絲揪' }).waitFor()
    await tree(page).getByRole('button', { name: '收合' }).press('Enter')
    assert((await rows(page).count()) === 5, 'it does not fold again')
  })

  const state = await desk.context.storageState()
  for (const [name, dark, mobile] of [
    ['settings-dark', true, false],
    ['mobile-light', false, true],
    ['mobile-dark', true, true],
  ] as const) {
    await step(page, `${name}: the same`, async () => {
      const v = await open(chrome, { dark, mobile, state })
      await v.page.goto(BASE)
      if (mobile) await v.page.getByRole('button', { name: '打開側邊欄' }).click()
      await openSettings(v.page, 'AI 夥伴')
      await look(v.page, name)
      await v.context.close()
    })
  }

  await step(page, 'its person takes a picture away, and then a bot', async () => {
    await pickMore(page, '絲揪', '移除頭貼')
    await tree(page).locator('img').waitFor({ state: 'detached' })
    await pickMore(page, '記帳絲揪', '移除')
    await page.getByRole('alertdialog').getByRole('button', { name: '移除', exact: true }).click()
    await tree(page).getByRole('heading', { name: '記帳絲揪' }).waitFor({ state: 'detached' })
    await settingsDialog(page).getByText('5 個 AI 夥伴').waitFor()
  })
} finally {
  await chrome.close()
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()

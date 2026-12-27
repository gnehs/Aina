/**
 * View links in headless Chromium against a real server: 小安 makes a link of one page from its menu and
 * one of the whole project from its sharing, and browsers that have never logged in open them. They read
 * the document with its picture, the database, the sheet and the files with the screens people use, find
 * nothing to change anything with, and are shown out within seconds of the link being closed. Then a page that
 * embeds what a link to it does not show: its owner is told which by name, before the link and after. Those who
 * look do so at the same time, on a server for each of the three parts.
 *
 * Every request a visitor's page makes is kept: none may go anywhere but the link's own addresses, and
 * none may carry the secret in its address or Referer. Screenshots go to web/out/view-links/, the chosen
 * ones to docs/decisions/assets/view-links-*.png. Exits non-zero on any failed step or console error.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-view-links.ts    when the default port is taken
 */
import type { Browser, Page } from 'playwright'
import { assert, call, checkIconsOpaque, checkNoOverflow, createScript, signUp, startWorkspace } from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3995)

const { track, open, shot, finish } = createScript({
  name: 'view-links',
  // Closed links and one that never was, and one check that is cut off, all on purpose.
  expected: /the server responded with a status of (404|429)|net::ERR_FAILED/,
  pictures: {
    'share-dialog': 'view-links-share',
    'page-dialog-mobile-dark': 'view-links-page-mobile-dark',
    'guest-doc': 'view-links-doc',
    'guest-sheet-dark': 'view-links-sheet-dark',
    'guest-doc-mobile-dark': 'view-links-doc-mobile-dark',
    closed: 'view-links-closed',
    'unseen-linked': 'doc-database-share',
  },
})

/** A browser of its own, never logged in, with every address its page asks for. */
async function visitor(browser: Browser, opts: { mobile?: boolean; dark?: boolean } = {}) {
  const { page, context } = await open(browser, opts)
  const asked: { path: string; referer: string }[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.protocol.startsWith('http')) asked.push({ path: url.pathname, referer: r.headers().referer ?? '' })
  })
  return { page, context, asked }
}

const text = (page: Page) => page.locator('body').innerText()
/** Everything a page offers to press or type in, by name. */
const controls = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, input, textarea, [contenteditable="true"], [role=menuitem]')]
      .filter((e) => e.checkVisibility() && !e.closest('[class*="univer"]'))
      .map((e) => e.getAttribute('aria-label') ?? (e.textContent.trim() || e.className)),
  )
async function readsOnly(page: Page, allowed: RegExp) {
  const more = (await controls(page)).filter((c) => !allowed.test(c))
  assert(more.length === 0, `a visitor is offered ${more.join(', ')}`)
}

/** A server where 小安 has a trip with a page of every kind in it. */
async function begin(nth: number, purpose: string) {
  const step = track()
  const { base, setup, browser } = await startWorkspace(PORT + nth)
  const { page, context } = await open(browser)
  let projectId = ''
  let doc = ''
  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const write = async <T>(name: string, input: object) =>
    call<T>(page, name, { projectId, basis: await basis(), ...input })
  const node = async (kind: string, title: string, parentId: string | null = null) =>
    (await write<{ id: string }>('tree.create_node', { parentId, kind, title })).id

  await step(page, `小安的專案裡有文件、資料庫、試算表、APP 和檔案（${purpose}）`, async () => {
    await signUp(page, setup)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    const picture = await context.newPage()
    await picture.setViewportSize({ width: 640, height: 280 })
    await picture.setContent(
      '<body style="margin:0;height:280px;background:linear-gradient(#f7b267,#f25c54 60%,#6d2e46)">',
    )
    const png = (await picture.screenshot()).toString('base64')
    await picture.close()
    const upload = (name: string, folder: string, base64 = png) =>
      page.evaluate(
        async ([p, n, f, data]) => {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
          const begun = await fetch('/api/actions/files.start_upload', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ projectId: p, name: n, folder: f, size: bytes.length }),
          })
          const { uploadId } = (await begun.json()).value
          const sent = await fetch(`/api/files/uploads/${p}/${uploadId}?offset=0`, { method: 'PUT', body: bytes })
          return (await sent.json()).value as { id: string }
        },
        [projectId, name, folder, base64] as const,
      )
    const photo = await upload('夕陽.png', '照片')
    await upload('訂房確認.png', '')
    await upload('車票.pdf', '', btoa('%PDF-1.4\n%%EOF'))

    doc = await node('doc', '行程')
    await write('doc.insert_blocks', {
      nodeId: doc,
      afterBlockId: null,
      markdown: `去**伏見稻荷**，早上六點人最少。\n\n![夕陽](aina://file/${photo.id}/1)\n\n- 車票\n- 雨傘`,
    })
    const people = await node('database', '不公開的名單')
    await write('database.write_rows', { nodeId: people, rows: [{ cells: { 名稱: '祕密旅伴' } }] })
    const costs = await node('database', '花費', doc)
    await write('database.change_schema', {
      nodeId: costs,
      ops: [
        { op: 'add', name: '金額', type: 'number' },
        { op: 'add', name: '付款人', type: 'relation', database: '不公開的名單' },
      ],
    })
    await write('database.write_rows', {
      nodeId: costs,
      rows: [{ cells: { 名稱: '早餐', 金額: 480, 付款人: ['祕密旅伴'] } }, { cells: { 名稱: '門票', 金額: 1200 } }],
    })
    await write('database.change_tables', {
      nodeId: costs,
      ops: [{ op: 'add', name: '交通', columns: [{ name: '車次', type: 'text' }] }],
    })
    await write('database.write_rows', { nodeId: costs, table: '交通', rows: [{ cells: { 車次: '早班車' } }] })
    const sheet = await node('sheet', '預算', doc)
    await write('sheet.edit_range', {
      nodeId: sheet,
      tab: '工作表1',
      range: 'A1:B4',
      values: [
        ['項目', '金額'],
        ['交通', 1200],
        ['住宿', 8800],
        ['合計', '=SUM(B2:B3)'],
      ],
    })
    await node('app', '分帳', doc)
    const { ids } = await call<{ ids: string[] }>(page, 'doc.blocks', { projectId, nodeId: doc })
    const at = (id: string) => `/p/${projectId}/n/${id}`
    await write('doc.insert_blocks', {
      nodeId: doc,
      afterBlockId: ids.at(-1),
      markdown: `錢都記在[這本帳](${at(costs)})裡，一起去的是[這些人](${base}${at(people)})。AI 夥伴從[設定](/agents)連上。`,
    })
  })
  return { step, base, browser, page, context, projectId, doc, write, node }
}

/** Both links made, opened in every way at the same time, and closed while they are being read. */
async function sharing() {
  const { step, base, browser, page, context, projectId, doc } = await begin(0, '給人看')
  let pageUrl = ''
  let projectUrl = ''
  await step(page, '從節點的選單建立一頁的連結', async () => {
    await page.goto(`${base}/p/${projectId}/n/${doc}`)
    // This page embeds nothing, so there is nothing to tell once the answer is in.
    const checked = page.waitForResponse('**/api/actions/links.unseen')
    await page.getByRole('treeitem', { name: '行程' }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '檢視連結…' }).click()
    const dialog = page.getByRole('dialog', { name: '「行程」的檢視連結' })
    await dialog.getByText('包括以後加的、移進來的和救回來的').waitFor()
    const hidden = /資料庫裡隱藏的欄位和篩掉的列，試算表裡隱藏的工作表、欄和列/
    await dialog.getByText(hidden).waitFor()
    await shot(page, 'page-dialog-before')
    await dialog.getByRole('button', { name: '建立連結' }).click()
    pageUrl = await dialog.getByRole('textbox', { name: '「行程」的連結' }).inputValue()
    assert(pageUrl.startsWith(`${base}/share#`), pageUrl)
    await dialog.getByText(hidden).waitFor()
    await shot(page, 'page-dialog')
    assert((await (await checked).json()).value.nodeIds.length === 0, 'something is left out of this page')
    assert((await dialog.getByText('對方看不到').count()) === 0, 'it warns of a page that embeds nothing')
    await dialog.getByRole('button', { name: '完成' }).click()
    await dialog.waitFor({ state: 'hidden' })
  })

  await step(page, '在專案設定建立整個專案的連結，看得到目前開著的', async () => {
    await page.goto(`${base}/p/${projectId}/settings/links`)
    const links = page.getByRole('region', { name: '檢視連結' })
    await links.getByRole('textbox', { name: '「行程」的連結' }).waitFor()
    await links.scrollIntoViewIfNeeded()
    await shot(page, 'share-dialog-before')
    const making = links
    for (const said of [/看得到所有頁面，包括以後加的/, /隱藏的欄位和篩掉的列/, /每個檔案都能看和下載/])
      await making.getByText(said).waitFor()
    await making.getByRole('checkbox', { name: /也顯示專案的「檔案」/ }).check()
    await shot(page, 'project-dialog')
    await making.getByRole('button', { name: '建立連結' }).click()
    projectUrl = await links.getByRole('textbox', { name: '「整個專案」的連結' }).inputValue()
    await links.getByText('含「檔案」').waitFor()
    await links.getByText('有連結的人不用帳號就能看，隱藏的內容也讀得到').waitFor()
    await links.scrollIntoViewIfNeeded()
    await shot(page, 'share-dialog')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join(', '))
    await checkNoOverflow(page, '[role=dialog]')
  })

  // Each in a browser that knows nothing of the others.
  const guest = await visitor(browser)
  const dark = await visitor(browser, { dark: true })
  const phone = await visitor(browser, { mobile: true, dark: true })
  const light = await visitor(browser, { mobile: true })
  const mine = await open(browser, { mobile: true, dark: true, state: await context.storageState() })

  const asGuest = async () => {
    const look = track()
    await look(guest.page, '沒有登入的人打開連結就看到文件和圖片', async () => {
      await guest.page.goto(pageUrl)
      await guest.page.getByText('伏見稻荷').waitFor()
      await guest.page.waitForFunction(() => {
        const img = document.querySelector<HTMLImageElement>('.doc-image img')
        return img?.complete && img.naturalWidth > 0
      })
      await shot(guest.page, 'guest-doc')
      await readsOnly(guest.page, /底下的頁面$/)
      const said = await text(guest.page)
      for (const out of ['京都旅行', '小安', '不公開的名單', '唯讀', '檢視這份'])
        assert(!said.includes(out), `a visitor reads ${out}`)
      assert((await guest.page.title()) === '行程', await guest.page.title())
    })

    await look(guest.page, '文件裡連到範圍內的頁面，打開的是連結自己的網址；範圍外的只是文字', async () => {
      await guest.page.getByText('一起去的是這些人。').waitFor()
      assert((await guest.page.getByRole('link', { name: '這些人' }).count()) === 0, 'a link to a page not shown')
      const inside = guest.page.getByRole('link', { name: '這本帳' })
      const href = (await inside.getAttribute('href')) ?? ''
      assert(href.startsWith(new URL(pageUrl).pathname + new URL(pageUrl).hash), href)
      const before = guest.page.url()
      await inside.click()
      await guest.page.getByText('早餐').waitFor()
      assert(guest.page.url().startsWith(new URL(href, base).href), guest.page.url())
      assert(!(await text(guest.page)).includes('登入'), 'it asks to log in')
      await guest.page.goBack()
      await guest.page.getByText('伏見稻荷').waitFor()
      // Anywhere else on this Aina is for people who log in, and leaves what is being read where it is.
      const settings = guest.page.getByRole('link', { name: '設定' })
      const [tab] = await Promise.all([guest.context.waitForEvent('page'), settings.click()])
      await tab.getByText('登入').first().waitFor()
      await tab.close()
      assert(guest.page.url() === before, guest.page.url())
    })

    await look(guest.page, '資料庫：範圍外的關聯寫「無權限」，也沒有能改的', async () => {
      await guest.page.getByRole('link', { name: '花費' }).click()
      await guest.page.getByText('早餐').waitFor()
      await shot(guest.page, 'guest-database')
      const said = await text(guest.page)
      assert(!said.includes('祕密旅伴') && !said.includes('不公開的名單'), said)
      // Both rows say it: only one has something there, and which one is not for a visitor to know.
      assert((await guest.page.getByRole('grid').getByText('無權限').count()) === 2, 'a cell is blank')
      await guest.page.getByText('早餐').dblclick()
      await guest.page.waitForTimeout(300)
      await shot(guest.page, 'guest-row')
      assert(
        (await guest.page.locator('[role=grid] input, [role=grid] textarea').count()) === 0,
        'a cell can be typed in',
      )
      await guest.page.keyboard.press('Escape')
    })

    await look(guest.page, '重新整理留在同一頁，上一頁回得去', async () => {
      await guest.page.reload()
      await guest.page.getByText('早餐').waitFor()
      await guest.page.goBack()
      await guest.page.getByText('伏見稻荷').waitFor()
    })

    await look(guest.page, '視窗拉窄再拉寬，正在看的頁面原地不動', async () => {
      const size = guest.page.viewportSize()
      assert(size, 'no viewport')
      const shown = guest.page.locator('main.main .main-scroll > *').first()
      await shown.evaluate((e) => e.setAttribute('data-same', ''))
      for (const width of [700, 390, size.width]) {
        await guest.page.setViewportSize({ ...size, width })
        const pages = guest.page.getByRole('button', { name: '打開頁面清單' })
        await pages.waitFor({ state: width < 768 ? 'visible' : 'detached' })
        assert((await shown.getAttribute('data-same')) === '', `the page was drawn again at ${width}`)
      }
    })

    await look(guest.page, '資料庫的另一張表看得到，也只能看', async () => {
      await guest.page.getByRole('link', { name: '花費' }).click()
      const tab = guest.page.getByRole('tab', { name: '交通' })
      await tab.click()
      await guest.page.getByText('早班車').waitFor()
      await shot(guest.page, 'guest-tables')
      assert((await guest.page.getByRole('button', { name: /^新增/ }).count()) === 0, 'something can be added')
      await tab.click()
      await tab.click({ button: 'right' })
      await guest.page.waitForTimeout(300)
      assert((await guest.page.getByRole('menu').count()) === 0, 'a table has a menu')
      await guest.page.reload()
      await guest.page.getByText('早班車').waitFor()
    })

    await look(guest.page, 'APP 只有名稱和一句話', async () => {
      await guest.page.getByRole('link', { name: '分帳' }).click()
      await guest.page.getByText('APP 要另外的連結').waitFor()
      await shot(guest.page, 'guest-app')
    })

    await look(guest.page, '每個請求都只到這條連結自己的路徑，密鑰不在網址也不在 Referer', async () => {
      const secret = pageUrl.split('#')[1] ?? ''
      for (const r of guest.asked) {
        assert(!r.path.includes(secret) && !r.referer.includes(secret), `the secret is in ${r.path} ${r.referer}`)
        const own = r.path === '/share' || r.path.startsWith('/api/shared/') || r.path.startsWith('/assets/')
        assert(own || /\.(png|ico|svg|woff2?)$/.test(r.path), `a visitor asked for ${r.path}`)
      }
    })
  }

  const inTheDark = async () => {
    const look = track()
    await look(dark.page, '整個專案的連結：試算表用現有的畫面，打字改不了', async () => {
      await dark.page.goto(projectUrl)
      await dark.page.getByText('伏見稻荷').waitFor()
      await dark.page.getByRole('link', { name: '預算' }).click()
      await dark.page.locator('.sheet-host[data-status="ready"]').waitFor()
      await dark.page.waitForTimeout(800)
      await shot(dark.page, 'guest-sheet-dark')
      await readsOnly(dark.page, /底下的頁面$/)
      const visible = (part: string) => dark.page.locator(`[data-u-comp="${part}"]`).filter({ visible: true }).count()
      assert((await visible('headerbar')) === 0, 'the sheet has a toolbar')
      assert((await visible('formula-bar-actions')) === 0, 'the formula bar has buttons')
      // The one left is the list of tabs; the other adds one.
      assert((await visible('sheet-bar-append-button')) === 1, 'the sheet offers to add a tab')
      // B4, the sum: its formula is read in the bar above.
      await dark.page.mouse.click(440, 181)
      await dark.page.waitForTimeout(300)
      await shot(dark.page, 'guest-sheet-picked')
      await dark.page.mouse.click(440, 181, { button: 'right' })
      await dark.page.waitForTimeout(300)
      assert((await dark.page.locator('[role="menu"]:visible').count()) === 0, 'the sheet has a menu')
      await dark.page.getByText('工作表1').last().dblclick()
      await dark.page.mouse.dblclick(440, 181)
      await dark.page.keyboard.type('改掉')
      await dark.page.keyboard.press('Enter')
      await dark.page.mouse.click(440, 133)
      await dark.page.keyboard.press('Delete')
      await dark.page.keyboard.type('5')
      await dark.page.keyboard.press('Enter')
      await dark.page.waitForTimeout(1500)
      await shot(dark.page, 'guest-sheet-typed')
      const values = await dark.page.evaluate(() =>
        window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange('B2:B4').getValues().flat().join(),
      )
      assert(values === '1200,8800,10000', `the cells changed on the screen: ${values}`)
      assert((await dark.page.getByRole('dialog').count()) === 0, 'pressing a key put up a dialog')
      assert(!dark.asked.some((r) => r.path.includes('sheet.apply')), 'the sheet tried to save')
      const icons = await checkIconsOpaque(dark.page)
      assert(icons.length === 0, icons.join(', '))
    })

    await look(dark.page, '檔案庫：能看能下載，沒有垃圾桶、詳細資訊和上傳', async () => {
      await dark.page.getByRole('link', { name: '檔案', exact: true }).click()
      const row = dark.page.getByRole('row').filter({ hasText: '訂房確認.png' })
      await row.waitFor()
      await shot(dark.page, 'guest-files-dark')
      assert(!(await text(dark.page)).includes('小安'), 'the uploader is named')
      await row.click({ button: 'right' })
      const items = await dark.page.getByRole('menuitem').allInnerTexts()
      assert(items.join() === '預覽,下載', items.join())
      await dark.page.keyboard.press('Escape')
      assert((await dark.page.getByRole('button', { name: /更多|上傳/ }).count()) === 0, 'the library offers more')
      await row.dblclick()
      await dark.page.locator('.preview-image').waitFor()
      await shot(dark.page, 'guest-preview-dark')
      await dark.page.keyboard.press('Escape')
      // The page's own policy says what may be in a frame. The browser here has no PDF viewer to look at.
      await dark.page.evaluate(() => {
        document.addEventListener('securitypolicyviolation', (e) =>
          document.body.setAttribute('data-refused', e.blockedURI),
        )
      })
      const asked = dark.page.waitForRequest((r) => /\/api\/shared\/[^/]+\/files\//.test(r.url()))
      await dark.page.getByRole('row').filter({ hasText: '車票.pdf' }).dblclick()
      await dark.page.locator('.preview-frame').waitFor()
      await asked
      await dark.page.waitForTimeout(300)
      const refused = await dark.page.locator('body').getAttribute('data-refused')
      assert(refused === null, `the preview was refused: ${refused}`)
      await dark.page.keyboard.press('Escape')
    })
  }

  const onPhone = async () => {
    const look = track()
    await look(phone.page, '手機深色：文件、頁面清單和資料庫', async () => {
      await phone.page.goto(projectUrl)
      await phone.page.getByText('伏見稻荷').waitFor()
      await shot(phone.page, 'guest-doc-mobile-dark')
      await checkNoOverflow(phone.page, '.main')
      await phone.page.getByRole('button', { name: '打開頁面清單' }).tap()
      await phone.page.getByRole('dialog', { name: '頁面' }).getByRole('link', { name: '花費' }).waitFor()
      await shot(phone.page, 'guest-drawer-mobile-dark')
      const icons = await checkIconsOpaque(phone.page)
      assert(icons.length === 0, icons.join(', '))
      await phone.page.getByRole('link', { name: '花費' }).tap()
      await phone.page.getByText('早餐').first().waitFor()
      await phone.page.getByRole('dialog', { name: '頁面' }).waitFor({ state: 'hidden' })
      await shot(phone.page, 'guest-database-mobile-dark')
    })
  }

  const onLightPhone = async () => {
    const look = track()
    await look(light.page, '手機淺色：試算表和檔案庫', async () => {
      await light.page.goto(projectUrl)
      await light.page.getByText('伏見稻荷').waitFor()
      await shot(light.page, 'guest-doc-mobile')
      await light.page.getByRole('button', { name: '打開頁面清單' }).tap()
      await light.page.getByRole('link', { name: '預算' }).tap()
      await light.page.locator('.sheet-host[data-status="ready"]').waitFor()
      await light.page.waitForTimeout(800)
      await shot(light.page, 'guest-sheet-mobile')
      const tools = await light.page.locator('.sheet-host button').filter({ visible: true }).count()
      assert(tools === 0, 'the sheet has tools to edit with')
      await light.page.getByRole('button', { name: '打開頁面清單' }).tap()
      await light.page.getByRole('link', { name: '檔案', exact: true }).tap()
      await light.page.getByText('訂房確認').waitFor()
      await shot(light.page, 'guest-files-mobile')
      await checkNoOverflow(light.page, '.main')
    })
  }

  const hers = async () => {
    const look = track()
    await look(mine.page, '手機深色：擁有者的對話框', async () => {
      await mine.page.goto(`${base}/p/${projectId}/n/${doc}`)
      await mine.page.getByRole('button', { name: '詳細資訊' }).tap()
      await mine.page.getByRole('button', { name: '「行程」的動作' }).tap()
      await mine.page.getByRole('menuitem', { name: '檢視連結…' }).tap()
      await mine.page.getByRole('textbox', { name: '「行程」的連結' }).waitFor()
      await shot(mine.page, 'page-dialog-mobile-dark')
      await checkNoOverflow(mine.page, '[role=dialog]')
      await mine.page.goto(`${base}/p/${projectId}/settings/links`)
      const links = mine.page.getByRole('region', { name: '檢視連結' })
      await links.getByRole('textbox', { name: '「整個專案」的連結' }).waitFor()
      await links.scrollIntoViewIfNeeded()
      await shot(mine.page, 'share-dialog-mobile-dark')
      await checkNoOverflow(mine.page, '[role=dialog]')
    })
  }

  await Promise.all([asGuest(), inTheDark(), onPhone(), onLightPhone(), hers()])

  await step(page, '登入中的人打開連結，看到的和訪客一樣', async () => {
    const own = await context.newPage()
    await own.goto(pageUrl)
    await own.getByText('伏見稻荷').waitFor()
    assert(!(await text(own)).includes('京都旅行'), 'the project is named')
    await own.close()
  })

  await step(page, '關閉前先問，按取消就什麼都沒變；關閉後，正在看的人幾秒內就看不到', async () => {
    await page.goto(`${base}/p/${projectId}/settings/links`)
    const closing = async (name: string, answer: string) => {
      await page.getByRole('button', { name: `關閉「${name}」的連結` }).click()
      const asked = page.getByRole('alertdialog', { name: `關閉「${name}」的連結？` })
      await asked.getByText('關閉後不能恢復，重新建立會是不同的網址').waitFor()
      if (answer === '取消') await shot(page, 'close-confirm')
      await asked.getByRole('button', { name: answer }).click()
      await asked.waitFor({ state: 'hidden' })
    }
    await closing('整個專案', '取消')
    assert((await page.getByRole('textbox', { name: '「整個專案」的連結' }).inputValue()) === projectUrl, 'closed')
    await closing('整個專案', '關閉連結')
    await page.getByRole('textbox', { name: '「整個專案」的連結' }).waitFor({ state: 'detached' })
    await dark.page.getByText('這個連結打不開').waitFor({ timeout: 8000 })
    assert(!(await text(dark.page)).includes('訂房'), 'what was being read is still there')
    await shot(dark.page, 'closed-dark')
    // The other link is not touched by it.
    await guest.page.reload()
    await guest.page.getByText('APP 要另外的連結').waitFor()
    await closing('行程', '關閉連結')
    await guest.page.getByText('這個連結打不開').waitFor({ timeout: 8000 })
    await shot(guest.page, 'closed')
  })

  await step(guest.page, '關掉的和亂猜的連結，畫面相同', async () => {
    const seen: string[] = []
    for (const url of [pageUrl, `${base}/share#${'A'.repeat(43)}`, `${base}/share`]) {
      const v = await visitor(browser)
      await v.page.goto(url)
      await v.page.getByText('這個連結打不開').waitFor()
      seen.push(`${await v.page.title()} ${await text(v.page)}`)
      await v.context.close()
    }
    assert(new Set(seen).size === 1, seen.join(' | '))
  })
}

/** Aina says how long to wait when many are looking, and these waits are seen through. */
async function crowded() {
  const { step, browser, page, projectId, doc } = await begin(1, '很多人看')
  const late = await visitor(browser)
  await step(late.page, '看的人太多時說明原因，時間到了自己打開，圖片也會再試', async () => {
    const { links } = await call<{ links: { url: string }[] }>(page, 'links.open', {
      ...{ projectId, nodeId: doc, library: false },
    })
    const pageUrl = links[0]?.url
    assert(pageUrl, 'no link')
    let refused = 0
    const busy = (path: string, times: number, seconds: number) =>
      late.page.route(
        path,
        (route) => {
          refused++
          const message = `現在看的人太多，${seconds} 秒後會自動再試`
          return route.fulfill({
            status: 429,
            headers: { 'retry-after': String(seconds) },
            json: { ok: false, error: { code: 'busy', message } },
          })
        },
        { times },
      )
    await busy('**/api/shared/open', 1, 3)
    await busy('**/api/shared/*/actions/doc.blocks', 1, 3)
    await busy('**/api/shared/*/files/**', 2, 3)
    await late.page.goto(pageUrl)
    await late.page.getByText('現在看的人太多，3 秒後會自動再試').waitFor()
    await shot(late.page, 'guest-busy')
    assert(!(await text(late.page)).includes('連不上'), 'it says the server is away')
    // Then the page inside, which waits the same way with the rest of the screen already there.
    await late.page.getByRole('link', { name: '花費' }).waitFor()
    await late.page.locator('.aina-toast', { hasText: '現在看的人太多，3 秒後會自動再試' }).waitFor()
    await shot(late.page, 'guest-busy-inside')
    await late.page.getByText('伏見稻荷').waitFor()
    await late.page.getByText('還沒讀到，等一下會再試').waitFor()
    await late.page.locator('.aina-toast').waitFor({ state: 'hidden', timeout: 2000 })
    await shot(late.page, 'guest-busy-picture')
    assert(!(await late.page.locator('.doc-image img').isVisible()), 'a broken picture shows below the words')
    await late.page.waitForFunction(() => {
      const img = document.querySelector<HTMLImageElement>('.doc-image img')
      return img?.checkVisibility() && img.complete && img.naturalWidth > 0
    })
    assert(refused === 4, `${refused} were refused`)
    await late.context.close()
  })
}

/** A page that embeds what a link to it does not show. */
async function embedding() {
  const { step, base, page, projectId, write, node } = await begin(2, '嵌入別的')
  const trip = await node('doc', '行前準備')
  const stay = await node('database', '住宿訂房', trip)
  const splitter = await node('app', '分帳小工具', trip)
  const food = await node('database', '餐廳口袋名單')
  const fares = await node('sheet', '交通費試算')
  const home = (await call<{ id: string }>(page, 'projects.create', { name: '家裡' })).id
  const { basis: homeBasis } = await call<{ basis: number }>(page, 'projects.get', { projectId: home })
  const shopping = await call<{ id: string }>(page, 'tree.create_node', {
    ...{ projectId: home, basis: homeBasis, parentId: null, kind: 'database', title: '採買清單' },
  })
  const embedded = [
    ['database', stay],
    ['database', food],
    ['sheet', fares],
    ['app', splitter],
    ['database', shopping.id],
    ['database', food],
  ]
  await write('doc.insert_blocks', {
    nodeId: trip,
    afterBlockId: null,
    markdown: `出發前把這幾份看過。\n\n${embedded.map(([kind, id]) => `![](aina://${kind}/${id})`).join('\n\n')}`,
  })
  const told = '對方看不到嵌入的「餐廳口袋名單」、「交通費試算」、「分帳小工具」等 4 個。'
  /** The dialog of the page's link, from a page loaded anew: no other project's tree has been read. */
  const linkDialog = async (of: Page) => {
    await of.goto(`${base}/p/${projectId}/n/${trip}`)
    await of.getByRole('treeitem', { name: '行前準備' }).click({ button: 'right' })
    await of.getByRole('menuitem', { name: '檢視連結…' }).click()
    return of.getByRole('dialog', { name: '「行前準備」的檢視連結' })
  }

  await step(page, '查不到對方看不到什麼時照樣能建立連結，可以再查一次', async () => {
    await page.route('**/api/actions/links.unseen', (route) => route.abort())
    const dialog = await linkDialog(page)
    await dialog.getByText('沒辦法確認對方看不看得到嵌入的內容。').waitFor()
    // Once the links that there are have been read, whichever of the two answers comes first.
    await dialog.getByRole('button', { name: '建立連結' }).and(page.locator(':enabled')).waitFor()
    await shot(page, 'unseen-unread')
    await page.unroute('**/api/actions/links.unseen')
    await dialog.getByRole('button', { name: '再試一次' }).click()
    await dialog.getByText(told).waitFor()
  })

  await step(page, '嵌入了對方看不到的內容：建立連結前後都說是哪幾個', async () => {
    const dialog = await linkDialog(page)
    await dialog.getByText(told).waitFor()
    await shot(page, 'unseen-before')
    await dialog.getByRole('button', { name: '建立連結' }).click()
    await dialog.getByRole('textbox', { name: '「行前準備」的連結' }).waitFor()
    await dialog.getByText(told).waitFor()
    const again = await linkDialog(page)
    await again.getByRole('textbox', { name: '「行前準備」的連結' }).waitFor()
    await again.getByText(told).waitFor()
    await checkNoOverflow(page, '[role=dialog]')
    await shot(page, 'unseen-linked')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join(', '))
  })
}

await Promise.all([sharing(), crowded(), embedding()])
finish()

/**
 * Putting one document, sheet or database back from a restore point, in headless Chromium against a real
 * server. 小安 goes from a document's details to the restore points, looks at what it said then, goes back
 * to now, looks again and puts it back; the change list says so and undo takes it back. 阿寶 has the
 * document open all along and sees both. Someone changes it while she looks: she is told, and nothing is
 * overwritten until she asks again. The sheet and the database show what they held then in their own
 * views, read-only. A deleted sheet is found through the project's restore points and goes back where it
 * was. Then a phone in the dark theme. Only looking, then or now, sends no change. Renamed or deleted while
 * she looks, the page says so and leads back to somewhere that is there.
 *
 * Each part of it has a server and a browser of its own, on VERIFY_PORT and the five after it, at the same time.
 *
 * Screenshots go to web/out/restore/, the chosen ones to docs/decisions/assets/restore-*.png. Exits
 * non-zero on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-restore.ts    when the default port is taken
 */
import type { Page } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  createScript,
  dismissToasts,
  signUp,
  startWorkspace,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3992)

const { track, open, shot, finish } = createScript({
  name: 'restore',
  // On purpose: a node that was not there yet, and one changed while she looked at how it was.
  expected: /the server responded with a status of (404|409)/,
  pictures: {
    points: 'restore-points',
    doc: 'restore-doc',
    sheet: 'restore-sheet',
    database: 'restore-database',
    deleted: 'restore-deleted',
    'mobile-dark': 'restore-mobile-dark',
  },
})

const old = '早上去清水寺，下午走到祇園。'
const bar = (page: Page) => page.getByRole('region', { name: '還原點當時的內容' })
const toast = (page: Page, words: string | RegExp) => page.locator('.aina-toast').getByText(words).first()

/** A server and a browser with 小安 in it, her project with a restore point 「出發前」, and all that is in it spoiled since. */
async function desk(part: string, port: number) {
  const step = track()
  const { base, setup, browser } = await startWorkspace(port, { env: { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' } })
  const { page, context } = await open(browser)
  let projectId = ''
  const ids = { trip: '', plan: '', budget: '', places: '' }
  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const act = async <T>(name: string, input: Record<string, unknown>, who = page) =>
    call<T>(who, name, { projectId, basis: await basis(), ...input })
  const write = (nodeId: string, markdown: string) => act('doc.insert_blocks', { nodeId, afterBlockId: null, markdown })
  const markdown = async (nodeId: string) =>
    (await call<{ markdown: string }>(page, 'doc.read', { projectId, nodeId })).markdown
  const goTo = async (who: Page, nodeId: string) => {
    await who.goto(`${base}/p/${projectId}/n/${nodeId}`)
    await who.locator('#main').waitFor()
  }
  /** The way a person goes: details, ⋯, the change list, and one step further in. */
  const openPoints = async (who: Page) => {
    if (/\/n\//.test(who.url()) && !(await who.locator('#node-details').isVisible())) {
      await who.locator('.titlebar').getByRole('button', { name: '詳細資訊' }).click()
      await who.locator('#node-details').waitFor()
    }
    await who
      .locator('.titlebar')
      .or(who.locator('#node-details'))
      .getByRole('button', { name: /的動作$/ })
      .click()
    await who.getByRole('menuitem', { name: '修改紀錄' }).click()
    await who.getByRole('dialog', { name: /修改紀錄/ }).waitFor()
    await who.getByRole('button', { name: '還原點', exact: true }).click()
    return who.getByRole('dialog', { name: /^還原點/ })
  }
  const lookAt = async (who: Page, point: string) => {
    const panel = await openPoints(who)
    await panel.getByRole('button', { name: `看內容：${point}` }).click()
    await bar(who).waitFor()
    await panel.waitFor({ state: 'hidden' })
  }
  const restore = (who: Page) => bar(who).getByRole('button', { name: '還原成這樣' })

  await step(page, `${part}：小安登入，寫好一份文件、一張試算表和一個資料庫，建還原點`, async () => {
    await signUp(page, setup)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    const create = async (kind: string, title: string, parentId: string | null) =>
      (await act<{ id: string }>('tree.create_node', { kind, title, parentId })).id
    const early = await call<{ id: string }>(page, 'timemachine.create_restore_point', { projectId, name: '剛開始' })
    assert(early.id, 'an early point')
    ids.trip = await create('doc', '旅行', null)
    ids.plan = await create('doc', '行程', ids.trip)
    ids.budget = await create('sheet', '預算', ids.trip)
    ids.places = await create('database', '景點', null)
    await write(ids.plan, '## 第一天\n\n早上去清水寺，下午走到祇園。\n\n## 第二天\n\n搭小火車去嵐山。')
    await act('sheet.edit_range', {
      ...{ nodeId: ids.budget, tab: '工作表1', range: 'A1:B3' },
      values: [
        ['項目', '金額'],
        ['住宿', 12000],
        ['合計', '=SUM(B2:B2)'],
      ],
    })
    await act('database.write_rows', {
      nodeId: ids.places,
      rows: [{ cells: { 名稱: '清水寺' } }, { cells: { 名稱: '嵐山' } }],
    })
    await act('database.change_tables', { nodeId: ids.places, ops: [{ op: 'add', name: '餐廳' }] })
    await act('database.write_rows', { nodeId: ids.places, table: '餐廳', rows: [{ cells: { 名稱: '湯豆腐' } }] })
    await call(page, 'timemachine.create_restore_point', { projectId, name: '出發前' })
  })

  await step(page, `${part}：之後每一份都被改壞`, async () => {
    const { blocks } = await call<{ blocks: { id: string }[] }>(page, 'doc.read', { projectId, nodeId: ids.plan })
    await act('doc.delete_blocks', { nodeId: ids.plan, blockIds: blocks.map((b) => b.id) })
    await write(ids.plan, '全部改成去大阪。')
    await act('sheet.edit_range', { nodeId: ids.budget, tab: '工作表1', range: 'B2', values: [[99999]] })
    await act('database.change_schema', {
      nodeId: ids.places,
      ...{ table: '資料表 1', ops: [{ op: 'rename', column: '名稱', name: '改掉的欄位' }] },
    })
    await act('database.change_tables', { nodeId: ids.places, ops: [{ op: 'delete', table: '餐廳' }] })
  })

  return {
    step,
    base,
    browser,
    page,
    context,
    projectId,
    ids,
    basis,
    act,
    write,
    markdown,
    goTo,
    openPoints,
    lookAt,
    restore,
  }
}

/** 阿寶 has it open in another browser. */
async function documentOf(port: number) {
  const { step, browser, page, context, ids, write, markdown, goTo, openPoints, lookAt, restore } = await desk(
    '文件',
    port,
  )
  const { page: bob } = await open(browser, { state: await context.storageState() })
  await goTo(bob, ids.plan)
  await bob.locator('.doc-editor').getByText('全部改成去大阪。').waitFor()

  await step(page, '從文件的詳細資訊進到還原點，這裡只有「看內容」，沒有倒回整個專案', async () => {
    await goTo(page, ids.plan)
    await page.locator('.doc-editor').getByText('全部改成去大阪。').waitFor()
    const panel = await openPoints(page)
    await panel.getByRole('button', { name: '看內容：出發前' }).waitFor()
    assert((await panel.getByRole('button', { name: /倒回/ }).count()) === 0, 'no rewind of the whole project here')
    await shot(page, 'points')
    await panel.getByRole('button', { name: '關閉' }).click()
    await panel.waitFor({ state: 'hidden' })
  })

  await step(page, '先看當時的內容：唯讀，現在的內容沒有動；回到現在', async () => {
    await lookAt(page, '出發前')
    await page.locator('.doc-editor').getByText(old).waitFor()
    assert((await page.locator('.doc-editor [contenteditable="true"]').count()) === 0, 'cannot be typed in')
    assert(await bar(page).getByText('不能編輯').isVisible(), 'says so')
    assert(!(await page.locator('#node-details').isVisible()), 'no details of now beside it')
    await shot(page, 'doc')
    const translucent = await checkIconsOpaque(page)
    assert(translucent.length === 0, translucent.join(', '))
    await page.reload()
    await page.locator('.doc-editor').getByText(old).waitFor()
    assert(!(await markdown(ids.plan)).includes(old), 'nothing is written by looking')
    await bar(page).getByRole('button', { name: '回到現在' }).click()
    await page.locator('.doc-editor').getByText('全部改成去大阪。').waitFor()
  })

  await step(page, '那時候還沒有的內容，說清楚並能回來', async () => {
    const panel = await openPoints(page)
    await panel.getByRole('button', { name: '看內容：剛開始' }).click()
    await page.getByText('那時候還沒有這份內容').waitFor()
    await page.getByRole('button', { name: '回到現在' }).click()
    await page.locator('.doc-editor').getByText('全部改成去大阪。').waitFor()
  })

  await step(page, '看的時候有人改了：說明，不蓋掉；再按一次才還原，開著的人馬上看到', async () => {
    await lookAt(page, '出發前')
    await page.locator('.doc-editor').getByText(old).waitFor()
    await write(ids.plan, '阿寶剛剛加的一段。')
    await restore(page).click()
    await toast(page, '剛剛有人改了這份內容，所以還沒有還原').waitFor()
    assert((await markdown(ids.plan)).includes('阿寶剛剛加的一段'), 'nothing overwritten')
    await dismissToasts(page)
    await restore(page).click()
    await toast(page, /^已把「行程」還原成/).waitFor()
    await page.locator('.doc-editor').getByText(old).waitFor()
    assert(!page.url().includes('?at='), 'back on the document itself')
    await bob.locator('.doc-editor').getByText(old).waitFor({ timeout: 8000 })
    assert(!(await markdown(ids.plan)).includes('大阪'), 'what came later is gone')
  })

  await step(page, '在提示按「撤銷」，回到還原之前；修改紀錄寫著還原了什麼', async () => {
    await page.locator('.aina-toast').getByRole('button', { name: '撤銷' }).click()
    await page.locator('.doc-editor').getByText('全部改成去大阪。').waitFor()
    await bob.locator('.doc-editor').getByText('全部改成去大阪。').waitFor({ timeout: 8000 })
    await dismissToasts(page)
    await page
      .locator('#node-details')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await page.getByRole('menuitem', { name: '修改紀錄' }).click()
    const panel = page.getByRole('dialog', { name: /修改紀錄/ })
    await panel
      .getByText(/把「行程」還原成還原點「出發前」/)
      .first()
      .waitFor()
    await shot(page, 'history')
    await panel.getByRole('button', { name: '關閉' }).click()
  })
}

async function sheetOf(port: number) {
  const { step, base, page, projectId, ids, act, goTo, openPoints, lookAt, restore } = await desk('試算表', port)

  await step(page, '試算表用自己的畫面顯示當時的格子和算好的公式，不能改，還原後回來', async () => {
    const cells = () =>
      page.evaluate(() => {
        const sheet = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet()
        return JSON.stringify(sheet?.getRange('A1:C5').getValues())
      })
    await goTo(page, ids.budget)
    await page.locator('.sheet-host[data-status="ready"]').waitFor({ timeout: 30000 })
    await lookAt(page, '出發前')
    await page.locator('.sheet-host[data-status="ready"]').waitFor({ timeout: 30000 })
    await page.waitForFunction(() => {
      const sheet = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet()
      return sheet?.getRange('B2').getValue() === 12000 && sheet?.getRange('B3').getValue() === 12000
    })
    const box = await page.locator('.sheet-host').boundingBox()
    const top = await bar(page).boundingBox()
    assert(box && top && Math.abs(box.y - (top.y + top.height)) <= 1, 'the sheet starts below the bar')
    assert(box.y + box.height <= 861, 'and ends with the window')
    const before = await cells()
    await page.mouse.dblclick(box.x + 120, box.y + 160)
    await page.keyboard.type('777')
    await page.keyboard.press('Enter')
    await page.mouse.click(box.x + 210, box.y + 160)
    await page.keyboard.press('Delete')
    await page.waitForTimeout(300)
    assert((await cells()) === before, `typing changes nothing: ${before} ${await cells()}`)
    await shot(page, 'sheet')
    await restore(page).click()
    await toast(page, /^已把「預算」還原成/).waitFor()
    await page.waitForFunction(
      () => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange('B2').getValue() === 12000,
    )
    await dismissToasts(page)
  })

  await step(page, '刪掉的試算表：從專案的還原點找到，看過再還原，回到原本的位置', async () => {
    await act('tree.delete_node', { nodeId: ids.budget })
    await page.goto(`${base}/p/${projectId}`)
    await page.locator('#main').waitFor()
    const panel = await openPoints(page)
    await panel
      .getByRole('listitem')
      .filter({ hasText: '出發前' })
      .getByRole('button', { name: /^看看當時/ })
      .click()
    await shot(page, 'past-tree')
    await panel.getByRole('link', { name: '預算' }).click()
    await bar(page).getByText('「預算」現在已經刪除').waitFor()
    await page.locator('.sheet-host[data-status="ready"]').waitFor({ timeout: 30000 })
    await shot(page, 'deleted')
    await restore(page).click()
    await toast(page, '已放回原本的位置。').waitFor()
    const { tree } = await call<{ tree: { id: string; parentId: string | null }[] }>(page, 'projects.get', {
      projectId,
    })
    assert(tree.find((n) => n.id === ids.budget)?.parentId === ids.trip, 'under the node it was under')
    await page.locator('.breadcrumb').getByText('旅行', { exact: true }).waitFor()
    await dismissToasts(page)
  })
}

async function databaseOf(port: number) {
  const { step, browser, page, context, ids, goTo, lookAt, restore } = await desk('資料庫', port)

  await step(page, '資料庫顯示當時的每張資料表、欄位和列，還原後刪掉的表和欄位名稱回來', async () => {
    await goTo(page, ids.places)
    await page.getByRole('columnheader', { name: /改掉的欄位/ }).waitFor()
    await lookAt(page, '出發前')
    await page.getByRole('columnheader', { name: /名稱/ }).waitFor()
    await page.getByText('清水寺').first().waitFor()
    assert((await page.getByRole('button', { name: /^新增(一列|列|資料)$/ }).count()) === 0, 'no way to add a row')
    await page.getByRole('tab', { name: '餐廳' }).click()
    await page.getByText('湯豆腐').first().waitFor()
    assert(await bar(page).isVisible(), 'still the restore point after going to another table')
    await page.reload()
    await page.getByText('湯豆腐').first().waitFor()
    await shot(page, 'database')
    await restore(page).click()
    await toast(page, /^已把「景點」還原成/).waitFor()
    // The table that was on screen stays there, though it was deleted a moment ago.
    await page.getByText('湯豆腐').first().waitFor()
    await page.getByRole('tab', { name: '資料表 1' }).click()
    await page.getByRole('columnheader', { name: /名稱/ }).waitFor()
    await dismissToasts(page)
  })

  await step(page, '深色桌面', async () => {
    const dark = await open(browser, { dark: true, state: await context.storageState() })
    await goTo(dark.page, ids.places)
    await lookAt(dark.page, '出發前')
    await dark.page.getByText('清水寺').first().waitFor()
    await shot(dark.page, 'desktop-dark')
    await dark.context.close()
  })
}

async function onPhone(port: number) {
  const { step, browser, page, context, ids, goTo, lookAt, restore } = await desk('手機', port)

  await step(page, '手機、深色：看當時的內容並還原，沒有東西超出畫面', async () => {
    const phone = await open(browser, { mobile: true, dark: true, state: await context.storageState() })
    await goTo(phone.page, ids.plan)
    await phone.page.locator('.doc-editor').getByText('全部改成去大阪。').waitFor()
    await lookAt(phone.page, '出發前')
    await phone.page.locator('.doc-editor').getByText(old).waitFor()
    await checkNoOverflow(phone.page, '.main')
    const translucent = await checkIconsOpaque(phone.page)
    assert(translucent.length === 0, translucent.join(', '))
    await shot(phone.page, 'mobile-dark')
    await phone.page.evaluate(() => document.querySelector('.main-scroll')?.scrollTo(0, 9999))
    assert(await restore(phone.page).isVisible(), 'the bar stays in sight')
    await restore(phone.page).click()
    await toast(phone.page, /^已把「行程」還原成/).waitFor()
    await phone.page.locator('.doc-editor').getByText(old).waitFor()
    await goTo(phone.page, ids.budget)
    await phone.page.locator('.sheet-host[data-status="ready"]').waitFor({ timeout: 30000 })
    await lookAt(phone.page, '出發前')
    await phone.page.locator('.sheet-host[data-status="ready"]').waitFor({ timeout: 30000 })
    await shot(phone.page, 'mobile-dark-sheet')
    await phone.context.close()
  })
}

async function onlyLooking(port: number) {
  const { step, base, page, projectId, basis, act } = await desk('只看', port)

  await step(page, '只是打開來看：當時的和現在的都不會送出修改，文字存得比較碎也一樣', async () => {
    const { id: nodeId } = await act<{ id: string }>('tree.create_node', { kind: 'doc', title: '匯入', parentId: null })
    // More runs than the editor makes of the same text, as anything but the editor may write.
    const put = (...runs: string[]) =>
      act('doc.put_blocks', {
        nodeId,
        puts: [
          {
            blockId: 'split',
            after: null,
            content: JSON.stringify({
              ...{ id: 'split', type: 'paragraph', children: [] },
              props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
              content: runs.map((text) => ({ type: 'text', text, styles: {} })),
            }),
          },
        ],
        deletes: [],
      })
    await put('一般 ', '底線', ' 後面')
    const { id: point } = await call<{ id: string }>(page, 'timemachine.create_restore_point', {
      projectId,
      name: '碎',
    })
    const sent: string[] = []
    page.on('request', (r) => {
      if (r.url().endsWith('/doc.put_blocks')) sent.push(r.postData() ?? '')
    })
    const look = async (now: string) => {
      const before = await basis()
      await page.goto(`${base}/p/${projectId}/n/${nodeId}?at=${point}`)
      await page.locator('.doc-editor').getByText('一般 底線 後面').waitFor()
      await bar(page).getByRole('button', { name: '回到現在' }).click()
      await bar(page).waitFor({ state: 'hidden' })
      await page.locator('.doc-editor').getByText(now).waitFor()
      await page.locator('.breadcrumb').getByText('京都旅行').click()
      await page.locator('.doc-editor').waitFor({ state: 'detached' })
      // Longer than a save waits for, and than the first time it would be tried again.
      await page.waitForTimeout(3000)
      assert(sent.length === 0, `looking sent ${sent.length} saves: ${sent[0]}`)
      assert((await basis()) === before, 'the project has not moved')
    }
    await look('一般 底線 後面')
    await put('後來', '改過')
    sent.length = 0
    await look('後來改過')
  })
}

async function changedMeanwhile(port: number) {
  const { step, base, page, projectId, ids, act, write, goTo, lookAt } = await desk('看的時候有變', port)

  await step(page, '看的時候改了名字、被刪掉：標題和橫條跟著說清楚，不會停在找不到的頁面', async () => {
    const draft = async (title: string) =>
      (await act<{ id: string }>('tree.create_node', { kind: 'doc', title, parentId: ids.trip })).id
    const [mine, theirs] = [await draft('草稿'), await draft('筆記')]
    await write(mine, '原本的草稿。')
    await write(theirs, '原本的筆記。')
    await call(page, 'timemachine.create_restore_point', { projectId, name: '改名前' })
    await goTo(page, mine)
    // By someone else, which this page has not heard of.
    await act('tree.rename_node', { nodeId: mine, title: '定稿' })
    await lookAt(page, '改名前')
    await bar(page).getByText('改名前 · 當時叫「草稿」 · 不能編輯').waitFor()
    await page.getByRole('heading', { name: '定稿' }).waitFor()
    await shot(page, 'renamed')

    // Deleted here, in the sidebar, with its past on screen.
    await page.getByRole('treeitem', { name: '旅行', exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    await page.getByRole('treeitem', { name: '定稿', exact: true }).focus()
    await page.keyboard.press('Delete')
    await bar(page).getByText('現在已經刪除').waitFor()
    assert(await bar(page).getByText('不能編輯').isVisible(), 'still says it cannot be edited')
    await page.locator('.doc-editor').getByText('原本的草稿。').waitFor()
    await shot(page, 'deleted-while-looking')
    await bar(page).getByRole('button', { name: '回到專案' }).click()
    await page.waitForURL(`${base}/p/${projectId}`)

    // Deleted by someone else: going back finds out, and moves on to what it was under.
    await goTo(page, theirs)
    await lookAt(page, '改名前')
    await act('tree.delete_node', { nodeId: theirs })
    await bar(page).getByRole('button', { name: '回到現在' }).click()
    await page.waitForURL(`${base}/p/${projectId}/n/${ids.trip}`)
  })
}

const parts = [documentOf, sheetOf, databaseOf, onPhone, onlyLooking, changedMeanwhile]
await Promise.all(parts.map((part, i) => part(PORT + i)))
finish()

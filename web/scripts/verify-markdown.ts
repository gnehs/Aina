/**
 * The Markdown editor in headless Chromium against a real server (decision 47). A doc written in the
 * doc editor is opened as Markdown and left alone: nothing is saved. Typing shows in the preview and is
 * saved, Chinese through an input method included; HTML stays words. Someone else changes another block
 * while the person types, then the same one: the typing stays, and the clash is the usual one. The text
 * is there after switching back, after leaving at once and after a reload. A table takes no column width
 * by dragging. When someone else saves, the cursor stays in its item or on its empty line. A paragraph with
 * an address takes one more letter and nothing else, and a line that begins with a date is saved from both
 * editors. Undo still works after someone else saved. Saving a long doc does not restyle the whole page, and a
 * change by someone else at both ends of it does not stop the typing.
 * The button stands in the title bar beside the details button. Side by side, the two sides scroll as one,
 * block by block, and typing does not scroll the text away. The toolbar over them writes the Markdown, one
 * ⌘Z taking a command back. A doc that can only be read offers no Markdown.
 * Desktop and phone, light and dark.
 *
 * The steps run in five tracks at the same time, each with a server and a browser of its own.
 *
 * Screenshots go to web/out/markdown/, the chosen ones to docs/decisions/assets/markdown-*.png.
 *
 *   VERIFY_PORT=9400 bun web/scripts/verify-markdown.ts    takes that port and the four after it
 */
import type { Locator, Page } from 'playwright'
import {
  assert,
  atRest,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  createScript,
  lookAgain,
  signUp,
  startWorkspace,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3952)

const { track, open, shot, finish } = createScript({
  name: 'markdown',
  expected: /Failed to load resource: the server responded with a status of 409/,
  pictures: { desktop: 'markdown-editor', 'mobile-dark': 'markdown-mobile-dark' },
})

type Read = { basis: number; markdown: string; blocks: { id: string; start: number; end: number }[] }
const source = (p: Page) => p.getByRole('textbox', { name: 'Markdown 原文' })
const toggle = (p: Page) => p.getByRole('button', { name: 'Markdown', exact: true })
const preview = (p: Page) => p.getByRole('region', { name: '預覽' })
const tools = (p: Page) => p.getByRole('toolbar', { name: '格式' })

/** The button stands in the title bar, right before the details button and level with it. */
async function inTitleBar(p: Page) {
  const bar = p.locator('.titlebar')
  const mine = await bar.getByRole('button', { name: 'Markdown', exact: true }).boundingBox()
  const next = await bar.getByRole('button', { name: '詳細資訊' }).boundingBox()
  assert(mine && next, 'no Markdown or details button in the title bar')
  const gap = next.x - (mine.x + mine.width)
  assert(gap >= 0 && gap < 12 && Math.abs(mine.y - next.y) < 2, `beside the details: ${JSON.stringify([mine, next])}`)
}

/** A row of steps with a server, a browser and 小安 to itself, and what they do to the doc that was made last. */
async function desk(port: number) {
  const step = track()
  const { base, setup, browser } = await startWorkspace(port)
  const ann = await open(browser)
  const page = ann.page
  const at = { projectId: '', nodeId: '' }
  const url = () => `${base}/p/${at.projectId}/n/${at.nodeId}`
  const read = () => call<Read>(page, 'doc.read', at)

  async function until(check: () => Promise<boolean>, what: string) {
    const end = Date.now() + 15000
    while (!(await check())) {
      assert(Date.now() < end, what)
      await page.waitForTimeout(150)
    }
  }
  const stored = (words: string) => until(async () => (await read()).markdown.includes(words), `saved: ${words}`)
  const saved = () => page.locator('.save-status [data-state="saved"]').waitFor()

  /** Puts the cursor at the end of the line that holds `words`. */
  const caretAfter = (words: string) =>
    source(page).evaluate((el, w) => {
      const box = el as HTMLTextAreaElement
      const found = box.value.indexOf(w)
      if (found < 0) throw new Error(`not in the source: ${w}`)
      const end = box.value.indexOf('\n', found)
      box.focus()
      box.setSelectionRange(...([0, 1].map(() => (end < 0 ? box.value.length : end)) as [number, number]))
    }, words)

  /** What another person, or an agent, does to one block. */
  async function otherChanges(words: string, markdown: string) {
    const r = await read()
    const b = r.blocks.find((x) => r.markdown.slice(x.start, x.end).includes(words))
    assert(b, `no block with ${words}`)
    await call(page, 'doc.replace_block', { ...at, basis: r.basis, blockId: b.id, markdown })
  }

  const begin = async () => {
    await signUp(page, setup)
    at.projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
  }
  const make = async (title: string) => {
    const { projectId } = at
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const made = { projectId, basis, parentId: null, kind: 'doc', title }
    at.nodeId = (await call<{ id: string }>(page, 'tree.create_node', made)).id
  }
  /** For the steps that begin with a doc of their own: 小安 has chosen Markdown before. */
  const writesMarkdown = async () => {
    await begin()
    await page.evaluate(() => localStorage.setItem('aina.doc.markdown', 'on'))
  }
  /** Opens a new doc as Markdown, with this text typed in and saved. */
  async function newDoc(title: string, markdown: string) {
    await make(title)
    await page.goto(url())
    await source(page).click()
    await source(page).fill(markdown)
    await stored(markdown.split('\n').at(-1) ?? '')
    await saved()
  }
  const value = () => source(page).inputValue()
  /** Waits until a change made elsewhere is in the box. */
  const shows = async (words: string) => {
    await lookAgain(page)
    await until(async () => (await value()).includes(words), `it shows: ${words}`)
  }
  return {
    ...{ step, base, browser, ann, page, at, url, read, until, stored, saved, caretAfter, otherChanges },
    ...{ begin, make, writesMarkdown, newDoc, value, shows },
  }
}

/** A doc from the doc editor, written on as Markdown while others change it, and then read elsewhere. */
async function oneDoc(port: number) {
  const { step, base, browser, ann, page, at, url, read, until, stored, saved, caretAfter, otherChanges, begin, make } =
    await desk(port)
  await step(page, '建立一份文件，在原本的編輯器打字', async () => {
    await begin()
    await make('行程')
    await page.goto(url())
    await page.locator('.doc-editor .bn-editor').click()
    const k = page.keyboard
    await k.type('## 第一天')
    await k.press('Enter')
    await k.type('早上去伏見稻荷。  ')
    await k.press('Enter')
    await k.type('- 帶水')
    await k.press('Enter')
    await k.type('帶傘')
    await k.press('Enter')
    await k.press('Enter')
    await k.type('/table')
    await page.locator('.bn-suggestion-menu-item').first().waitFor()
    await k.press('Enter')
    for (const cell of ['地點', '時間', '清水寺', '下午']) {
      await k.type(cell)
      await k.press('Tab')
    }
    await stored('清水寺')
  })

  await step(page, '表格拖不出欄寬，選單沒有顏色和欄標題', async () => {
    const cell = page.locator('.doc-editor :is(td, th)').first()
    const box = await cell.boundingBox()
    assert(box, 'no table cell')
    await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width + 90, box.y + box.height / 2, { steps: 6 })
    await page.mouse.up()
    const after = await cell.boundingBox()
    assert(after && Math.abs(after.width - box.width) < 2, `the column changed width: ${box.width} to ${after?.width}`)
    assert((await page.locator('.column-resize-handle').count()) === 0, 'a resize handle is drawn')
    await cell.hover()
    await page.locator('.bn-side-menu [draggable="true"]').click()
    const menu = page.getByRole('menu')
    await menu.getByRole('menuitem', { name: '刪除' }).waitFor()
    const said = await menu.innerText()
    assert(!/顏色|欄標題/.test(said), `the menu offers ${said}`)
    await page.keyboard.press('Escape')
    await page.locator('.bn-table-handle').first().click()
    const row = await page.getByRole('menu').innerText()
    assert(row.includes('列標題') && !/顏色|欄標題/.test(row), `the row menu offers ${row}`)
    await page.keyboard.press('Escape')
  })

  let saves = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/api/actions/doc.put_blocks')) saves++
  })

  await step(page, '切到 Markdown：不改就不存，內容和原本一樣', async () => {
    await saved()
    await inTitleBar(page)
    const before = await read()
    const count = saves
    await toggle(page).click()
    await source(page).waitFor()
    const value = await source(page).inputValue()
    assert(value.includes('## 第一天') && value.includes('* 帶水\n* 帶傘'), `source: ${value}`)
    await preview(page).locator('table').waitFor()
    // Longer than a pause in typing takes to be saved.
    await page.waitForTimeout(1000)
    assert(saves === count, 'opening it saved something')
    assert((await read()).basis === before.basis, 'the doc changed')
  })

  await step(page, '打字：預覽跟著變、自動存檔，中文輸入法不掉字，HTML 只是文字', async () => {
    await caretAfter('伏見稻荷')
    const cdp = ann.cdp
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    for (const text of ['ㄨ', '午ㄘㄢ', '午餐吃']) {
      await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    }
    await page.waitForTimeout(1200)
    await cdp.send('Input.insertText', { text: '午餐吃烏龍麵。' })
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.type('<img src=x onerror=alert(1)> 和 List<int>')
    await preview(page).getByText('List<int>').waitFor()
    assert((await preview(page).locator('img[src="x"]').count()) === 0, 'the HTML became an element')
    await stored('午餐吃烏龍麵。')
    await stored('List\\<int>')
    await shot(page, 'desktop')
    await atRest(page.locator('body'), { subtree: true })
    assert((await checkIconsOpaque(page)).length === 0, 'an icon is translucent')
  })

  await step(page, '別人改了另一段：打到一半的字留著，兩邊都在', async () => {
    await caretAfter('午餐')
    await page.keyboard.type(' 還要排隊')
    await otherChanges('第一天', '## 第一天（改）')
    await until(async () => (await source(page).inputValue()).includes('## 第一天（改）'), 'the change shows')
    await page.keyboard.type('很久')
    await stored('午餐吃烏龍麵。 還要排隊很久')
    assert((await read()).markdown.includes('## 第一天（改）'), 'their change was lost')
    assert((await source(page).inputValue()).includes('還要排隊很久'), 'the typing was lost')
  })

  await step(page, '組字中途別人改了另一段：原文不動，組完兩邊都在', async () => {
    await caretAfter('午餐')
    await ann.cdp.send('Input.imeSetComposition', { text: 'ㄓㄣ', selectionStart: 2, selectionEnd: 2 })
    await otherChanges('伏見', '早上改去嵐山。')
    await lookAgain(page)
    await page.waitForTimeout(500)
    assert(!(await source(page).inputValue()).includes('嵐山'), 'the source was written during composition')
    await ann.cdp.send('Input.insertText', { text: '真的' })
    await until(async () => (await source(page).inputValue()).includes('嵐山'), 'the change shows afterwards')
    await stored('很久真的')
    assert((await read()).markdown.includes('嵐山'), 'their change was lost')
  })

  await step(page, '別人改了同一段：出現衝突卡片，可以選', async () => {
    await caretAfter('午餐')
    await page.keyboard.type('，好吃')
    await otherChanges('午餐', '午餐改吃拉麵。')
    await page.locator('.doc-clash').waitFor({ timeout: 15000 })
    assert((await source(page).inputValue()).includes('好吃'), 'the typing was replaced')
    await shot(page, 'clash')
    await source(page).evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(0, 0))
    await page.getByRole('button', { name: '到這一段' }).click()
    const selected = () =>
      source(page).evaluate((el) => {
        const box = el as HTMLTextAreaElement
        return box === document.activeElement && box.value.slice(box.selectionStart, box.selectionEnd)
      })
    await until(async () => String(await selected()).startsWith('午餐'), 'it does not go to the paragraph')
    await page.getByRole('button', { name: '保留我的' }).click()
    await stored('，好吃')
  })

  await step(page, '打完馬上切回編輯器、離開、重新整理，內容都在', async () => {
    await caretAfter('好吃')
    await page.keyboard.type('！')
    await toggle(page).click()
    await page.locator('.doc > .doc-editor').getByText('好吃！').waitFor()
    await toggle(page).click()
    await caretAfter('好吃')
    await page.keyboard.type('下次再來')
    await page.goto(`${base}/`)
    await stored('好吃！下次再來')
    await page.goto(url())
    await source(page).waitFor()
    assert((await source(page).inputValue()).includes('下次再來'), 'not there after coming back')
    await preview(page).getByText('下次再來').waitFor()
  })

  await step(page, '在 Markdown 裡貼圖片：上傳後變成圖片語法，預覽看得到', async () => {
    await caretAfter('下次再來')
    await source(page).evaluate(async (el) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 40
      canvas.getContext('2d')?.fillRect(0, 0, 40, 40)
      const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
      const data = new DataTransfer()
      data.items.add(new File([png as Blob], 'dot.png', { type: 'image/png' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await until(async () => (await source(page).inputValue()).includes('](aina://file/'), 'no image in the source')
    await preview(page).locator('img[src*="/content"], img[src^="blob:"]').first().waitFor()
    await stored('](aina://file/')
  })

  await step(page, '手機和深色：兩個分頁切換', async () => {
    const state = await ann.context.storageState()
    for (const [name, opts] of [
      ['mobile', { mobile: true }],
      ['mobile-dark', { mobile: true, dark: true }],
      ['desktop-dark', { dark: true }],
    ] as const) {
      const other = await open(browser, { ...opts, state })
      // The choice comes with what this browser remembers.
      await other.page.goto(url())
      await source(other.page).waitFor()
      // Not the toolbar's buttons: where they do not fit, the row slides.
      await checkNoOverflow(other.page, '.doc-source, .doc-preview')
      const wide = await other.page.evaluate(() => {
        const bar = (document.querySelector('.doc-toolbar') as HTMLElement).getBoundingClientRect()
        const scroller = document.querySelector('.main-scroll') as HTMLElement
        return { bar: bar.right - window.innerWidth, page: scroller.scrollWidth - scroller.clientWidth }
      })
      assert(wide.bar <= 0 && wide.page === 0, `the toolbar widens the page: ${JSON.stringify(wide)}`)
      await inTitleBar(other.page)
      await checkNoOverflow(other.page, '.titlebar')
      await shot(other.page, name)
      if ('mobile' in opts) {
        assert(!(await preview(other.page).isVisible()), 'both panes show on a phone')
        const button = await tools(other.page).getByRole('button', { name: '粗體' }).boundingBox()
        assert(button && button.width >= 40 && button.height >= 40, `too small for a finger: ${JSON.stringify(button)}`)
        await other.page.getByRole('button', { name: '預覽' }).click()
        await preview(other.page).getByText('下次再來').waitFor()
        assert(!(await tools(other.page).isVisible()), 'the toolbar stays over the preview')
        assert(!(await source(other.page).isVisible()), 'the source stays beside the preview')
        await shot(other.page, `${name}-preview`)
      }
      await other.context.close()
    }
  })

  await step(page, '只能讀的文件沒有 Markdown', async () => {
    await call(page, 'projects.retire', { projectId: at.projectId })
    await page.goto(url())
    await page.locator('.doc-editor .bn-editor').waitFor()
    assert((await toggle(page).count()) === 0, 'a doc that cannot be edited offers Markdown')
    assert((await source(page).count()) === 0, 'it shows the source')
  })
}

/** Others save while the cursor stands somewhere, and lines that Markdown could write another way. */
async function cursors(port: number) {
  const { step, base, page, url, read, stored, caretAfter, otherChanges, writesMarkdown, newDoc, value, shows } =
    await desk(port)
  await writesMarkdown()

  await step(page, '別人存檔時游標留在原地：清單第三項、兩段中間的空行、文件最後的空行', async () => {
    await newDoc('清單', '* 一\n* 二\n* 三')
    await caretAfter('三')
    await page.keyboard.type(' pack the ')
    await stored('三 pack the')
    await otherChanges('一', '* 別人把第一項改得很長')
    await shows('別人把第一項改得很長')
    await page.keyboard.type('bag')
    await stored('* 三 pack the bag')
    assert((await value()) === '* 別人把第一項改得很長\n* 二\n* 三 pack the bag', `source: ${await value()}`)

    await newDoc('段落', '第一段\n\n第二段')
    await caretAfter('第二段')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await otherChanges('第一段', '第一段改過了')
    await shows('第一段改過了')
    await page.keyboard.type('最後一段')
    await stored('第一段改過了\n\n第二段\n\n最後一段')

    await caretAfter('第一段')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await otherChanges('第一段', '又改了一次')
    await shows('又改了一次')
    await page.keyboard.type('夾在中間')
    await stored('又改了一次\n\n夾在中間\n\n第二段\n\n最後一段')
  })

  await step(page, '有網址的段落改一個字，只多那個字；存不下的寫法說得出是哪裡', async () => {
    await newDoc('網址', '**重點** 看 https://a.b/x\n第二行 *斜*\n\n<https://a.b/x>，說明')
    for (const word of ['甲', '乙']) {
      await page.goto(`${base}/`)
      await page.goto(url())
      await caretAfter('第二行')
      await page.keyboard.type(word)
      await caretAfter('說明')
      await page.keyboard.type(word)
      await stored(`說明${word === '甲' ? '甲' : '甲乙'}`)
    }
    assert(
      (await read()).markdown === '**重點** 看 https://a.b/x  \n第二行 *斜*甲乙\n\n<https://a.b/x>，說明甲乙\n',
      `stored: ${(await read()).markdown}`,
    )
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.type('見 [`foo()`](https://a.b/y)')
    const note = page.locator('.doc-preview-note')
    await note.waitFor()
    assert(/`foo\(\)`.*連結文字不能是行內程式碼/.test(await note.innerText()), `the note: ${await note.innerText()}`)
  })
}

/** Undo, and what a long doc costs. */
async function longDoc(port: number) {
  const {
    step,
    ann,
    page,
    at,
    read,
    until,
    stored,
    saved,
    caretAfter,
    otherChanges,
    writesMarkdown,
    newDoc,
    value,
    shows,
  } = await desk(port)

  await writesMarkdown()

  await step(page, '別人存檔之後 ⌘Z 還能用：先退回他的修改，再退回自己打的字，重做也行', async () => {
    await newDoc('復原', '第一段\n\n第二段')
    await caretAfter('第二段')
    await page.keyboard.type('👍')
    await stored('第二段👍')
    await otherChanges('第一段', '第一段改過了')
    await shows('第一段改過了')
    await page.keyboard.type('好')
    const steps = ['第一段改過了\n\n第二段👍', '第一段\n\n第二段👍', '第一段\n\n第二段']
    for (const words of steps) {
      await page.keyboard.press('ControlOrMeta+z')
      assert((await value()) === words, `after undo: ${await value()}`)
    }
    for (const words of [...steps.toReversed().slice(1), '第一段改過了\n\n第二段👍好']) {
      await page.keyboard.press('ControlOrMeta+Shift+z')
      assert((await value()) === words, `after redo: ${await value()}`)
    }
    await stored('第一段改過了\n\n第二段👍好')
  })

  await step(page, '長文件存檔時不重算整頁的樣式，兩種編輯器都是', async () => {
    const long = Array.from({ length: 700 }, (_, i) => `第 ${i} 段，早上去走走，下午喝茶。`).join('\n\n')
    await newDoc('長文件', `${long}\n\n最後`)
    /** Seconds the browser has spent on styles since the page opened. */
    const styles = async () => {
      const { metrics } = await ann.cdp.send('Performance.getMetrics')
      return metrics.find((m) => m.name === 'RecalcStyleDuration')?.value ?? 0
    }
    await ann.cdp.send('Performance.enable')
    for (const kind of ['markdown', 'doc'] as const) {
      if (kind === 'doc') {
        await toggle(page).click()
        await page.locator('.doc > .doc-editor .bn-block-content').last().click()
        await page.keyboard.press('End')
      }
      let spent = 0
      for (const letter of 'abcdef') {
        await page.keyboard.type(letter)
        await page.waitForTimeout(300)
        const before = await styles()
        await stored(`${kind === 'doc' ? 'abcdef' : ''}${'abcdef'.slice(0, 'abcdef'.indexOf(letter) + 1)}`)
        await saved()
        spent += (await styles()) - before
      }
      console.log(`  styles while saving six times (${kind}): ${Math.round(spent * 1000)} ms`)
      assert(spent < 0.1, `${kind}: ${spent} s of styles while saving six times`)
    }
    await toggle(page).click()
    await source(page).waitFor()
  })

  await step(page, '長文件裡別人一次改了頭尾兩段：不卡住，⌘Z 還能用', async () => {
    await caretAfter('最後')
    await page.keyboard.type('鱻')
    await stored('鱻')
    const { blocks } = await call<{ blocks: { id: string; content: string }[] }>(page, 'doc.blocks', at)
    const ends = [blocks[0], blocks.at(-2)].map((b, i) => {
      assert(b, 'no block')
      const content = [{ type: 'text', text: `別人改了${i ? '尾' : '頭'}`, styles: {} }]
      return { blockId: b.id, content: JSON.stringify({ ...JSON.parse(b.content), content }) }
    })
    const before = await value()
    await page.evaluate(() => {
      const w = window as unknown as { longest: number }
      w.longest = 0
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.longest = Math.max(w.longest, e.duration)
      }).observe({ entryTypes: ['longtask'] })
    })
    await call(page, 'doc.put_blocks', { ...at, basis: (await read()).basis, puts: ends, deletes: [] })
    await shows('別人改了頭')
    await shows('別人改了尾')
    await page.waitForTimeout(500)
    const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest)
    console.log(`  longest task when both ends change: ${Math.round(longest)} ms`)
    assert(longest < 300, `the page stood still for ${longest} ms`)
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    assert((await value()) === before, 'undo did not take both places back')
    await page.keyboard.press('ControlOrMeta+z')
    assert(!(await value()).includes('鱻'), 'undo did not reach what was typed')
    await until(async () => !(await read()).markdown.includes('別人改了'), 'the undone text is saved')
  })
}

/** The two sides scroll as one. */
async function scrolling(port: number) {
  const { step, page, until, stored, caretAfter, writesMarkdown, newDoc, value } = await desk(port)

  await writesMarkdown()

  await step(page, '日期開頭的一行照樣存檔，兩種編輯器都是', async () => {
    await newDoc('日期', '20261224. 聖誕夜\n\n前面')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.type('後面')
    await stored('後面')
    await toggle(page).click()
    const line = page.locator('.doc > .doc-editor .bn-block-content').last()
    await line.click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('20261225. 聖誕節')
    await stored('20261225\\. 聖誕節')
    await page.keyboard.type('快樂')
    await stored('20261224\\. 聖誕夜\n\n前面\n\n後面\n\n20261225\\. 聖誕節快樂')
    await toggle(page).click()
    await source(page).waitFor()
  })

  /** Where the two sides are, and how far each can go. */
  const sides = () =>
    page.evaluate(() =>
      ['.doc-source', '.doc-preview'].map((s) => {
        const el = document.querySelector(s) as HTMLElement
        return { top: el.scrollTop, max: el.scrollHeight - el.clientHeight, height: el.clientHeight }
      }),
    )
  /** Waits until neither side has moved for a while. */
  async function still() {
    let before = ''
    await until(async () => {
      const now = JSON.stringify(await sides())
      const same = now === before
      before = now
      if (!same) await page.waitForTimeout(150)
      return same
    }, 'the two sides never came to rest')
    return sides()
  }
  async function wheel(over: Locator, by: number) {
    await over.hover()
    await page.mouse.wheel(0, by)
    await page.waitForTimeout(200)
    return still()
  }
  /**
   * How far down its content a heading is on each side. In the box it is found without the page's own way of
   * finding it: by how tall a copy of the box is with only the text up to there.
   */
  const heading = (title: string) =>
    page.evaluate((title) => {
      const box = document.querySelector('.doc-source') as HTMLTextAreaElement
      const copy = box.cloneNode() as HTMLTextAreaElement
      copy.value = `${box.value.slice(0, box.value.indexOf(`## ${title}`))}x`
      copy.style.width = `${box.offsetWidth}px`
      copy.style.height = '0px'
      copy.style.overflowY = 'scroll'
      box.after(copy)
      const style = getComputedStyle(copy)
      const source = copy.scrollHeight - Number.parseFloat(style.paddingBottom) - Number.parseFloat(style.lineHeight)
      copy.remove()
      const preview = document.querySelector('.doc-preview') as HTMLElement
      const found = [...preview.querySelectorAll('h2')].find((h) => h.textContent === title) as HTMLElement
      const block = found.closest('.bn-block-outer') as HTMLElement
      const drawn = block.getBoundingClientRect().top - preview.getBoundingClientRect().top + preview.scrollTop
      return { source, preview: drawn, heights: [box.scrollHeight, preview.scrollHeight] }
    }, title)

  /**
   * Scrolls one side until the heading is on the line that is matched, which is as far down the window as the
   * side is scrolled, and says how far the heading is from that line on the other side.
   */
  async function matched(title: string, lead: 0 | 1) {
    const at = await heading(title)
    const before = await still()
    const content = lead ? at.preview : at.source
    const to = (content * (before[lead]?.max ?? 0)) / (at.heights[lead] ?? 1)
    const after = await wheel(lead ? preview(page) : source(page), to - (before[lead]?.top ?? 0))
    const other = after[lead ? 0 : 1]
    assert(other && other.max > 0, 'the other side does not scroll')
    const off = (lead ? at.source : at.preview) - other.top - (other.top / other.max) * other.height
    console.log(`  ${title}, led by the ${lead ? 'preview' : 'source'}: ${Math.round(off)} px off`)
    return off
  }

  await step(page, '左右依內容同步捲動：高圖、長清單、折行的段落，打字不會把原文捲走', async () => {
    const long = (n: number) =>
      Array.from({ length: n }, (_, i) => `第 ${i} 段。${'沿著鴨川慢慢走，看水鳥，喝一杯茶。'.repeat(12)}`)
    const list = Array.from({ length: 50 }, (_, i) => `* 清單 ${i}`).join('\n')
    const parts = [
      '## 開頭',
      ...long(6),
      '## 圖',
      '這裡放圖',
      '## 清單',
      list,
      '## 後段',
      ...long(8),
      '## 結尾',
      '到了',
    ]
    await newDoc('捲動', parts.join('\n\n'))
    await caretAfter('這裡放圖')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await source(page).evaluate(async (el) => {
      const canvas = document.createElement('canvas')
      canvas.width = 300
      canvas.height = 900
      canvas.getContext('2d')?.fillRect(0, 0, 300, 900)
      const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
      const data = new DataTransfer()
      data.items.add(new File([png as Blob], 'tall.png', { type: 'image/png' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await until(async () => (await value()).includes('](aina://file/'), 'no image in the source')
    await until(
      () =>
        preview(page)
          .locator('img')
          .first()
          .evaluate((img) => img.getBoundingClientRect().height > 500)
          .catch(() => false),
      'the tall picture is not drawn',
    )
    await source(page).evaluate((el) => {
      el.blur()
      el.scrollTop = 0
    })
    await still()

    // The top of the block is what is matched: 12 px is half a line of the box and what the glide leaves.
    for (const title of ['圖', '清單', '後段']) {
      assert(Math.abs(await matched(title, 0)) < 12, `${title}: the preview is not where the source is`)
    }
    for (const title of ['清單', '圖']) {
      assert(Math.abs(await matched(title, 1)) < 12, `${title}: the source is not where the preview is`)
    }
    await shot(page, 'scrolled')

    // The toolbar is under the title bar, the halves under it down to the bottom, and the page does not scroll.
    const fills = await page.evaluate(() => {
      const rect = (s: string) => (document.querySelector(s) as HTMLElement).getBoundingClientRect()
      const scroller = document.querySelector('.main-scroll') as HTMLElement
      return {
        bar: rect('.doc-markdown-head').top - rect('.titlebar').bottom,
        above: ['.doc-source', '.doc-preview'].map((s) => rect(s).top - rect('.doc-markdown-head').bottom),
        below: ['.doc-source', '.doc-preview'].map((s) => rect('.main').bottom - rect(s).bottom),
        page: scroller.scrollHeight - scroller.clientHeight,
      }
    })
    // One pixel of line under the title bar, and one of the frame at the bottom.
    const near = [fills.bar, ...fills.above, ...fills.below]
    assert(
      near.every((g) => g >= -0.5 && g <= 1.5),
      JSON.stringify(fills),
    )
    assert(fills.page === 0, `the page scrolls by ${fills.page}`)

    const atEnd = (all: Awaited<ReturnType<typeof sides>>) => all.every((s) => s.max > 0 && s.max - s.top < 2)
    const atStart = (all: Awaited<ReturnType<typeof sides>>) => all.every((s) => s.top < 2)
    assert(atEnd(await wheel(source(page), 100_000)), `the ends: ${JSON.stringify(await sides())}`)
    assert(atStart(await wheel(preview(page), -100_000)), `the starts: ${JSON.stringify(await sides())}`)
    await preview(page).focus()
    await page.keyboard.press('End')
    await page.waitForTimeout(200)
    assert(atEnd(await still()), `by the keyboard: ${JSON.stringify(await sides())}`)

    // The preview led last; then the person types. The preview is what moves.
    await matched('清單', 1)
    await source(page).evaluate((el) => {
      const box = el as HTMLTextAreaElement
      const end = box.value.indexOf('\n', box.value.indexOf('## 清單'))
      box.focus({ preventScroll: true })
      box.setSelectionRange(end, end)
    })
    const [box] = await still()
    await page.keyboard.type('之後')
    await stored('## 清單之後')
    const [after] = await still()
    assert(box && after && Math.abs(after.top - box.top) < 1, `typing moved the source: ${box?.top} to ${after?.top}`)

    await page.getByRole('button', { name: '詳細資訊' }).click()
    await shot(page, 'details')
    await checkNoOverflow(page, '.doc')
    await page.getByRole('button', { name: '關閉詳細資訊' }).click()
  })
}

/** Names and the toolbar. */
async function toolbar(port: number) {
  const { step, base, ann, page, at, until, stored, caretAfter, writesMarkdown, newDoc, value } = await desk(port)

  await writesMarkdown()

  await step(page, 'Markdown 模式下新文件直接取名，打完游標進原文；選單重新命名也有輸入框', async () => {
    await page.goto(`${base}/p/${at.projectId}`)
    await page.getByRole('button', { name: '在「京都旅行」裡面新增' }).click()
    await page.getByRole('menuitem', { name: '文件' }).click()
    const name = page.getByRole('textbox', { name: '名稱' })
    await name.fill('新的一頁')
    await name.press('Enter')
    await source(page).waitFor()
    await until(() => source(page).evaluate((el) => el === document.activeElement), 'the caret is not in the source')
    await page.locator('.breadcrumb').getByText('新的一頁').waitFor()
    await page.getByRole('button', { name: '詳細資訊' }).click()
    await page.getByRole('button', { name: '「新的一頁」的動作' }).click()
    await page.getByRole('menuitem', { name: '改名' }).click()
    await name.fill('改過的名稱')
    await name.press('Enter')
    await page.locator('.breadcrumb').getByText('改過的名稱').waitFor()
    await page.getByRole('button', { name: '關閉詳細資訊' }).click()
  })

  const tool = (name: string) => tools(page).getByRole('button', { name, exact: true })
  const inBox = () => source(page).evaluate((el) => el === document.activeElement)
  /** Selects these words in the box; with none, puts the cursor after `before`. */
  const select = (before: string, words = '') =>
    source(page).evaluate(
      (el, [before, words]) => {
        const box = el as HTMLTextAreaElement
        const at = box.value.indexOf(before as string) + (before as string).length
        box.focus({ preventScroll: true })
        box.setSelectionRange(at, at + (words as string).length)
      },
      [before, words],
    )

  await step(page, '工具列：按鈕和快捷鍵改原文並存起來，⌘Z 一次退回，焦點留在原文', async () => {
    await newDoc('工具列', '甲乙丙\n\n第二行\n\n第三行')
    await select('甲', '乙')
    await tool('粗體').click()
    assert((await value()).startsWith('甲**乙**丙') && (await inBox()), `bold: ${await value()}`)
    await page.keyboard.press('ControlOrMeta+z')
    assert((await value()).startsWith('甲乙丙'), `one undo: ${await value()}`)
    await select('甲', '乙')
    await page.keyboard.press('ControlOrMeta+Shift+s')
    await stored('甲~~乙~~丙')

    // Two lines in one command are one step back.
    const before = await value()
    await source(page).evaluate((el) => {
      const box = el as HTMLTextAreaElement
      box.setSelectionRange(box.value.indexOf('第二行'), box.value.length)
    })
    await tool('編號清單').click()
    await stored('1. 第二行\n2. 第三行')
    await page.keyboard.press('ControlOrMeta+z')
    assert((await value()) === before, `one undo of two lines: ${await value()}`)

    await select('第三行')
    await tool('表格').click()
    await page.keyboard.type('品項')
    await stored('| 品項')

    // The keyboard: one stop, arrows within, and back in the box afterwards.
    await select('甲')
    await tool('粗體').focus()
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
    await page.keyboard.press('ArrowRight')
    assert((await focused()) === '斜體', `right of bold: ${await focused()}`)
    await page.keyboard.press('End')
    assert((await focused()) === '分隔線', `the last: ${await focused()}`)
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    assert((await inBox()) && (await value()).startsWith('甲**粗體**'), `by the keyboard: ${await value()}`)
    await page.keyboard.press('ControlOrMeta+z')

    const typed = await value()
    await ann.cdp.send('Input.imeSetComposition', { text: 'ㄓ', selectionStart: 1, selectionEnd: 1 })
    await tool('粗體').click()
    assert((await value()) === typed.replace('甲', '甲ㄓ'), `during composition: ${await value()}`)
    await ann.cdp.send('Input.insertText', { text: '中' })

    await tool('圖片').click()
    await page.getByRole('dialog').waitFor()
    await page.keyboard.press('Escape')

    // On an empty line the words put in are typed over, and what is saved is what was typed, in the mark.
    await caretAfter('第二行')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await tool('粗體').click()
    await page.keyboard.type('打的字')
    await stored('第二行\n\n**打的字**')

    // In the middle of a long doc the box stays where it was scrolled to.
    await newDoc('長的', Array.from({ length: 80 }, (_, i) => `第 ${i} 行`).join('\n\n'))
    await source(page).evaluate((el) => {
      el.scrollTop = 600
    })
    await select('第 20 ', '行')
    const top = () => source(page).evaluate((el) => el.scrollTop)
    const was = await top()
    await tool('斜體').click()
    await stored('第 20 *行*')
    assert((await top()) === was, `the box jumped from ${was} to ${await top()}`)
  })
}

await Promise.all([oneDoc, cursors, longDoc, scrolling, toolbar].map((run, i) => run(PORT + i)))
finish()

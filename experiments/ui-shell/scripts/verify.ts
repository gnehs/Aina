/**
 * Drives the built shell in headless Chromium through the whole first-use
 * flow, at desktop and phone widths, in light and dark. Writes screenshots to
 * out/<run>/ and a summary to out/report.json, copies the chosen shots into
 * docs/decisions/assets/, and exits non-zero on any failed check or console error.
 *
 *   bun run verify            build, then check
 *   bun scripts/verify.ts     check the current dist/
 */
import { spawn } from "node:child_process"
import { copyFileSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type Browser, type BrowserContext, chromium, type Locator, type Page } from "playwright"

const ROOT = new URL("..", import.meta.url).pathname
const OUT = join(ROOT, "out")
const ASSETS = join(ROOT, "../../docs/decisions/assets")
const PORT = 5312
const BASE = `http://127.0.0.1:${PORT}`

type Run = { name: string; width: number; height: number; scheme: "light" | "dark"; mobile: boolean }
const RUNS: Run[] = [
  { name: "desktop-light", width: 1280, height: 800, scheme: "light", mobile: false },
  { name: "desktop-dark", width: 1280, height: 800, scheme: "dark", mobile: false },
  { name: "mobile-light", width: 390, height: 844, scheme: "light", mobile: true },
  { name: "mobile-dark", width: 390, height: 844, scheme: "dark", mobile: true },
]

/** Which screenshots become decision-doc evidence: `<run>/<shot>` → asset name. */
const PUBLISH: Record<string, string> = {
  "desktop-light/02-login-expired": "15-10-login-expired",
  "desktop-light/05-new-project": "15-10-new-project-dialog",
  "desktop-light/08-dragging": "15-10-drag-light",
  "desktop-dark/08-dragging": "15-10-drag-dark",
  "desktop-light/10-rename-ime": "15-10-rename-ime",
  "desktop-light/11-conflict": "15-10-conflict-toast",
  "desktop-light/13-time-machine": "15-10-time-machine",
  "desktop-dark/14-rewind-confirm": "15-10-rewind-confirm-dark",
  "desktop-light/16-palette": "15-10-command-palette",
  "desktop-light/17-node": "15-10-node-page",
  "desktop-dark/18-project": "15-10-project-dark",
  "mobile-light/04-drawer": "15-10-mobile-drawer",
  "mobile-dark/17-node": "15-10-mobile-node-dark",
  "mobile-light/13-time-machine": "15-10-mobile-time-machine",
}

type StepResult = { step: string; ok: boolean; detail?: string }
type RunResult = { run: string; steps: StepResult[]; consoleErrors: string[] }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(BASE)
      if (res.ok) return
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error("preview server did not start")
}

async function labels(page: Page, tree: string): Promise<string[]> {
  return page.getByRole("tree", { name: tree }).getByRole("treeitem").evaluateAll((els) =>
    els.map((e) => `${e.getAttribute("aria-level")}:${e.getAttribute("aria-label")}`),
  )
}

async function openSidebar(page: Page, run: Run) {
  if (!run.mobile) return
  await page.waitForTimeout(100)
  await page.waitForFunction(() => !document.querySelector(".nav-drawer[data-ending-style], .nav-drawer[data-starting-style]"))
  if (await page.getByRole("button", { name: "關閉側邊欄" }).isVisible()) return
  const open = page.getByRole("button", { name: "打開側邊欄" })
  if (await open.isVisible()) {
    await open.click()
    await page.getByRole("tree", { name: "我的專案" }).waitFor()
    await page.waitForTimeout(450)
  }
}

async function closeSidebar(page: Page, run: Run) {
  if (!run.mobile) return
  const close = page.getByRole("button", { name: "關閉側邊欄" })
  if (await close.isVisible()) await close.click()
  await page.waitForTimeout(100)
  await page.waitForFunction(() => !document.querySelector(".nav-drawer"))
}

async function row(page: Page, name: string): Promise<Locator> {
  const r = page.getByRole("treeitem", { name, exact: true })
  await r.first().waitFor()
  return r.first()
}

/** Icons must be fully opaque: no opacity on them or any ancestor, and an opaque stroke color. */
async function checkIconsOpaque(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const bad: string[] = []
    const alphaOf = (color: string) => {
      const m = color.match(/rgba?\(([^)]+)\)/)
      if (m) {
        const parts = m[1]!.split(/[ ,/]+/).filter(Boolean)
        return parts.length === 4 ? Number(parts[3]) : 1
      }
      const c = color.match(/color\([^)]*\/\s*([\d.]+)\)/)
      return c ? Number(c[1]) : 1
    }
    for (const svg of document.querySelectorAll("svg")) {
      const rect = svg.getBoundingClientRect()
      if (!rect.width || !svg.checkVisibility()) continue
      let el: Element | null = svg
      while (el && el !== document.documentElement) {
        const cs = getComputedStyle(el)
        if (Number(cs.opacity) < 1 && !el.matches("[data-starting-style],[data-ending-style]")) {
          bad.push(`opacity ${cs.opacity} on ${el.tagName.toLowerCase()}.${el.getAttribute("class") ?? ""}`)
          break
        }
        el = el.parentElement
      }
      const color = getComputedStyle(svg).color
      if (alphaOf(color) < 1) bad.push(`translucent icon color ${color} in .${svg.parentElement?.className}`)
    }
    return [...new Set(bad)]
  })
}

async function shot(page: Page, run: Run, name: string) {
  const dir = join(OUT, run.name)
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${name}.png`) })
}

/** Real IME composition through the DevTools protocol, then Enter while it's still composing. */
async function composeThenEnter(page: Page, context: BrowserContext, text: string) {
  const cdp = await context.newCDPSession(page)
  await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length })
  await page.keyboard.press("Enter")
  return cdp
}

async function flow(page: Page, context: BrowserContext, run: Run, step: (name: string, fn: () => Promise<void>) => Promise<void>) {
  const tag = run.name
  const projectName = `搬家${run.mobile ? "M" : "D"}${run.scheme === "dark" ? "暗" : "亮"}`

  await step("登入連結過期時說明原因", async () => {
    await page.goto(`${BASE}/login?token=expired-abc`)
    await page.getByRole("heading", { name: "這個登入連結已經過期" }).waitFor()
    assert(await page.getByRole("button", { name: "使用 passkey 登入" }).isDisabled(), "passkey button should be a disabled placeholder")
    await shot(page, run, "02-login-expired")
  })

  await step("有效的登入連結會登入並進到主畫面", async () => {
    await page.goto(`${BASE}/login`)
    await shot(page, run, "01-login")
    await page.goto(`${BASE}/login?token=valid-${tag}-${Date.now()}`)
    await page.waitForURL(/\/p\/travel$/)
    await page.getByRole("heading", { name: "旅行安排", level: 1 }).waitFor()
    await shot(page, run, "03-home")
  })

  await step("用過的登入連結被拒絕", async () => {
    await page.goto(`${BASE}/login?token=used-${tag}`)
    await page.getByRole("heading", { name: "這個登入連結已經用過了" }).waitFor()
    await page.goto(`${BASE}/`)
    await page.waitForURL(/\/p\/travel$/)
  })

  await step("樹有正確的 ARIA", async () => {
    await openSidebar(page, run)
    const trees = await page.getByRole("tree").count()
    assert(trees >= 3, `expected at least 3 trees, got ${trees}`)
    const travel = await row(page, "旅行安排")
    assert((await travel.getAttribute("aria-level")) === "1", "project row is level 1")
    assert((await travel.getAttribute("aria-expanded")) === "true", "open project has aria-expanded=true")
    const daily = await row(page, "每日行程")
    assert((await daily.getAttribute("aria-level")) === "3", "nested node is level 3")
    const stops = await page.getByRole("tree", { name: "我的專案" }).locator('[role="treeitem"][tabindex="0"]').count()
    assert(stops === 1, `one tab stop per tree, got ${stops}`)
    if (run.mobile) await shot(page, run, "04-drawer")
  })

  await step("新增專案", async () => {
    await openSidebar(page, run)
    await page.getByRole("button", { name: "新增專案" }).click()
    const dialog = page.getByRole("dialog", { name: "新增專案" })
    await dialog.waitFor()
    await dialog.getByLabel("專案名稱").fill(projectName)
    await dialog.getByRole("radio", { name: "🏠" }).check()
    await page.waitForTimeout(250)
    await shot(page, run, "05-new-project")
    await dialog.getByLabel("專案名稱").press("Enter")
    await page.getByRole("heading", { name: projectName, level: 1 }).waitFor()
    assert(/\/p\/p-/.test(page.url()), "navigated to the new project")
  })

  const created: Record<string, string> = { doc: "搬家清單", sheet: "預算", database: "家具" }
  await step("建立文件、試算表和資料庫", async () => {
    for (const [kind, name] of [
      ["文件", created.doc],
      ["試算表", created.sheet],
    ] as const) {
      await page.getByRole("group", { name: "新增" }).getByRole("button", { name: kind, exact: true }).click()
      const input = page.getByRole("textbox", { name: "名稱" })
      await input.waitFor()
      await input.fill(name)
      await input.press("Enter")
      await page.getByRole("heading", { name, level: 1 }).waitFor()
      await page.getByRole("navigation", { name: "所在位置" }).getByRole("link", { name: projectName }).click()
      await page.getByRole("heading", { name: projectName, level: 1 }).waitFor()
    }
    await openSidebar(page, run)
    const docRow = await row(page, created.doc)
    await docRow.click()
    await page.getByRole("heading", { name: created.doc, level: 1 }).waitFor()
    await openSidebar(page, run)
    const again = await row(page, created.doc)
    if (!run.mobile) await again.hover()
    await again.locator('button[aria-label$="的更多動作"]').click()
    await page.getByRole("menuitem", { name: "新增子節點" }).click()
    await page.getByRole("menuitem", { name: "資料庫" }).click()
    const input = page.getByRole("tree", { name: "我的專案" }).getByRole("textbox", { name: "名稱" })
    await input.waitFor()
    await input.fill(created.database)
    await input.press("Enter")
    const db = await row(page, created.database)
    assert((await db.getAttribute("aria-level")) === "3", "database was created under the document")
    const order = await labels(page, "我的專案")
    assert(order.includes(`2:${created.doc}`) && order.includes(`2:${created.sheet}`), `tree shows new nodes: ${order.join(", ")}`)
    await shot(page, run, "06-created")
  })

  await step("拖拉排序", async () => {
    await openSidebar(page, run)
    const before = await labels(page, "我的專案")
    const sheet = await row(page, created.sheet)
    const doc = await row(page, created.doc)
    await sheet.evaluate((e) => e.scrollIntoView({ block: "center" }))
    await page.waitForTimeout(100)
    const from = (await sheet.boundingBox())!
    const to = (await doc.boundingBox())!
    if (!run.mobile) {
      await page.mouse.move(from.x + 60, from.y + from.height / 2)
      await page.mouse.down()
      for (let i = 1; i <= 12; i++) {
        await page.mouse.move(from.x + 60, from.y + from.height / 2 + ((to.y - from.y - 8) * i) / 12)
        await page.waitForTimeout(16)
      }
      await page.waitForTimeout(120)
      await shot(page, run, "08-dragging")
      await page.mouse.up()
    } else {
      const grip = sheet.locator(".tree-grip")
      const g = (await grip.boundingBox())!
      const cdp = await context.newCDPSession(page)
      const x = g.x + g.width / 2
      const y0 = g.y + g.height / 2
      const y1 = to.y + to.height / 2 - 8
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] })
      for (let i = 1; i <= 12; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 12 }] })
        await page.waitForTimeout(16)
      }
      await page.waitForTimeout(120)
      await shot(page, run, "08-dragging")
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    }
    await page.waitForTimeout(400)
    const after = await labels(page, "我的專案")
    const i = (list: string[], n: string) => list.findIndex((l) => l.endsWith(`:${n}`))
    assert(i(before, created.sheet) > i(before, created.doc), "sheet started below the doc")
    assert(i(after, created.sheet) < i(after, created.doc), `sheet moved above the doc by drag: ${after.join(", ")}`)
  })

  await step("鍵盤排序：空白鍵拿起、方向鍵移動、空白鍵放下", async () => {
    await openSidebar(page, run)
    const sheet = await row(page, created.sheet)
    await sheet.focus()
    await page.keyboard.press("Space")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Space")
    await page.waitForTimeout(400)
    const after = await labels(page, "我的專案")
    const i = (n: string) => after.findIndex((l) => l.endsWith(`:${n}`))
    assert(i(created.sheet) > i(created.doc), `keyboard moved the sheet back below the doc: ${after.join(", ")}`)
    await shot(page, run, "09-keyboard-moved")
  })

  if (!run.mobile) {
    await step("不能跨專案搬移，也不能放到最上層", async () => {
      const before = await labels(page, "我的專案")
      const sheet = await row(page, created.sheet)
      await sheet.focus()
      await page.keyboard.press("Space")
      await page.keyboard.press("Home")
      await page.keyboard.press("Space")
      await page.getByText("節點必須放在專案底下。").or(page.getByText("第一版不能把節點搬到別的專案。")).first().waitFor()
      await page.waitForTimeout(300)
      const after = await labels(page, "我的專案")
      assert(JSON.stringify(after) === JSON.stringify(before), `rows unchanged after refused move: ${after.join(", ")}`)
    })

    await step("拖進自己底下不會發生", async () => {
      const before = await labels(page, "我的專案")
      const doc = await row(page, created.doc)
      const db = await row(page, created.database)
      const a = (await doc.boundingBox())!
      const b = (await db.boundingBox())!
      await page.mouse.move(a.x + 60, a.y + a.height / 2)
      await page.mouse.down()
      for (let i = 1; i <= 8; i++) {
        await page.mouse.move(a.x + 60 + i * 6, a.y + a.height / 2 + ((b.y + b.height - a.y) * i) / 8)
        await page.waitForTimeout(16)
      }
      await page.mouse.up()
      await page.waitForTimeout(400)
      const after = await labels(page, "我的專案")
      const docLevel = after.find((l) => l.endsWith(`:${created.doc}`))!
      const dbLevel = after.find((l) => l.endsWith(`:${created.database}`))!
      assert(Number(dbLevel.split(":")[0]) === Number(docLevel.split(":")[0]) + 1, `database still directly under the doc: ${after.join(", ")}`)
      void before
    })
  }

  await step("改名：輸入法組字時按 Enter 不會送出", async () => {
    await openSidebar(page, run)
    const db = await row(page, created.database)
    await db.focus()
    await page.keyboard.press("F2")
    const input = page.getByRole("tree", { name: "我的專案" }).getByRole("textbox", { name: "名稱" })
    await input.waitFor()
    await input.press("ControlOrMeta+A")
    await page.evaluate(() => {
      const w = window as unknown as { __imeEnters: boolean[] }
      w.__imeEnters = []
      document.addEventListener(
        "keydown",
        (e) => {
          if (e.key === "Enter" || e.keyCode === 229) w.__imeEnters.push(e.isComposing || e.keyCode === 229)
        },
        { capture: true },
      )
    })
    const cdp = await composeThenEnter(page, context, "ㄐㄧㄚ")
    await page.waitForTimeout(150)
    const enters = await page.evaluate(() => (window as unknown as { __imeEnters: boolean[] }).__imeEnters)
    assert(enters.length > 0 && enters.every(Boolean), `Enter reached the page while composing: ${JSON.stringify(enters)}`)
    assert(await input.isVisible(), "rename field stays open after Enter during composition")
    await shot(page, run, "10-rename-ime")
    await cdp.send("Input.insertText", { text: "傢俱" })
    await page.waitForTimeout(50)
    assert((await input.inputValue()) === "傢俱", `composition committed into the field: ${await input.inputValue()}`)
    await page.keyboard.press("Enter")
    await row(page, "傢俱")
    created.database = "傢俱"
  })

  await step("版本衝突：告訴使用者別人改過", async () => {
    await openSidebar(page, run)
    await page.waitForTimeout(500)
    await page.evaluate(() => (window as unknown as { __ainaFake: { failNext: (a: string, c: string) => void } }).__ainaFake.failNext("node.rename", "conflict"))
    const doc = await row(page, created.doc)
    await doc.focus()
    await page.keyboard.press("F2")
    const input = page.getByRole("tree", { name: "我的專案" }).getByRole("textbox", { name: "名稱" })
    await input.fill("搬家待辦")
    await input.press("Enter")
    await page.getByText("別人剛改過").waitFor()
    const name = `${created.doc}（阿哲改過）`
    await row(page, name)
    created.doc = name
    await shot(page, run, "11-conflict")
  })

  await step("寫入失敗：還原並說明", async () => {
    await openSidebar(page, run)
    await page.waitForTimeout(500)
    await page.evaluate(() => (window as unknown as { __ainaFake: { failNext: (a: string, c: string) => void } }).__ainaFake.failNext("node.rename", "network"))
    const sheet = await row(page, created.sheet)
    await sheet.focus()
    await page.keyboard.press("F2")
    const input = page.getByRole("tree", { name: "我的專案" }).getByRole("textbox", { name: "名稱" })
    await input.fill("不會存到")
    await input.press("Enter")
    await page.getByText("沒有存到，已經還原").waitFor()
    await row(page, created.sheet)
    assert((await page.getByRole("treeitem", { name: "不會存到" }).count()) === 0, "optimistic name rolled back")
    await shot(page, run, "12-failed")
  })

  await step("建立還原點", async () => {
    await closeSidebar(page, run)
    await page.getByRole("button", { name: "時光機" }).click()
    const panel = page.getByRole("dialog", { name: /時光機/ })
    await panel.waitFor()
    await panel.getByLabel("還原點名稱").fill("刪除前")
    await panel.getByRole("button", { name: "建立還原點" }).click()
    await panel.getByText("刪除前", { exact: true }).waitFor()
    await page.waitForTimeout(300)
    await shot(page, run, "13-time-machine")
    await page.keyboard.press("Escape")
    await panel.waitFor({ state: "hidden" })
  })

  await step("刪除節點後倒回整個專案", async () => {
    await openSidebar(page, run)
    const sheet = await row(page, created.sheet)
    await sheet.focus()
    await page.keyboard.press("Delete")
    await page.getByText(`已刪除「${created.sheet}」`).waitFor()
    assert((await page.getByRole("treeitem", { name: created.sheet, exact: true }).count()) === 0, "deleted row left the tree")
    await closeSidebar(page, run)
    await page.getByRole("button", { name: "時光機" }).click()
    const panel = page.getByRole("dialog", { name: /時光機/ })
    await panel.waitFor()
    const point = panel.getByRole("listitem").filter({ hasText: "刪除前" })
    await point.getByRole("button", { name: "倒回到這裡" }).click()
    const confirm = page.getByRole("alertdialog")
    await confirm.waitFor()
    assert(await confirm.getByText("倒回之前會自動建立一個還原點").isVisible(), "confirm explains the rewind can be undone")
    const focused = await page.evaluate(() => document.activeElement?.textContent)
    assert(focused === "取消", `safe action has focus in the confirm, got ${focused}`)
    await page.waitForTimeout(250)
    await shot(page, run, "14-rewind-confirm")
    await confirm.getByRole("button", { name: "倒回", exact: true }).click()
    await page.getByText(/^已倒回/).waitFor()
    await panel.getByText("倒回前自動建立").first().waitFor()
    await shot(page, run, "15-rewound")
    await page.keyboard.press("Escape")
    await openSidebar(page, run)
    await row(page, created.sheet)
  })

  await step("倒回本身可以反悔", async () => {
    await page.getByRole("button", { name: "反悔" }).click()
    await page.getByText("已回到倒回之前").waitFor()
    await page.waitForTimeout(300)
    assert((await page.getByRole("treeitem", { name: created.sheet, exact: true }).count()) === 0, "undoing the rewind removed the restored node again")
  })

  await step("命令面板跳到節點", async () => {
    if (run.mobile) {
      await openSidebar(page, run)
      await page.getByRole("button", { name: "搜尋與指令" }).click()
    } else {
      await page.keyboard.press("ControlOrMeta+K")
    }
    const input = page.getByRole("combobox", { name: "搜尋節點、專案或指令" })
    await input.waitFor()
    await input.fill("景點")
    await page.waitForTimeout(150)
    await shot(page, run, "16-palette")
    await input.press("Enter")
    await page.waitForURL(/\/n\/n-spots$/)
    await page.getByRole("heading", { name: "景點清單", level: 1 }).waitFor()
    await page.waitForTimeout(250)
    await shot(page, run, "17-node")
  })

  await step("專案總覽", async () => {
    await page.getByRole("navigation", { name: "所在位置" }).getByRole("link", { name: "旅行安排" }).click()
    await page.getByRole("heading", { name: "旅行安排", level: 1 }).waitFor()
    await page.waitForTimeout(250)
    await shot(page, run, "18-project")
  })

  await step("換圖示", async () => {
    await openSidebar(page, run)
    const r = await row(page, "行程地圖")
    if (!run.mobile) await r.hover()
    await r.locator('button[aria-label$="的更多動作"]').click()
    await page.getByRole("menuitem", { name: "換圖示" }).click()
    await page.getByRole("button", { name: "⭐" }).click()
    await page.waitForTimeout(100)
    const emoji = await (await row(page, "行程地圖")).locator(".tree-emoji").textContent()
    assert(emoji === "⭐", `node icon changed, got ${emoji}`)
  })

  if (!run.mobile) {
    await step("拖拉調整側邊欄寬度", async () => {
      const handle = page.getByRole("separator", { name: "調整側邊欄寬度" })
      const box = (await handle.boundingBox())!
      const before = (await page.locator(".split-sidebar").boundingBox())!.width
      await page.mouse.move(box.x + box.width / 2, box.y + 200)
      await page.mouse.down()
      await page.mouse.move(box.x + 60, box.y + 200, { steps: 6 })
      await page.mouse.up()
      const after = (await page.locator(".split-sidebar").boundingBox())!.width
      assert(Math.abs(after - before - 60) < 6, `sidebar widened by ~60px: ${before} → ${after}`)
    })
  }

  await step("圖示沒有半透明", async () => {
    await openSidebar(page, run)
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join("; "))
  })
}

async function runOne(browser: Browser, run: Run): Promise<RunResult> {
  const context = await browser.newContext({
    viewport: { width: run.width, height: run.height },
    colorScheme: run.scheme,
    isMobile: run.mobile,
    hasTouch: run.mobile,
    deviceScaleFactor: 1,
    locale: "zh-TW",
    reducedMotion: "no-preference",
  })
  const page = await context.newPage()
  const consoleErrors: string[] = []
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") consoleErrors.push(`${m.type()}: ${m.text()}`)
  })
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`))
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("verify-started")) {
      localStorage.clear()
      sessionStorage.setItem("verify-started", "1")
    }
  })
  await page.goto(BASE)
  await page.evaluate(() => (window as unknown as { __ainaFake?: { setLatency: (n: number) => void } }).__ainaFake?.setLatency(120))

  const steps: StepResult[] = []
  let broken = false
  const step = async (name: string, fn: () => Promise<void>) => {
    if (broken) {
      steps.push({ step: name, ok: false, detail: "skipped after an earlier failure" })
      return
    }
    try {
      await fn()
      steps.push({ step: name, ok: true })
    } catch (e) {
      broken = true
      steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, " ").slice(0, 260) })
      await shot(page, run, `xx-failed`).catch(() => {})
    }
  }
  await flow(page, context, run, step)
  await context.close()
  return { run: run.name, steps, consoleErrors }
}

const server = spawn(join(ROOT, "node_modules/.bin/vite"), ["preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
  cwd: ROOT,
  stdio: "ignore",
})
let failed = false
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
try {
  await waitForServer()
  const browser = await chromium.launch()
  const results: RunResult[] = []
  for (const run of RUNS) {
    const result = await runOne(browser, run)
    results.push(result)
    const okCount = result.steps.filter((s) => s.ok).length
    console.log(`\n${run.name}: ${okCount}/${result.steps.length} steps, ${result.consoleErrors.length} console errors`)
    for (const s of result.steps) console.log(`  ${s.ok ? "PASS" : "FAIL"} ${s.step}${s.detail ? ` (${s.detail})` : ""}`)
    for (const e of result.consoleErrors) console.log(`  CONSOLE ${e}`)
    if (okCount !== result.steps.length || result.consoleErrors.length) failed = true
  }
  await browser.close()
  writeFileSync(join(OUT, "report.json"), JSON.stringify(results, null, 2))

  mkdirSync(ASSETS, { recursive: true })
  for (const [from, to] of Object.entries(PUBLISH)) {
    const src = join(OUT, `${from}.png`)
    try {
      statSync(src)
    } catch {
      continue
    }
    const dest = join(ASSETS, `${to}.png`)
    copyFileSync(src, dest)
    const kb = statSync(dest).size / 1024
    if (kb > 200) {
      console.log(`  ASSET ${to}.png is ${kb.toFixed(0)} KB, over the 200 KB limit`)
      failed = true
    }
  }
} finally {
  server.kill()
}
process.exit(failed ? 1 : 0)

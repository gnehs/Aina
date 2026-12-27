/** The browser program with a real Chromium and local websites. */
import { test as bunTest, describe, expect } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseStat } from '../programs/processes'
import { sideBySide } from '../testing/side-by-side'
import { startWebsites } from '../testing/websites'
import { findChromium } from './launch'
import { createLink, type Link } from './link'
import type { ActResult, Events, HumanInput, Requests, TabInfo } from './protocol'

const exe = findChromium(process.env.AINA_CHROMIUM ?? null)

bunTest('reads a process from /proc whatever it is called', () => {
  const stat = `4242 (a) b (c) S 17 4242 4242 0 -1 4194304 900 0 0 0 5 3 0 0 20 0 9 0 12345 99999744 2500 18446744073709551615`
  expect(parseStat(stat)).toEqual({ pid: 4242, parent: 17, session: 4242, residentKb: 10_000 })
})

const refIn = (text: string, like: RegExp): string => {
  const line = text.split('\n').find((l) => like.test(l))
  const ref = line?.match(/\[(e\d+)\]/)?.[1]
  if (!ref) throw new Error(`no ref for ${like} in\n${text}`)
  return ref
}

/** A browser program with websites of its own. Nothing starts before it is asked for something. */
function setUp() {
  const dir = mkdtempSync(join(tmpdir(), 'aina-browser-test-'))
  const sites = startWebsites()
  const events: { name: string; value: unknown; body: Buffer }[] = []
  const profile = 'u_one/p_one'
  const lane = 'a_one'

  const start = (env: Record<string, string> = {}, origins = 'https://aina.test') => {
    const socket = join(mkdtempSync(join(tmpdir(), 'ab-')), 'b.sock')
    return createLink(
      {
        socket: null,
        ownSocket: socket,
        users: join(dir, 'users'),
        told: () => ({ set: {}, origins }),
        env: { ...process.env, AINA_BROWSER_ALLOW_PRIVATE: sites.allow.join(','), ...env },
      },
      (e, body) => events.push({ name: e.event, value: e.value, body }),
    )
  }
  let program = start()
  const ask: Link['ask'] = (name, input, body) => program.ask(name, input, body)
  const link = { ask }
  /** The program ends, and another takes its place with the same folder. */
  const restart = async () => {
    await program.stop()
    program = start()
  }
  const open = async (path: string, tab: string | null = null, by = lane): Promise<TabInfo> =>
    (
      await link.ask('navigate', {
        profile,
        lane: by,
        tab,
        url: path.startsWith('http') ? path : sites.url + path,
      })
    ).value
  const read = async (tab: string) => (await link.ask('read', { profile, lane, tab, from: 0, limit: 20_000 })).value
  const act = async (
    tab: string,
    action: Requests['act']['in']['action'],
    pass: Requests['act']['in']['pass'] = null,
    by = lane,
  ): Promise<ActResult> => (await link.ask('act', { profile, lane: by, tab, action, pass })).value
  const failure = async (p: Promise<unknown>) => {
    try {
      await p
      return 'none'
    } catch (e) {
      return (e as { code?: string }).code ?? String(e)
    }
  }
  const eventually = async (what: () => boolean, ms = 5_000) => {
    const until = Date.now() + ms
    while (!what() && Date.now() < until) await Bun.sleep(25)
    expect(what()).toBe(true)
  }
  const human = (tab: string, input: HumanInput) => link.ask('input', { profile, tab, input })
  const titleOf = (tab: string) => {
    const last = events.findLast((e) => e.name === 'tabs')?.value as Events['tabs'] | undefined
    return last?.tabs.find((t) => t.id === tab)?.title ?? ''
  }
  /** The processes of its browsers, or of one profile's. */
  const chromiums = (of = '') =>
    Bun.spawnSync(['ps', '-axo', 'pid=,command='])
      .stdout.toString()
      .split('\n')
      .filter((l) => l.includes(`--user-data-dir=${join(dir, 'users', of.replace('/', '/browser/'))}`))

  /** The helpers of a Chromium that closed notice a moment after it. One that stays is a failure. */
  const noneLeft = async (of = '') => {
    for (let i = 0; i < 40 && chromiums(of).length; i++) await Bun.sleep(50)
    expect(chromiums(of)).toEqual([])
  }

  const owner = async (path: string) => {
    const url = sites.url + path
    const { value } = await link.ask('visit', { profile, lane: 'owner', tab: null, url })
    for (let t = value; t.loading; t = (await tabsNow()).find((x) => x.id === value.id) ?? t) await Bun.sleep(25)
    await link.ask('watch', { profile, tab: value.id })
    return value.id
  }
  const tabsNow = async () => (await link.ask('tabs', { profile })).value.tabs
  const menuAt = async (tab: string, x: number, y: number, word = false) => {
    const { value } = await link.ask('menu', { profile, tab, at: { x, y }, modifiers: 0, word })
    const up = { kind: 'up', button: 'right', buttons: 0, clicks: 1, modifiers: 0, dx: 0, dy: 0 } as const
    await human(tab, { type: 'pointer', ...up, x, y })
    return value.spot
  }
  const click = async (tab: string, x: number, y: number, more: { modifiers?: number; button?: 'middle' } = {}) => {
    const at = { type: 'pointer', x, y, button: 'left', clicks: 1, modifiers: 0, dx: 0, dy: 0, ...more } as const
    await human(tab, { ...at, kind: 'down', buttons: more.button ? 4 : 1 })
    await human(tab, { ...at, kind: 'up', buttons: 0 })
  }

  const tidy = async () => {
    for (const by of [lane, 'owner']) await link.ask('close_lane', { profile, lane: by })
    sites.hits.length = 0
    events.length = 0
  }
  const end = async () => {
    await program.stop()
    await sites.stop()
    await noneLeft()
    rmSync(dir, { recursive: true, force: true })
  }
  const made = { dir, sites, events, profile, lane, start, link, restart, tidy, end }
  return {
    ...{ ...made, open, read, act, failure, eventually, human, titleOf, chromiums, noneLeft },
    ...{ owner, tabsNow, menuAt, click },
  }
}

/** The size a JPEG says it has, in its start-of-frame part. */
const dots = (jpeg: Buffer) => {
  for (let i = 2; i < jpeg.length; i += 2 + jpeg.readUInt16BE(i + 2)) {
    if ([0xc0, 0xc1, 0xc2].includes(jpeg[i + 1] ?? 0)) return [jpeg.readUInt16BE(i + 7), jpeg.readUInt16BE(i + 5)]
  }
  return []
}

const { test, beforeRelease } = sideBySide(setUp)

describe.skipIf(!exe)('browser program', () => {
  test('on a phone it presses what it sees, also where the page is shown smaller or larger', async ({
    open,
    read,
    act,
    eventually,
    titleOf,
  }) => {
    const t = await open('/wide')
    expect(t.size).toBe('desktop')
    await act(t.id, { type: 'resize', size: 'phone' })
    expect((await open('/wide', t.id)).size).toBe('phone')
    const press = async (like: RegExp, said: string) => {
      await act(t.id, { type: 'click', ref: refIn((await read(t.id)).text, like) })
      await eventually(() => titleOf(t.id) === said)
    }
    await press(/按這裡/, '按這裡 mouse')
    // In the picture 刪除 is where 按這裡 is on the page.
    expect((await act(t.id, { type: 'click_at', x: 213, y: 307 })).blocked?.label).toBe('刪除')
    await act(t.id, { type: 'scroll', ref: null, direction: 'down' })
    await press(/底下/, '底下 mouse')
    await open('/wide?zoom', t.id)
    const { text } = await read(t.id)
    expect((await act(t.id, { type: 'click', ref: refIn(text, /刪除/) })).blocked?.label).toBe('刪除')
    await press(/底下/, '底下 mouse')
  })

  test('what the styles of an element add to it is that element, for a press and for what needs a yes', async ({
    open,
    read,
    act,
    failure,
    eventually,
    titleOf,
  }) => {
    const t = await open('/pseudo')
    for (const size of ['desktop', 'phone'] as const) {
      await act(t.id, { type: 'resize', size })
      await open('/pseudo', t.id)
      const { text } = await read(t.id)
      for (const name of ['大一點', '整張卡片', '藏起來的']) {
        expect((await act(t.id, { type: 'click', ref: refIn(text, new RegExp(name)) })).blocked).toBeNull()
        await eventually(() => titleOf(t.id) === name)
      }
      expect((await act(t.id, { type: 'click', ref: refIn(text, /確認付款/) })).blocked?.label).toBe('確認付款')
      // What it is in lies over it: a press there does not reach it.
      expect(await failure(act(t.id, { type: 'click', ref: refIn(text, /還在載入/) }))).toBe('covered')
    }
    // Nothing but the card's own addition is there.
    await act(t.id, { type: 'click_at', x: 200, y: 130 })
    await eventually(() => titleOf(t.id) === '整張卡片')
  })

  test('a tab laid out like a phone is so the next time the program runs too, until it is not wanted', async ({
    restart,
    open,
    read,
    act,
    eventually,
    titleOf,
  }) => {
    const t = await open('/menu')
    await act(t.id, { type: 'resize', size: 'phone' })
    await restart()
    expect((await read(t.id)).tab.size).toBe('phone')
    await act(t.id, { type: 'resize', size: 'desktop' })
    await open('/wide', t.id)
    await act(t.id, { type: 'click', ref: refIn((await read(t.id)).text, /按這裡/) })
    await eventually(() => titleOf(t.id) === '按這裡 mouse')
  })

  test('a press goes to what was judged and nothing near it or under it', async ({
    sites,
    profile,
    link,
    open,
    act,
  }) => {
    const places = [
      // The button is from 100 to 200 and from 200 to 240.
      ...[98, 99.4, 199.6, 200, 201, 204].map((x) => ({ x, y: 220, over: '' })),
      ...[198, 199.4, 239.6, 240, 244].map((y) => ({ x: 150, y, over: '' })),
      { x: 150, y: 220, over: '&over' },
    ]
    const agent = async (size: 'desktop' | 'phone', left: typeof places, n: number) => {
      const by = `a_${size}${n}`
      const { id } = await open('/near', null, by)
      await act(id, { type: 'resize', size }, null, by)
      for (let next = left.shift(); next; next = left.shift()) {
        const { x, y, over } = next
        // What it sends says which press sent it.
        await open(`/near?${size},${x},${y}${over}`, id, by)
        await act(id, { type: 'click_at', x, y }, null, by)
      }
      await open('/near', id, by)
      expect((await act(id, { type: 'click_at', x: 150, y: 220 }, null, by)).blocked?.label).toBe('確認付款')
      await link.ask('close_lane', { profile, lane: by })
    }
    await Promise.all(
      (['desktop', 'phone'] as const).flatMap((size) => {
        const left = [...places]
        return [1, 2, 3, 4].map((n) => agent(size, left, n))
      }),
    )
    await Bun.sleep(150)
    expect(sites.hits.filter((h) => h.startsWith('POST'))).toEqual([])
  })

  test('reads a page as numbered lines and acts on them', async ({ open, read, act, failure }) => {
    const t = await open('/')
    expect(t.title).toBe('小島咖啡')
    const page = await read(t.id)
    expect(page.text).toContain('- heading "小島咖啡訂位"')
    expect(page.text).toContain('週一公休。')
    await act(t.id, { type: 'type', ref: refIn(page.text, /姓名/), text: '王小明', append: false, keys: false })
    await act(t.id, { type: 'select', ref: refIn(page.text, /人數/), options: ['4 位'] })
    await act(t.id, { type: 'click', ref: refIn(page.text, /查空位/) })
    expect((await read(t.id)).text).toContain('查到 王小明 4 位')
    // Out of view until it is pressed.
    const low = await act(t.id, { type: 'click', ref: refIn(page.text, /最底下/) })
    expect(low.blocked).toBeNull()
    expect((await read(t.id)).tab.title).toBe('按到底下的')
    expect(await failure(act(t.id, { type: 'select', ref: refIn(page.text, /人數/), options: ['9 位'] }))).toBe(
      'no_option',
    )
  })

  test('numbers from before a page change are refused, and back works', async ({ open, read, act, failure }) => {
    const t = await open('/')
    const old = refIn((await read(t.id)).text, /查空位/)
    await act(t.id, { type: 'click', ref: refIn((await read(t.id)).text, /看菜單/) })
    expect((await read(t.id)).text).toContain('手沖 160 元')
    expect(await failure(act(t.id, { type: 'click', ref: old }))).toBe('stale_ref')
    await act(t.id, { type: 'back' })
    expect((await read(t.id)).text).toContain('小島咖啡訂位')
  })

  test('works inside a frame from another site', async ({ open, read, act }) => {
    const t = await open('/frames')
    const page = await read(t.id)
    expect(page.text).toContain('frame "付款框"')
    await act(t.id, { type: 'type', ref: refIn(page.text, /優惠碼/), text: 'OK10', append: false, keys: false })
    await act(t.id, { type: 'click', ref: refIn(page.text, /套用/) })
    expect((await read(t.id)).text).toContain('套用了 OK10')
  })

  test('holds back buttons that send something, however they are reached', async ({
    sites,
    profile,
    lane,
    link,
    open,
    read,
    act,
    failure,
  }) => {
    const t = await open('/shop')
    const { text } = await read(t.id)
    const pay = refIn(text, /確認付款/)
    const orders = () => sites.hits.filter((h) => h.startsWith('POST /order')).length
    const held = await act(t.id, { type: 'click', ref: pay })
    expect(held.blocked).toMatchObject({ label: '確認付款', guard: 'pay' })
    // Enter in the form's field is the same press.
    await act(t.id, { type: 'type', ref: refIn(text, /備註/), text: '門口放', append: false, keys: false })
    const enter = (await act(t.id, { type: 'press', key: 'Enter' })).blocked
    expect(enter?.guard).toBe('pay')
    // What the person is shown for that field is what Enter would do, so it can be approved too.
    const field = enter?.ref ?? ''
    expect((await link.ask('inspect', { profile, lane, tab: t.id, ref: field })).value).toMatchObject({
      label: '確認付款',
      guard: 'pay',
      fingerprint: enter?.fingerprint,
    })
    // A paying button laid over a harmless link.
    expect(await failure(act(t.id, { type: 'click', ref: refIn(text, /看說明/) }))).toBe('covered')
    const at = await act(t.id, { type: 'click', ref: refIn(text, /立即購買/) })
    expect(at.blocked?.guard).toBe('pay')
    expect(orders()).toBe(0)

    const seen = (await link.ask('inspect', { profile, lane, tab: t.id, ref: pay })).value
    await act(t.id, { type: 'type', ref: refIn(text, /備註/), text: '改了', append: false, keys: false })
    expect(await failure(act(t.id, { type: 'click', ref: pay }, { ref: pay, fingerprint: seen.fingerprint }))).toBe(
      'approval_changed',
    )
    expect(orders()).toBe(0)
    const again = (await link.ask('inspect', { profile, lane, tab: t.id, ref: pay })).value
    const done = await act(t.id, { type: 'click', ref: pay }, { ref: pay, fingerprint: again.fingerprint })
    expect(done.blocked).toBeNull()
    expect(sites.hits.at(-1)).toContain(`POST /order note=${encodeURIComponent('改了')}`)
  })

  test('a search goes through without asking', async ({ open, read, act }) => {
    const t = await open('/shop')
    const { text } = await read(t.id)
    await act(t.id, { type: 'type', ref: refIn(text, /找商品/), text: '燈', append: false, keys: false })
    expect((await act(t.id, { type: 'press', key: 'Enter' })).blocked).toBeNull()
    expect((await read(t.id)).text).toContain('找到 燈')
  })

  test('answers no to a question the page asks an agent', async ({ open, read, act }) => {
    const t = await open('/dialogs')
    const r = await act(t.id, { type: 'click', ref: refIn((await read(t.id)).text, /清一下/) })
    expect(r).toMatchObject({ dialog: { message: '真的要刪掉嗎', accepted: false } })
    expect((await read(t.id)).text).toContain('false')
  })

  test('a new tab the page opens belongs to the same agent and nobody else', async ({
    profile,
    lane,
    link,
    open,
    read,
    act,
    failure,
  }) => {
    const t = await open('/popup')
    const r = await act(t.id, { type: 'click', ref: refIn((await read(t.id)).text, /新分頁/) })
    const child = r.blocked === null ? r.newTabs[0] : undefined
    expect(child?.lane).toBe(lane)
    expect((await read(child?.id ?? '')).text).toContain('菜單')
    expect(await failure(link.ask('read', { profile, lane: 'a_two', tab: child?.id ?? '', from: 0, limit: 100 }))).toBe(
      'no_tab',
    )
    await link.ask('close_tab', { profile, lane, tab: child?.id ?? '' })
  })

  test('never gives an agent what the person typed', async ({
    profile,
    lane,
    link,
    open,
    read,
    act,
    failure,
    human,
  }) => {
    const t = await open('/login')
    const password = 'sup3r-Secret-詞'
    const field = refIn((await read(t.id)).text, /密碼/)
    expect(await failure(act(t.id, { type: 'type', ref: field, text: 'x', append: false, keys: false }))).toBe(
      'secret_field',
    )

    await link.ask('interrupt', { profile, lane, human: true })
    await link.ask('watch', { profile, tab: t.id })
    // Tab into the account, then the password, as a person would.
    const tabKey = { type: 'key', key: 'Tab', code: 'Tab', keyCode: 9, text: '', modifiers: 0 } as const
    for (const typed of ['mei@example.test', password]) {
      await human(t.id, { ...tabKey, kind: 'down' })
      await human(t.id, { ...tabKey, kind: 'up' })
      await human(t.id, { type: 'text', text: typed })
    }
    await link.ask('unwatch', { profile, tab: t.id })
    await link.ask('seal', { profile, lane })
    const after = (await read(t.id)).text
    expect(after).not.toContain(password)
    expect(after).not.toContain('mei@example.test')
    expect(after).not.toMatch(/[•●]/)
    expect(after).toContain('不提供')
  })

  test('an agent pastes nothing: the clipboard may hold what the person copied', async ({
    open,
    read,
    act,
    failure,
  }) => {
    const t = await open('/')
    await act(t.id, {
      type: 'type',
      ref: refIn((await read(t.id)).text, /姓名/),
      text: '王',
      append: false,
      keys: false,
    })
    for (const key of ['Control+v', 'Meta+V', 'Control+Shift+v']) {
      expect([key, await failure(act(t.id, { type: 'press', key }))]).toEqual([key, 'no_paste'])
    }
    await act(t.id, { type: 'press', key: 'Shift+v' })
  })

  test('looks like any Chrome to a page, and says a program drives it only while one does', async ({
    profile,
    lane,
    link,
    open,
    read,
    human,
  }) => {
    type Seen = Record<string, string> & {
      hints: { architecture: string; uaFullVersion: string; fullVersionList: { brand: string; version: string }[] }
      driven: boolean
      language: [string, string, string]
      window: [number, number, number, number, number, number]
    }
    const see = async (tab: string): Promise<Seen> => {
      for (let i = 0; i < 100; i++) {
        const found = (await read(tab)).text.match(/\{.*\}/)?.[0]
        if (found) return JSON.parse(found)
        await Bun.sleep(50)
      }
      throw new Error(`the page never finished: ${(await read(tab)).text}`)
    }
    const t = await open('/whoami')
    const seen = await see(t.id)
    expect(JSON.stringify(seen)).not.toMatch(/headless/i)
    for (const said of [seen.header, seen.page, seen.version, seen.worker, seen.shared, seen.service]) {
      expect(said).toMatch(/ Chrome\/\d+\.0\.0\.0 Safari\/537\.36/)
    }
    expect(seen.hints.architecture).toMatch(/^(arm|x86)$/)
    const versions = seen.hints.fullVersionList
    expect(versions.find((b) => b.brand === 'Chromium')?.version).toBe(seen.hints.uaFullVersion)
    expect(seen.driven).toBe(true)
    expect(seen.language.slice(0, 2)).toEqual(['zh-TW,zh,en-US,en', 'zh-TW'])
    expect(seen.language[2]).toStartWith('zh-TW,zh;')
    const [innerW, innerH, outerW, outerH, screenW, screenH] = seen.window
    expect([innerW, innerH]).toEqual([1280, 800])
    expect(outerW).toBeGreaterThanOrEqual(innerW)
    expect(outerH).toBeGreaterThan(innerH)
    expect(screenW).toBeGreaterThanOrEqual(outerW)
    expect(screenH).toBeGreaterThanOrEqual(outerH)

    // The person takes over and loads it again: now it is a person's browser.
    await link.ask('interrupt', { profile, lane, human: true })
    const size = { width: 1500, height: 900, touch: false, sharp: true }
    await link.ask('resize', { profile, tab: t.id, size })
    await human(t.id, { type: 'go', to: 'reload' })
    await Bun.sleep(1500)
    await link.ask('seal', { profile, lane })
    const theirs = await see(t.id)
    expect(theirs.driven).toBe(false)
    expect(theirs.window.slice(0, 3)).toEqual([1500, 900, 1500])
  })

  test('says what is under the pointer, and leaves pages their own menus', async ({
    sites,
    profile,
    link,
    failure,
    human,
    owner,
    menuAt,
    click,
  }) => {
    const tab = await owner('/things')
    const nothing = { link: null, image: null, selection: '', editable: false, back: false, forward: false }
    expect(await menuAt(tab, 300, 20)).toEqual(nothing)
    expect(await menuAt(tab, 20, 60)).toMatchObject({ link: `${sites.url}/menu#a` })
    expect(await menuAt(tab, 20, 100)).toMatchObject({ link: 'mailto:mei@example.test' })
    expect(await menuAt(tab, 20, 140)).toMatchObject({ image: `${sites.url}/dot.svg`, link: null })
    expect(await menuAt(tab, 60, 180)).toMatchObject({ editable: true })
    // The page answered by itself, and hears the button come up like in any browser.
    expect(await menuAt(tab, 20, 260)).toBeNull()
    const whole = { profile, lane: 'owner', tab, from: 0, limit: 5000 }
    // What an agent reads with does not work on the person's own tab, whoever asks.
    expect(await failure(link.ask('read', whole))).toBe('interrupted')
    const heard = await link.ask('find', { profile, tab, text: '自己的選單 放開', step: 'first' })
    expect(heard.value.count).toBe(1)
    // A frame of another site.
    expect((await menuAt(tab, 20, 340))?.link).toBeNull()

    // Text, by a long press on a word and by selecting everything.
    expect((await menuAt(tab, 10, 20, true))?.selection).toBe('京都')
    expect((await link.ask('selection', { profile, tab })).value.text).toBe('京都')
    // A field says what is selected in it, a password field never does.
    const all = { type: 'key', key: 'a', code: 'KeyA', keyCode: 65, text: '', modifiers: 2 } as const
    const selectAllAt = async (y: number) => {
      await click(tab, 60, y)
      await human(tab, { ...all, kind: 'down' })
      await human(tab, { ...all, kind: 'up' })
      return (await link.ask('selection', { profile, tab })).value.text
    }
    expect(await selectAllAt(180)).toBe('王小明')
    expect(await selectAllAt(220)).toBe('')
    expect(JSON.stringify(await menuAt(tab, 60, 220))).not.toContain('hunter2')
    await link.ask('close_tab', { profile, lane: null, tab })
  })

  test('sends pictures as sharp as the page is large', async ({ events, profile, link, eventually, owner }) => {
    const tab = await owner('/menu')
    for (const [width, height, sharp] of [
      [900, 620, false],
      [1500, 940, false],
      [1100, 700, true],
    ] as const) {
      await link.ask('resize', { profile, tab, size: { width, height, sharp, touch: false } })
      const times = sharp ? 2 : 1
      await eventually(() => {
        const last = events.findLast((e) => e.name === 'frame')
        return !!last && String(dots(last.body)) === String([width * times, height * times])
      })
    }
    await link.ask('close_tab', { profile, lane: null, tab })
  })

  test('a sharp page that is scrolled has quick pictures, and is sharp again once it stands', async ({
    events,
    profile,
    link,
    eventually,
    owner,
  }) => {
    const tab = await owner('/menu')
    await link.ask('resize', { profile, tab, size: { width: 1100, height: 700, sharp: true, touch: false } })
    await link.ask('watch', { profile, tab })
    const shown = () => {
      const last = events.findLast((e) => e.name === 'frame')
      return last && `${dots(last.body)} ${(last.value as Events['frame']).dots}`
    }
    await eventually(() => shown() === '2200,1400 2')
    const wheel = { type: 'pointer', kind: 'wheel', x: 300, y: 300, button: 'none', buttons: 0, clicks: 0 } as const
    await link.ask('input', { profile, tab, input: { ...wheel, modifiers: 0, dx: 0, dy: 10 } })
    await eventually(() => shown() === '1100,700 1')
    await eventually(() => shown() === '2200,1400 2')
    await link.ask('close_tab', { profile, lane: null, tab })
  })

  const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0)
  /** A long page that notes where it was in each frame, and what it was told of the wheel. */
  const longPage = async (
    { profile, link, owner, sites, eventually, human }: ReturnType<typeof setUp>,
    script = '',
  ) => {
    const tab = await owner('/menu')
    const run = (code: string) => link.ask('devtools', { profile, tab, want: { kind: 'run', code } })
    await run(`document.body.style.height = '9000px'; window.at = [0]; window.told = []
      addEventListener('wheel', (e) => told.push(Math.round(e.deltaY)), { passive: true })
      const look = () => { if (scrollY !== at.at(-1)) at.push(scrollY); requestAnimationFrame(look) }; look(); ${script}`)
    const wheel = (dy: number, notch: boolean) =>
      human(tab, {
        ...{ type: 'pointer', kind: 'wheel', x: 300, y: 300, button: 'none', buttons: 0, clicks: 0, modifiers: 0 },
        ...{ dx: 0, dy, notch },
      })
    let asked = 0
    const seen = async (): Promise<{ at: number[]; told: number[] }> => {
      const mark = `POST /noted?${++asked} `
      await run(`fetch('/noted?${asked}', { method: 'POST', body: JSON.stringify({ at, told }) })`)
      await eventually(() => sites.hits.some((h) => h.startsWith(mark)))
      return JSON.parse(sites.hits.find((h) => h.startsWith(mark))?.slice(mark.length) ?? '')
    }
    const forget = async () => {
      await run('at = [scrollY]; told = []')
      // Nobody is told when the code has run.
      await seen()
    }
    return { tab, wheel, seen, forget, close: () => link.ask('close_tab', { profile, lane: null, tab }) }
  }

  test('a notch of the wheel glides to exactly where it should; the steps of a pad go straight through', async (w) => {
    const p = await longPage(w)
    let places = 0
    // A machine with much else to do may leave frames out.
    for (let i = 0; i < 5 && places < 5; i++) {
      await p.forget()
      await p.wheel(120, true)
      await Bun.sleep(400)
      const { at } = await p.seen()
      expect((at.at(-1) ?? 0) - (at[0] ?? 0)).toBe(120)
      places = at.length
    }
    expect(places).toBeGreaterThanOrEqual(5)

    await p.forget()
    await Promise.all([p.wheel(120, true), p.wheel(120, true)])
    await Bun.sleep(400)
    const twice = (await p.seen()).at
    expect((twice.at(-1) ?? 0) - (twice[0] ?? 0)).toBe(240)

    // What was left of the first when it turned is not made up for.
    await p.forget()
    await Promise.all([p.wheel(120, true), p.wheel(-120, true)])
    await Bun.sleep(400)
    const back = (await p.seen()).at
    expect((back.at(-1) ?? 0) - (back[0] ?? 0)).toBeLessThan(-60)

    await p.forget()
    for (const dy of [130, 60, 130]) await p.wheel(dy, false)
    await Bun.sleep(300)
    expect((await p.seen()).told).toHaveLength(3)
    await p.close()
  })

  test('nothing is left of a notch once the mouse is pressed, a key is or the page is another', async (w) => {
    const { human, link, profile, sites, titleOf, eventually } = w
    const p = await longPage(w)
    const key = { type: 'key', key: 'a', code: 'KeyA', keyCode: 65, text: 'a', modifiers: 0 } as const
    const mouse = { x: 300, y: 300, button: 'left', clicks: 1, modifiers: 0, dx: 0, dy: 0 } as const
    for (const stop of [
      () => human(p.tab, { type: 'pointer', kind: 'down', buttons: 1, ...mouse }),
      () => human(p.tab, { ...key, kind: 'down' }),
    ]) {
      await p.forget()
      await Promise.all([p.wheel(900, true), stop()])
      await Bun.sleep(400)
      const { at } = await p.seen()
      const went = (at.at(-1) ?? 0) - (at[0] ?? 0)
      expect(went).toBeGreaterThan(0)
      expect(went).toBeLessThan(450)
      await human(p.tab, { type: 'pointer', kind: 'up', buttons: 0, ...mouse })
    }
    // The first step is the old page's: what Chromium has is not called back.
    await p.wheel(900, true)
    await Bun.sleep(50)
    await link.ask('visit', { profile, lane: 'owner', tab: p.tab, url: `${sites.url}/` })
    await eventually(() => titleOf(p.tab) === '小島咖啡')
    await Bun.sleep(300)
    await link.ask('devtools', { profile, tab: p.tab, want: { kind: 'run', code: `document.title = 'at ' + scrollY` } })
    await eventually(() => titleOf(p.tab) === 'at 0')
    await p.close()
  })

  test('a page that answers the wheel itself is told of a notch once, after the first', async (w) => {
    for (const page of [
      `addEventListener('wheel', (e) => e.preventDefault(), { passive: false })`,
      // It only listens, and nothing of it scrolls.
      `document.body.style.overflow = 'hidden'`,
    ]) {
      const p = await longPage(w, page)
      const told = async () => {
        await p.forget()
        await p.wheel(120, true)
        await Bun.sleep(400)
        return (await p.seen()).told
      }
      const whole = sum(await told())
      for (let i = 0; i < 3; i++) expect(await told()).toEqual([whole])
      await p.close()
    }
  })

  test('light pictures are fewer, but each change of a page that then stands still is shown', async ({
    events,
    profile,
    link,
    eventually,
    owner,
  }) => {
    const tab = await owner('/menu')
    await link.ask('watch', { profile, tab, light: true })
    const run = (code: string) => link.ask('devtools', { profile, tab, want: { kind: 'run', code } })
    const last = () => events.findLast((e) => e.name === 'frame')?.body ?? Buffer.alloc(0)
    await eventually(() => last().length > 0)
    for (const color of ['red', 'green', 'blue', 'black']) {
      await Bun.sleep(150)
      const before = last()
      await run(`document.documentElement.style.background = '${color}'`)
      await eventually(() => !last().equals(before))
    }
    await run(
      `setInterval(() => { document.documentElement.style.background = 'hsl(' + performance.now() + ' 50% 50%)' }, 8)`,
    )
    const pictures = () => events.filter((e) => e.name === 'frame').length
    await Bun.sleep(200)
    const [before, from] = [pictures(), performance.now()]
    await Bun.sleep(1000)
    expect((pictures() - before) / ((performance.now() - from) / 1000)).toBeLessThanOrEqual(32)
    await link.ask('close_tab', { profile, lane: null, tab })
  })

  /** A page of a sharp screen, what its pictures had while something went on, each once, and a way to move it. */
  const onSharpScreen = async ({
    events,
    profile,
    link,
    owner,
  }: Pick<ReturnType<typeof setUp>, 'events' | 'profile' | 'link' | 'owner'>) => {
    const tab = await owner('/menu')
    await link.ask('resize', { profile, tab, size: { width: 1100, height: 700, sharp: true, touch: false } })
    const pictures = () => events.filter((e) => e.name === 'frame').map((e) => String(dots(e.body)))
    const repaint = (every: number) =>
      link.ask('devtools', {
        profile,
        tab,
        want: {
          kind: 'run',
          code: `clearInterval(window.moves); window.moves = setInterval(() => { document.documentElement.style.background = 'hsl(' + performance.now() + ' 50% 50%)' }, ${every})`,
        },
      })
    const stand = () =>
      link.ask('devtools', { profile, tab, want: { kind: 'run', code: 'clearInterval(window.moves)' } })
    /** From the picture it has now. */
    const steps = async (during: () => Promise<unknown>) => {
      const from = pictures().length - 1
      await during()
      return pictures()
        .slice(from)
        .filter((p, i, all) => p !== all[i - 1])
    }
    return { tab, shown: () => pictures().at(-1), repaint, stand, steps }
  }
  const [quick, full] = ['1100,700', '2200,1400']

  test('light pictures of a sharp screen are quick while the page moves, and sharp once it stands', async (w) => {
    const { profile, link, eventually, human } = w
    const { tab, shown, repaint, stand, steps } = await onSharpScreen(w)
    await link.ask('unwatch', { profile, tab })
    await link.ask('watch', { profile, tab, light: true })
    await eventually(() => shown() === quick)
    await eventually(() => shown() === full)
    // Nobody touches it: a script moves it, as an agent or a key could.
    expect(
      await steps(async () => {
        await repaint(8)
        await Bun.sleep(900)
      }),
    ).toEqual([full, quick])
    expect(
      await steps(async () => {
        await stand()
        await Bun.sleep(1200)
      }),
    ).toEqual([quick, full])
    const wheel = { type: 'pointer', kind: 'wheel', x: 300, y: 300, button: 'none', buttons: 0, clicks: 0 } as const
    expect(
      await steps(async () => {
        await human(tab, { ...wheel, modifiers: 0, dx: 0, dy: 10 })
        await eventually(() => shown() === quick)
        await eventually(() => shown() === full)
      }),
    ).toEqual([full, quick, full])
    await link.ask('close_tab', { profile, lane: null, tab })
  })

  test('something that blinks neither blurs a light page that stands nor keeps it blurred', async (w) => {
    const { events, profile, link, eventually } = w
    const { tab, shown, repaint, steps } = await onSharpScreen(w)
    await repaint(530)
    await link.ask('unwatch', { profile, tab })
    await link.ask('watch', { profile, tab, light: true })
    await eventually(() => shown() === quick)
    await eventually(() => shown() === full)
    const before = events.length
    expect(await steps(() => Bun.sleep(1800))).toEqual([full])
    expect(events.slice(before).filter((e) => e.name === 'frame').length).toBeGreaterThanOrEqual(3)
    await link.ask('close_tab', { profile, lane: null, tab })
  })

  test('pictures asked to be light stay so for somebody who comes as the last one leaves', async (w) => {
    const { profile, link, eventually } = w
    const { tab, shown, repaint, steps } = await onSharpScreen(w)
    await repaint(8)
    await link.ask('watch', { profile, tab, light: true })
    await eventually(() => shown() === quick)
    await Promise.all([link.ask('unwatch', { profile, tab }), link.ask('watch', { profile, tab, light: true })])
    // Long enough for a stop that comes too late to be seen.
    expect(await steps(() => Bun.sleep(700))).toEqual([quick])
    await link.ask('unwatch', { profile, tab })
    await link.ask('watch', { profile, tab })
    await eventually(() => shown() === full)
    expect(await steps(() => Bun.sleep(300))).toEqual([full])
    await link.ask('close_tab', { profile, lane: null, tab })
  })

  test('nobody asks about an agent’s page unless a person has it', async ({ profile, link, open }) => {
    const t = await open('/things')
    expect(
      (await link.ask('menu', { profile, tab: t.id, at: { x: 20, y: 60 }, modifiers: 0, word: true })).value.spot,
    ).toBeNull()
    expect((await link.ask('selection', { profile, tab: t.id })).value.text).toBe('')
  })

  test('Ctrl, Cmd and the middle button open a link in a new tab; back and forward walk the history', async ({
    profile,
    link,
    eventually,
    human,
    titleOf,
    owner,
    tabsNow,
    menuAt,
    click,
  }) => {
    const tab = await owner('/things')
    for (const more of [{ modifiers: 2 }, { modifiers: 4 }, { button: 'middle' }] as const) {
      const before = (await tabsNow()).length
      await click(tab, 20, 60, more)
      let opened: TabInfo | undefined
      for (let i = 0; i < 60 && opened?.title !== '菜單'; i++) {
        await Bun.sleep(50)
        const now = await tabsNow()
        opened = now.length > before ? now.at(-1) : undefined
      }
      expect(opened).toMatchObject({ title: '菜單', lane: 'owner', opener: tab })
      if (opened) await link.ask('close_tab', { profile, lane: null, tab: opened.id })
    }
    await click(tab, 20, 60)
    await eventually(() => titleOf(tab) === '菜單')
    expect(await menuAt(tab, 300, 300)).toMatchObject({ back: true, forward: false })
    await human(tab, { type: 'go', to: 'back' })
    await eventually(() => titleOf(tab).startsWith('各種東西'))
    expect(await menuAt(tab, 300, 20)).toMatchObject({ back: false, forward: true })
    await human(tab, { type: 'go', to: 'forward' })
    await eventually(() => titleOf(tab) === '菜單')
    await link.ask('close_tab', { profile, lane: null, tab })
  })

  test('takes a download and hands a file over', async ({
    events,
    profile,
    lane,
    link,
    open,
    read,
    act,
    failure,
    eventually,
  }) => {
    const t = await open('/files')
    const { text } = await read(t.id)
    await act(t.id, { type: 'click', ref: refIn(text, /下載報表/) })
    const done = () =>
      events.findLast((e) => e.name === 'download' && (e.value as Events['download']).state === 'finished')
    await eventually(() => done() !== undefined)
    const d = done()?.value as Events['download']
    expect(d).toMatchObject({ name: 'report.csv', lane })
    const got = await link.ask('take_file', { profile, id: d.id, offset: 0 })
    expect(got.body.toString()).toContain('10,1200')
    expect((await link.ask('take_file', { profile, id: d.id, offset: got.body.length })).body.length).toBe(0)
    await link.ask('drop_file', { profile, id: d.id })

    const put = await link.ask('put_file', { profile, id: null, name: '附件.txt' }, Buffer.from('hello'))
    await link.ask('put_file', { profile, id: put.value.id, name: '' }, Buffer.from(' there'))
    await act(t.id, { type: 'upload', ref: refIn(text, /附件/), files: [put.value.id] })
    expect((await read(t.id)).text).toContain('收到 附件.txt 11')
    expect(await failure(act(t.id, { type: 'upload', ref: refIn(text, /附件/), files: ['../../x'] }))).toBe('internal')
  })

  test('reaches nothing inside the network', async ({ sites, open, read, failure }) => {
    const before = sites.secret.hits.length
    const t = await open('/probe')
    let text = ''
    const until = Date.now() + 15_000
    while (!text.includes('done') && Date.now() < until) {
      await Bun.sleep(200)
      text = (await read(t.id)).text
    }
    expect(text).toContain('own-ws-ok')
    expect(text).not.toContain('REACHED')
    const s = sites.secret.port
    const addresses = [
      `http://127.0.0.1:${s}/`,
      `http://[::1]:${s}/`,
      `http://[::ffff:7f00:1]:${s}/`,
      `http://aina.test/`,
      'http://aina.internal/',
      'https://aina.internal/app.git/info/refs',
      `${sites.url}/bounce?to=${encodeURIComponent(`http://127.0.0.1:${s}/redirected`)}`,
    ]
    const codes = await Promise.all(addresses.map((url, i) => failure(open(url, null, `a_reach${i}`))))
    expect(addresses.map((url, i) => [url, codes[i]])).toEqual(addresses.map((url) => [url, 'refused_address']))
    expect(await failure(open('http://10.255.255.254/'))).toBe('closed_address')
    expect(sites.secret.hits.length).toBe(before)
  })

  /** Asks for a page this long after a browser was told to close, and again for each of `waits`. */
  const askedWhileClosing = async ({ start, sites, lane }: ReturnType<typeof setUp>, waits: number[]) => {
    // As many browsers are started and closed, four people's at a time.
    const many = start({ AINA_BROWSER_MAX: '8' })
    const person = async (who: number) => {
      const profile = `u_closing${who}/p_one`
      const open = () => many.ask('navigate', { profile, lane, tab: null, url: `${sites.url}/` })
      for (let ms = waits.shift(); ms !== undefined; ms = waits.shift()) {
        await open()
        const closing = many.ask('sleep', { profile })
        await Bun.sleep(ms)
        const next = await open().then((t) => t.value.title, String)
        expect([ms, next]).toEqual([ms, '小島咖啡'])
        await closing
        await many.ask('close_lane', { profile, lane })
      }
    }
    try {
      await Promise.all([0, 1, 2, 3].map(person))
    } finally {
      await many.stop()
    }
  }
  test('what is asked for while the browser closes gets a new one', (made) => askedWhileClosing(made, [40]))
  beforeRelease(
    'however far the closing has come',
    (made) =>
      askedWhileClosing(
        made,
        Array.from({ length: 13 }, (_, i) => i * 10),
      ),
    180_000,
  )

  const lowered = { 'browser.memory_mb': '512', 'browser.max': '1' }
  test('told of lower limits, an open browser stays open; the next one has to fit', async (made) => {
    const { sites, profile, lane, link, open, read, failure } = made
    const tell = (set: Record<string, string>) => link.ask('configure', { set, origins: 'https://aina.test' })
    const t = await open('/')
    await tell(lowered)
    expect((await link.ask('tabs', { profile })).value.running).toBe(true)
    expect((await read(t.id)).text).toContain('小島咖啡')
    const second = { profile: 'u_two/p_one', lane, tab: null, url: sites.url, person: false }
    expect(await failure(link.ask('navigate', second))).toBe('busy')
    await tell({})
    expect(await failure(link.ask('navigate', second))).toBe('none')
    await link.ask('close_lane', { profile: second.profile, lane })
    await link.ask('sleep', { profile: second.profile })
  })
  beforeRelease('and is still open once what it takes has been looked at', async ({ profile, link, open }) => {
    await open('/')
    await link.ask('configure', { set: lowered, origins: 'https://aina.test' })
    // The program looks every five seconds.
    await Bun.sleep(5_500)
    expect((await link.ask('tabs', { profile })).value.running).toBe(true)
    await link.ask('configure', { set: {}, origins: 'https://aina.test' })
  })

  test('opens only the web: no files, no browser pages', async ({ profile, lane, link, failure }) => {
    for (const url of [
      'file:///etc/passwd',
      'chrome://version',
      'devtools://devtools/x',
      'view-source:http://a.b',
      'javascript:1',
      'about:blank',
    ]) {
      expect([url, await failure(link.ask('navigate', { profile, lane, tab: null, url }))]).toEqual([url, 'bad_url'])
    }
  })

  test('sends no UDP around the proxy for WebRTC', async ({ open, read }) => {
    let packets = 0
    const udp = await Bun.udpSocket({ hostname: '127.0.0.1', socket: { data: () => void packets++ } })
    const t = await open(`/webrtc?udp=${udp.port}`)
    let text = ''
    const until = Date.now() + 8_000
    while (!text.includes('done') && Date.now() < until) {
      await Bun.sleep(300)
      text = (await read(t.id)).text
    }
    udp.close()
    expect(text).toContain('done')
    expect(packets).toBe(0)
    expect(text).not.toMatch(/typ host|typ srflx/)
  })

  test('listens on no debugging port', async ({ open, chromiums }) => {
    await open('/menu')
    const line = chromiums().find((l) => !l.includes('--type='))
    expect(line).toContain('--remote-debugging-pipe')
    const all = chromiums().join('\n')
    expect(all).not.toMatch(/--remote-debugging-port|--no-sandbox|--disable-gpu-sandbox|--disable-setuid-sandbox/)
  })

  test('streams pictures while watched, and shows where an agent pressed', async ({
    events,
    profile,
    link,
    open,
    read,
    act,
    eventually,
  }) => {
    const t = await open('/slow-click')
    const { text } = await read(t.id)
    await link.ask('watch', { profile, tab: t.id })
    const frames = () => events.filter((e) => e.name === 'frame' && (e.value as Events['frame']).tab === t.id)
    await eventually(() => frames().length > 0)
    const [first] = frames()
    expect(first?.body.subarray(0, 2).toString('hex')).toBe('ffd8')
    const had = frames().length
    await act(t.id, { type: 'click', ref: refIn(text, /加一/) })
    await eventually(() => frames().length > had)
    expect(events.some((e) => e.name === 'point' && (e.value as Events['point']).tab === t.id)).toBe(true)
    await link.ask('unwatch', { profile, tab: t.id })
  })

  const stopsAndIsShown = async (made: ReturnType<typeof setUp>, times: number) => {
    const { events, profile, lane, eventually, link, open } = made
    for (let i = 0; i < times; i++) {
      const t = await open('/stops')
      await link.ask('watch', { profile, tab: t.id })
      const last = () => events.findLast((e) => e.name === 'frame' && (e.value as Events['frame']).tab === t.id)
      // Text all over takes many times more than an empty page.
      const isEmpty = () => (last()?.body.length ?? Number.POSITIVE_INFINITY) < 15_000
      await eventually(isEmpty)
      await Bun.sleep(200)
      expect(isEmpty()).toBe(true)
      await link.ask('close_tab', { profile, lane, tab: t.id })
    }
  }
  test('the last picture shows the page as it stands, also when it was busy until then', (made) =>
    stopsAndIsShown(made, 1))
  // Not every time does Chromium have three pictures on their way just as the page stops.
  beforeRelease('and so it is time after time', (made) => stopsAndIsShown(made, 5))

  test('an interrupt ends what runs and what waits', async ({ profile, lane, link, open, read, act, failure }) => {
    const t = await open('/slow-click')
    const ref = refIn((await read(t.id)).text, /加一/)
    const calls = [1, 2, 3].map(() => failure(act(t.id, { type: 'click', ref })))
    await Bun.sleep(50)
    const at = performance.now()
    await link.ask('interrupt', { profile, lane, human: true })
    expect(performance.now() - at).toBeLessThan(1000)
    const codes = await Promise.all(calls)
    expect(codes.slice(1)).toEqual(['interrupted', 'interrupted'])
    await link.ask('seal', { profile, lane })
    const count = (await read(t.id)).text.match(/^\s*(\d)$/m)?.[1]
    expect(Number(count)).toBeLessThanOrEqual(1)
  })

  test('an interrupt also ends a request still waiting for the browser to start', async ({
    sites,
    profile,
    lane,
    link,
    open,
    failure,
  }) => {
    const t = await open('/slow-click')
    await link.ask('sleep', { profile })
    const before = sites.hits.length
    const call = failure(open('/shop', t.id))
    await link.ask('interrupt', { profile, lane, human: true })
    expect(await call).toBe('interrupted')
    await link.ask('seal', { profile, lane })
    expect(sites.hits.slice(before)).not.toContain('GET /shop')
  })

  test('comes back after a crash with its tabs and logins', async ({
    sites,
    events,
    profile,
    link,
    open,
    read,
    eventually,
    chromiums,
    noneLeft,
  }) => {
    const t = await open('/session')
    expect((await read(t.id)).text).toContain('已登入')
    await Bun.sleep(300)
    await link.ask('sleep', { profile })
    await noneLeft(profile)
    expect((await read(t.id)).text).toContain('已登入')

    const main = chromiums(profile).find((l) => !l.includes('--type='))
    process.kill(Number(main?.trim().split(' ')[0]), 'SIGKILL')
    await eventually(() => events.some((e) => e.name === 'stopped' && (e.value as Events['stopped']).why === 'crashed'))
    expect((await read(t.id)).tab.url).toBe(`${sites.url}/account`)
  })

  test('forgets everything when wiped', async ({ dir, profile, link, open, read }) => {
    const t = await open('/session')
    expect((await read(t.id)).text).toContain('已登入')
    await link.ask('put_file', { profile, id: null, name: '附件.txt' }, Buffer.from('hello'))
    const handed = () =>
      readdirSync(join(dir, 'users', '.incoming'), { recursive: true }).filter((f) => String(f).endsWith('附件.txt'))
    expect(handed().length).toBeGreaterThan(0)
    await link.ask('wipe', { profile })
    expect(handed()).toEqual([])
    expect(readdirSync(join(dir, 'users', 'u_one', 'browser', 'p_one'))).toEqual([])
    expect((await link.ask('tabs', { profile })).value.tabs).toEqual([])
    const again = await open('/account')
    expect((await read(again.id)).text).toContain('請先登入')
  })

  /** What the person's own list of places says, empty at first, and going to some. */
  const placesOf = async ({ link, sites, dir, profile: p }: ReturnType<typeof setUp>) => {
    await link.ask('forget_history', { profile: p, url: null })
    const history = async () => (await link.ask('history', { profile: p, find: '', before: null })).value.items
    const addresses = async () => (await history()).map((v) => v.url.replace(sites.url, ''))
    const goTo = async (path: string, tab: string | null = null) => {
      const url = path.startsWith('http') ? path : sites.url + path
      return (await link.ask('visit', { profile: p, lane: 'owner', tab, url })).value.id
    }
    const comesTo = async (expected: string[]) => {
      const until = Date.now() + 10_000
      while (Bun.deepEquals(await addresses(), expected) === false && Date.now() < until) await Bun.sleep(50)
      expect(await addresses()).toEqual(expected)
    }
    const folder = () => readdirSync(join(dir, 'users', 'u_one', 'browser', 'p_one'))
    return { p, history, goTo, comesTo, folder }
  }

  describe('the places the person has been', () => {
    test('keeps what the person opens, and nothing of an agent, also while the person has its tab', async (made) => {
      const { sites, lane, link, eventually } = made
      const { p, history, goTo, comesTo } = await placesOf(made)
      const tab = await goTo('/menu')
      await comesTo(['/menu'])
      const theirs = (await link.ask('navigate', { profile: p, lane, tab: null, url: `${sites.url}/dialogs` })).value
      await link.ask('interrupt', { profile: p, lane, human: true })
      await link.ask('visit', { profile: p, lane, tab: theirs.id, url: `${sites.url}/things` })
      await eventually(() => sites.hits.includes('GET /things'))
      await link.ask('seal', { profile: p, lane })
      // A page that did not open, and an address that only leads on.
      await goTo(`http://127.0.0.1:${sites.secret.port}/inside`, tab)
      await goTo('/bounce?to=/account', tab)
      await comesTo(['/account', '/menu'])
      expect((await history())[0]?.title).toBe('帳號')
    })

    test('counts coming to an address once, whatever reloads, sleeps or restarts, and keeps it on disk', async (made) => {
      const { sites, link, restart, eventually } = made
      const { p, history, goTo, comesTo } = await placesOf(made)
      const tab = await goTo('/with-icon')
      await comesTo(['/with-icon'])
      const until = Date.now() + 10_000
      while (!(await history())[0]?.icon && Date.now() < until) await Bun.sleep(50)
      const [first] = await history()
      const picture = async (icon: string) => (await link.ask('icon', { profile: p, icon })).body
      expect((await picture(first?.icon ?? '')).subarray(1, 4).toString()).toBe('PNG')

      const loads = () => sites.hits.filter((h) => h === 'GET /with-icon').length
      const again = async (work: () => Promise<unknown>) => {
        const had = loads()
        await work()
        await eventually(() => loads() > had)
        await Bun.sleep(500)
        expect((await history()).map((v) => v.at)).toEqual([first?.at ?? 0])
      }
      await again(() => link.ask('input', { profile: p, tab, input: { type: 'go', to: 'reload' } }))
      await link.ask('sleep', { profile: p })
      await again(() => link.ask('watch', { profile: p, tab }))
      await restart()
      await again(() => link.ask('watch', { profile: p, tab }))
      // Under another key: the address of an icon says nothing from one run to the next.
      const key = (await history())[0]?.icon ?? ''
      expect(key).not.toBe(first?.icon)
      expect((await picture(key)).subarray(1, 4).toString()).toBe('PNG')
    })

    test('counts coming back to an address, and keeps nothing on disk once it is wiped', async (made) => {
      const { link } = made
      const { p, goTo, comesTo, folder } = await placesOf(made)
      const tab = await goTo('/with-icon')
      await comesTo(['/with-icon'])
      await goTo('/menu', tab)
      await comesTo(['/menu', '/with-icon'])
      await goTo('/with-icon', tab)
      await comesTo(['/with-icon', '/menu'])
      await link.ask('wipe', { profile: p })
      // Also after the time it takes to write by itself.
      await Bun.sleep(1_300)
      expect(folder()).toEqual([])
    })

    test('counts an address changed within a page, under the name the page takes after', async (made) => {
      const { history, goTo, comesTo } = await placesOf(made)
      await goTo('/spa')
      await comesTo(['/spa/next', '/spa'])
      const until = Date.now() + 5_000
      while ((await history())[0]?.title !== '下一部' && Date.now() < until) await Bun.sleep(50)
      expect((await history()).map((v) => v.title)).toEqual(['下一部', '第一部'])
    })

    test('counts a page that never finishes loading, and reads its lists without starting a browser', async (made) => {
      const { sites, link, failure, chromiums, noneLeft } = made
      const { p, goTo, comesTo } = await placesOf(made)
      await goTo('/endless')
      await comesTo(['/endless'])
      await link.ask('sleep', { profile: p })
      await noneLeft(p)
      expect((await link.ask('sites', { profile: p })).value.sites).toMatchObject([{ title: '轉不完', pinned: false }])
      const kept = await link.ask('set_site', { profile: p, url: `${sites.url}/menu`, to: 'pin' })
      expect(kept.value.sites.map((s) => s.pinned)).toEqual([true])
      const offered = (await link.ask('suggest', { profile: p, typed: 'menu' })).value.items
      expect(offered.map((v) => v.url)).toEqual([`${sites.url}/menu`])
      expect(await failure(link.ask('set_site', { profile: p, url: 'file:///etc/passwd', to: 'pin' }))).toBe('bad_url')
      expect(chromiums(p)).toEqual([])
      await link.ask('wipe', { profile: p })
    })
  })

  test('runs as a program of its own, from one bundled file, and closes its browsers when aina leaves', async ({
    dir,
    sites,
    profile,
    lane,
    failure,
    eventually,
  }) => {
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, 'main.ts')],
      target: 'bun',
      outdir: join(dir, 'b'),
    })
    expect(built.success).toBe(true)
    const socket = join(mkdtempSync(join(tmpdir(), 'ab-')), 'b.sock')
    const program = Bun.spawn([process.execPath, join(dir, 'b', 'main.js')], {
      cwd: dir,
      stdout: 'ignore',
      stderr: 'ignore',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        AINA_BROWSER_SOCKET: socket,
        AINA_BROWSER_USERS: join(dir, 'apart'),
        AINA_BROWSER_ALLOW_PRIVATE: sites.allow.join(','),
        AINA_ORIGIN: 'https://aina.test',
      },
    })
    const mine = () =>
      Bun.spawnSync(['ps', '-axo', 'command='])
        .stdout.toString()
        .split('\n')
        .filter((l) => l.includes(join(dir, 'apart'))).length
    try {
      await eventually(() => existsSync(socket))
      const aina = createLink(
        { socket, ownSocket: '', users: '', told: () => ({ set: {}, origins: '' }), env: {} },
        () => undefined,
      )
      const at = { profile, lane, tab: null }
      expect((await aina.ask('navigate', { ...at, url: `${sites.url}/menu` })).value.id).toBeTruthy()
      expect(await failure(aina.ask('navigate', { ...at, url: 'http://aina.test/' }))).toBe('refused_address')
      expect(mine()).toBeGreaterThan(0)
      await aina.stop()
      await eventually(() => mine() === 0)
      expect(program.exitCode).toBeNull()
    } finally {
      program.kill()
      await program.exited
    }
  })

  test('draws with the CPU unless asked', async ({ link }) => {
    expect((await link.ask('hello', {})).value.graphics).toMatchObject({ asked: 'off', using: 'cpu' })
  })

  beforeRelease('stops trying a card whose process keeps dying', async ({ dir, sites, lane, start }) => {
    const card = start({ AINA_BROWSER_GPU: 'auto' })
    const graphics = async () => (await card.ask('hello', {})).value.graphics
    try {
      const p = 'u_gpu/p_one'
      await card.ask('navigate', { profile: p, lane, tab: null, url: `${sites.url}/moves` })
      const until = Date.now() + 6_000
      while ((await graphics()).using === 'unknown' && Date.now() < until) await Bun.sleep(100)
      const first = await graphics()
      if (first.using === 'cpu') return expect(['no_device', 'not_used']).toContain(first.note)
      expect(first.features.gpu_compositing).toBe('enabled')
      const gpuPid = () =>
        Bun.spawnSync(['ps', '-axo', 'pid=,command='])
          .stdout.toString()
          .split('\n')
          .find((l) => l.includes('--type=gpu-process') && l.includes(join(dir, 'users', 'u_gpu', 'browser', 'p_one')))
          ?.trim()
          .split(' ')[0]
      for (let i = 0; i < 3; i++) {
        const pid = Number(gpuPid())
        if (pid) process.kill(pid, 'SIGKILL')
        await Bun.sleep(600)
      }
      const at = Date.now()
      while ((await graphics()).note !== 'gpu_crashed' && Date.now() - at < 12_000) await Bun.sleep(500)
      expect(await graphics()).toMatchObject({ using: 'cpu', note: 'gpu_crashed' })
      await card.ask('navigate', { profile: 'u_gpu/p_two', lane, tab: null, url: `${sites.url}/menu` })
      expect((await card.ask('tabs', { profile: p })).value.running).toBe(true)
    } finally {
      await card.stop()
    }
  })

  beforeRelease(
    'closes when nobody uses it, and opens again with the same tabs',
    async ({ sites, events, lane, start, link, eventually }) => {
      const quick = start({ AINA_BROWSER_IDLE_MINUTES: '0.02' })
      const p = 'u_idle/p_one'
      const tabs = async () => (await quick.ask('tabs', { profile: p })).value
      try {
        // Made by the other program, which does not close it meanwhile, and left asleep.
        const page = { profile: p, lane, tab: null, url: `${sites.url}/menu` }
        const tab = (await link.ask('navigate', page)).value.id
        await link.ask('sleep', { profile: p })
        // While somebody watches it, it stays open however long the next steps take.
        await quick.ask('watch', { profile: p, tab })
        expect((await tabs()).running).toBe(true)
        await quick.ask('unwatch', { profile: p, tab })
        const stops = () => events.filter((e) => e.name === 'stopped' && (e.value as Events['stopped']).profile === p)
        await eventually(() => stops().length > 0, 40_000)
        expect(stops().map((e) => e.value)).toEqual([{ profile: p, why: 'idle' }])
        expect((await tabs()).running).toBe(false)
        await quick.ask('watch', { profile: p, tab })
        const again = (await quick.ask('read', { profile: p, lane, tab, from: 0, limit: 20_000 })).value
        expect(again.tab.url).toBe(`${sites.url}/menu`)
        expect(again.text).toContain('手沖 160 元')
        expect((await tabs()).running).toBe(true)
      } finally {
        await quick.stop()
      }
    },
    90_000,
  )

  test('never runs without its sandbox: says so when the machine refuses one', async ({
    dir,
    sites,
    profile,
    lane,
    start,
    failure,
  }) => {
    const fake = join(dir, 'chromium-without-sandbox')
    await Bun.write(
      fake,
      '#!/bin/sh\n[ "$1" = --version ] && echo "Chromium 161.0.0.1" && exit\necho "FATAL:zygote_host_impl_linux.cc No usable sandbox!" >&2\nexit 1\n',
    )
    Bun.spawnSync(['chmod', '+x', fake])
    const refused = start({ AINA_CHROMIUM: fake })
    const asked = refused.ask('navigate', { profile, lane, tab: null, url: sites.url })
    expect(await failure(asked)).toBe('no_sandbox')
    await refused.stop()
  })

  test('opens nothing without an address of Aina’s to keep it from', async ({
    sites,
    profile,
    lane,
    start,
    failure,
  }) => {
    const lost = start({}, '')
    expect((await lost.ask('hello', {})).value.problem).toBe('no_address')
    const asked = lost.ask('navigate', { profile, lane, tab: null, url: sites.url })
    expect(await failure(asked)).toBe('no_address')
    expect(await failure(lost.ask('visit', { profile, lane, tab: null, url: sites.url }))).toBe('no_address')
    await lost.stop()
  })

  test('told later where Aina is, it opens pages from then on; one address it cannot read closes it again', async ({
    sites,
    lane,
    start,
    failure,
  }) => {
    const late = start({ AINA_ORIGIN: '' }, '')
    const problemNow = async (origins: string) => {
      await late.ask('configure', { set: {}, origins })
      return (await late.ask('hello', {})).value.problem
    }
    const opens = () => failure(late.ask('navigate', { profile: 'u_two/p_one', lane, tab: null, url: sites.url }))
    expect(await opens()).toBe('no_address')
    expect(await problemNow('https://aina.test')).toBeNull()
    expect(await opens()).toBe('none')
    expect(await problemNow('https://aina.test,nas:3000')).toBe('no_address')
    expect(await opens()).toBe('no_address')
    await late.stop()
  })

  test('says so when there is no Chromium', async ({ dir, sites, profile, lane, start, failure }) => {
    const none = start({ AINA_CHROMIUM: '/nowhere/chromium' })
    expect((await none.ask('hello', {})).value.version).toBeNull()
    expect(await failure(none.ask('navigate', { profile, lane, tab: null, url: sites.url }))).toBe('no_chromium')
    await none.stop()
    expect(existsSync(join(dir, 'users'))).toBe(true)
  })
})

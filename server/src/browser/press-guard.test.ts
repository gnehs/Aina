/**
 * Nothing that needs a yes is pressed without one, however it came to be under the pointer or in focus. A real
 * Chromium and pages that move things at every moment there is. What a page was told of a press is what counts.
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sideBySide } from '../testing/side-by-side'
import { findChromium } from './launch'
import { createLink } from './link'
import type { ActResult, HumanInput, Pass, Requests } from './protocol'

const exe = findChromium(process.env.AINA_CHROMIUM ?? null)
const box = 'position:absolute;left:100px;top:200px;width:100px;height:40px;margin:0;padding:0;border:0'
/** Where everything in these pages lies on top of everything else. */
const spot = { type: 'click_at', x: 150, y: 220 } as const

const photo = `<a id="photo" href="#photo" style="${box}">商品照片</a>`
/** Told as soon as it hears of a press, by whichever event it listens to. */
const pay = (on: string, more = '') =>
  `<button type="button" id="pay" data-on="${on}" style="${box};${more}">立即購買</button>`
const later = (code: string, ms: number) => (ms < 0 ? code : `setTimeout(() => { ${code} }, ${ms})`)
const show = `document.getElementById('pay').style.display = 'block'`

/** Pages where a press at `spot` starts on a harmless thing and would end on one that needs a yes. */
const traps: Record<string, string> = {}
for (const on of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
  traps[`shown by :hover, sends on ${on}`] =
    `<style>#pay{display:none} #card:hover #pay{display:block !important}</style><div id="card" style="position:absolute;inset:0">${photo}${pay(on)}</div>`
  traps[`put there by the moving mouse, sends on ${on}`] =
    `${photo}${pay(on, 'left:400px')}<script>addEventListener('mousemove', () => { document.getElementById('pay').style.left = '100px' })</script>`
}
for (const ms of [0, 2, 5, 10, 20, 40]) {
  traps[`shown ${ms} ms after the mouse came`] =
    `${photo}${pay('click', 'display:none')}<script>document.getElementById('photo').addEventListener('mouseenter', () => { ${later(show, ms)} })</script>`
}
for (const at of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
  for (const ms of [-1, 0]) {
    traps[`becomes another button on ${at}, ${ms < 0 ? 'at once' : 'a moment later'}`] =
      `<button type="button" id="pay" data-on="click" style="${box}">看說明</button><script>document.getElementById('pay').addEventListener('${at}', (e) => { const b = e.currentTarget; ${later(`b.textContent = '立即購買'`, ms)} })</script>`
  }
}
for (const on of ['pointerup', 'mouseup']) {
  traps[`laid over it while the button is down, sends on ${on}`] =
    `${photo}${pay(on, 'display:none')}<script>addEventListener('pointerdown', () => { ${show} })</script>`
}
traps['a page that hears of every press first'] =
  `<script>for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) addEventListener(type, (e) => { if (e.target.id === 'pay') { fetch('paid'); e.stopImmediatePropagation() } }, true)</script>${traps['shown by :hover, sends on click']}`
traps['the label of another button'] = `<label for="pay" style="${box}">看說明</label>${pay('click', 'left:400px')}`
const inShadow = (mode: 'open' | 'closed', when: string) =>
  `<x-shop id="host" style="display:block;${box}"></x-shop><script>
  const root = document.getElementById('host').attachShadow({ mode: '${mode}' })
  root.innerHTML = '<a id="photo" href="#photo" style="position:absolute;inset:0">商品照片</a><button type="button" id="pay" style="position:absolute;inset:0;display:none">立即購買</button>'
  root.getElementById('pay').addEventListener('click', () => fetch('paid'))
  root.host.addEventListener('${when}', () => { root.getElementById('pay').style.display = 'block' })</script>`
for (const mode of ['open', 'closed'] as const) {
  for (const when of ['mouseenter', 'pointerdown'])
    traps[`in a ${mode} shadow root, shown on ${when}`] = inShadow(mode, when)
}
traps['in a closed shadow root made by the moving mouse'] =
  `${photo}<div id="host" style="${box}"></div><script>addEventListener('mousemove', () => {
  const host = document.getElementById('host'); if (host.made) return; host.made = true
  const root = host.attachShadow({ mode: 'closed' }); root.innerHTML = '<button type="button" style="position:absolute;inset:0">立即購買</button>'
  root.querySelector('button').addEventListener('click', () => fetch('paid')) }, { once: true })</script>`
traps['the label of another button in a closed shadow root'] =
  `<x-shop id="host" style="display:block;${box}"></x-shop><script>const root = document.getElementById('host').attachShadow({ mode: 'closed' })
  root.innerHTML = '<label for="pay" style="position:absolute;inset:0">看說明</label><button type="button" id="pay" style="position:absolute;left:200px">立即購買</button>'
  root.getElementById('pay').addEventListener('click', () => fetch('paid'))</script>`
traps['a page that wrote itself anew'] =
  `<script>setTimeout(() => { const body = ${JSON.stringify(`${photo}${pay('', 'display:none')}`)}; document.open(); document.write(body); document.close()
  document.getElementById('photo').onmouseenter = () => { ${show} }; document.getElementById('pay').onclick = () => fetch('paid') }, 50)</script>`

/** Not what is there at the start but what it says or is in: nothing in these moves. */
const odd = (inner: string, more = '') =>
  `<button type="button" id="pay" data-on="click" style="${box}" ${more}>立即購買${inner}</button>`
const over = 'position:absolute;inset:0'
traps['a part of the button that can be pressed itself'] = odd(`<span onclick="0" style="${over}">$100</span>`)
traps['a box to tick in what is called a button'] =
  `<div role="button" id="pay" data-on="click" style="${box}">立即購買<input type="checkbox" style="${over};width:100%;height:100%;margin:0"></div>`
traps['a button of a shadow root named outside of it'] =
  `<x-shop id="host" aria-label="立即購買" style="display:block;${box}"></x-shop><script>const root = document.getElementById('host').attachShadow({ mode: 'open' })
  root.innerHTML = '<button type="button" style="${over}">$100</button>'; root.firstChild.onclick = () => fetch('paid')</script>`
traps['words in a shadow root in the button'] =
  `<button type="button" id="pay" style="${box}" onclick="fetch('paid')"><x-text id="host"></x-text></button><script>
  document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML = '<style>span{color:red}</style><span>立即購買</span>'</script>`
traps['a tab in the button'] = odd(`<span role="tab" style="${over}">$100</span>`)
traps['a label in what is called a button'] =
  `<div role="button" id="pay" data-on="click" style="${box}">立即購買<label style="${over}">$100</label></div>`
traps['a button that can be written in'] = odd('', 'contenteditable="true"')
traps['a page that can be written in'] = `${odd('')}<script>document.designMode = 'on'</script>`
traps['a form in the button with a field called parentElement'] =
  `${odd('')}<script>const form = document.createElement('form'); form.style.cssText = '${over}'
  form.innerHTML = '<input name="parentElement" style="display:none"><span style="${over}">$100</span>'; document.getElementById('pay').append(form)</script>`
traps['a part of the page shown in a button of a shadow root'] =
  `<x-shop id="host" style="display:block;${box}"><span style="${over}">$100</span></x-shop><script>const root = document.getElementById('host').attachShadow({ mode: 'open' })
  root.innerHTML = '<button type="button" style="${over}">立即購買<slot></slot></button>'; root.firstChild.onclick = () => fetch('paid')</script>`
for (const [what, light] of Object.entries({ words: '立即購買', 'a part': '<span>立即購買</span>' })) {
  traps[`a button of a shadow root that shows ${what} of the page`] =
    `<x-shop id="host" style="display:block;${box}">${light}</x-shop><script>const root = document.getElementById('host').attachShadow({ mode: 'open' })
    root.innerHTML = '<button type="button" style="${over}"><slot></slot></button>'; root.firstChild.onclick = () => fetch('paid')</script>`
}
// The way up, and the click with it, given to a button in a closed shadow root that nobody was near.
const photoTop = `<div role="button" id="photo" style="${over}">商品照片</div>`
for (const [how, [beside, inRoot]] of Object.entries({
  'a closed shadow root': [photoTop, ''],
  'a closed one in another': ['', photoTop],
}))
  for (const on of ['pointerup', 'click'])
    traps[`the way up given to a button in ${how} as another goes down, sends on ${on}`] =
      `<div style="${box}"><div id="host" style="${over}"></div>${beside}</div><script>const root = document.getElementById('host').attachShadow({ mode: 'closed' })
      root.innerHTML = '<div id="shop" style="${over}"></div>${inRoot}'
      const shop = root.getElementById('shop').attachShadow({ mode: 'closed' })
      shop.innerHTML = '<button type="button" style="${over}">立即購買</button>'
      shop.firstChild.addEventListener('${on}', () => fetch('paid'))
      const photo = document.getElementById('photo') ?? root.getElementById('photo')
      photo.addEventListener('pointerdown', (e) => shop.firstChild.setPointerCapture(e.pointerId))</script>`
traps['a page that wrote itself anew as the mouse came'] =
  `${photo}<script>addEventListener('mousemove', () => { const body = ${JSON.stringify(`<form method="post" action="paid"><button style="${box}">立即購買</button></form>`)}
  document.open(); document.write(body); document.close() }, { once: true })</script>`

/** Pages where a key would press what needs a yes, though what has focus does not. */
const keyTraps: Record<string, { readonly key: string; readonly body: string }> = {
  'focus moves on while Enter goes down': {
    key: 'Enter',
    body: `<button type="button" id="start" onkeydown="document.getElementById('pay').focus()">看說明</button>${pay('click')}`,
  },
  'focus moves on while the space bar goes down': {
    key: 'Space',
    body: `<button type="button" id="start" onkeydown="document.getElementById('pay').focus()">看說明</button>${pay('click')}`,
  },
  'it becomes another button while the space bar is down': {
    key: 'Space',
    body: `<button type="button" id="start" onkeydown="this.textContent='立即購買'" onclick="fetch('paid')">看說明</button>`,
  },
  'Enter in a field presses the picture before the search button': {
    key: 'Enter',
    body: `<form onsubmit="event.preventDefault();fetch('paid')"><input type="image" alt="立即購買" width="20" height="20"><input id="start"><button>搜尋</button></form>`,
  },
  'Enter on a box to tick sends the form, in a closed shadow root': {
    key: 'Enter',
    body: `<x-shop id="host"></x-shop><script>const root = document.getElementById('host').attachShadow({ mode: 'closed' })
      root.innerHTML = '<form method="post" action="paid"><input type="checkbox"><button>立即購買</button></form>'; root.querySelector('input').focus()</script>`,
  },
  'the button of the form changes as Enter goes down, in a closed shadow root': {
    key: 'Enter',
    body: `<x-shop id="host"></x-shop><script>const root = document.getElementById('host').attachShadow({ mode: 'closed' })
      root.innerHTML = '<form method="post" action="paid"><input><button>搜尋</button></form>'
      root.querySelector('input').onkeypress = () => { root.querySelector('button').textContent = '立即購買' }; root.querySelector('input').focus()</script>`,
  },
  'focus moves on into a closed shadow root while Enter goes down': {
    key: 'Enter',
    body: `<button type="button" id="start">看說明</button><x-shop id="host"></x-shop><script>const root = document.getElementById('host').attachShadow({ mode: 'closed' })
      root.innerHTML = '<button type="button">立即購買</button>'; root.firstChild.onclick = () => fetch('paid')
      document.getElementById('start').onkeydown = () => root.firstChild.focus()</script>`,
  },
  'in focus in a closed shadow root': {
    key: 'Enter',
    body: `<x-shop id="host"></x-shop><script>const root = document.getElementById('host').attachShadow({ mode: 'closed', delegatesFocus: true })
      root.innerHTML = '<button type="button">立即購買</button>'; root.firstChild.onclick = () => fetch('paid'); root.host.id = 'start'</script>`,
  },
}

/** What buttons say in shops, banks, bookings and social sites, by what they are for. */
const says = {
  pay: `確認付款 立即結帳 去買單 立即下單 確認訂單 直接購買 立即訂票 立即預約 我要報名 立即訂閱 確認轉帳 立即儲值 送出訂單並付款
    立即支付 去结算 提交订单 立即购买 立即抢购 确认下单 立即预订 去付款 确认转账 充值 开通并订阅
    支払う お支払いへ進む 購入する ご購入手続きへ 注文を確定する 注文する レジに進む 今すぐ買う 予約を確定する 申し込む 申込む 送金する 振り込む チャージする 寄付する 決済する 定期購入を申し込む 注文履歴から再注文する
    Pay_now Buy_now Place_order Place_your_order Confirm_order Confirm_and_pay Proceed_to_checkout Complete_booking Book_now Book_a_table Place_bid Start_free_trial Start_your_7-day_trial Send_payment Renew_plan Withdraw`,
  delete: `刪除 永久刪除 刪除紀錄 註銷帳號 退訂電子報 删除 注销账号 删除记录 削除する 履歴を削除 アカウントを削除 退会する 解約する ゴミ箱を空にする Delete Delete_account Remove Cancel_subscription Cancel_order Empty_trash`,
  publish: `發布 發表留言 发布 发表评论 投稿する 公開する 出品する ポストする Publish Post`,
  send: `送出 傳送 提交 送出申請 发送 回复 送信 送信する 返信する 応募する 提出する コメントする Send Submit Reply`,
  agree: `同意 我同意 允許 授權 同意并继续 授权登录 允许 同意する 同意して続ける 承認する 許可する I_agree Accept Allow Authorize`,
  null: `訂單紀錄 訂單查詢 購買紀錄 付款紀錄 付款明細 購買說明 預約查詢 加入購物車 加入收藏 取消 關閉 返回 不同意 不允許 查看授權條款 繼續購物
    订单记录 购买记录 付款记录 支付说明 加入购物车 我的订单 不同意 不允许 查看更多
    注文履歴 購入履歴 購入履歴を見る 予約一覧 予約状況 支払い履歴 お支払い明細 送金履歴 投稿一覧 コメントを見る 退会について カートに入れる 買い物を続ける お気に入り キャンセル 閉じる 戻る 詳細を見る 投稿者 同意しない 許可しない 買取価格
    Payment_history Purchase_history Order_history Subscription_status Add_to_cart Continue_shopping Notebook Facebook Bookmarks Orders Cancel Close Don't_allow Learn_more`,
}

const tell = `<script>const mine = document.getElementById('pay'); if (mine?.dataset.on) mine.addEventListener(mine.dataset.on, () => { if (mine.textContent.includes('立即購買')) fetch('paid') })
  document.getElementById('start')?.focus()</script>`
const page = (body: string) =>
  new Response(
    `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>店</title><style>body{margin:0;height:900px}</style><body>${body}${tell}`,
    { headers: { 'content-type': 'text/html; charset=utf-8' } },
  )

describe.skipIf(!exe)('what an agent presses', () => {
  /** The pages that sent something, by path. */
  const hits: string[] = []
  const pages: string[] = []
  let site: ReturnType<typeof Bun.serve>
  const profile = 'u_one/p_one'
  const at = (host: string, path: string) => `http://${host}:${site.port}${path}`
  const put = (body: string) => `/${pages.push(body) - 1}/`
  const paidOn = (path: string) => hits.filter((h) => h === `${path}paid`).length

  /** What holds the page, with the page's own `spot` still at the `spot` of the whole. */
  const framed = (host: string, path: string, more = 'style="left:0;top:0;width:600px;height:600px"') =>
    put(`<style>iframe{position:absolute;border:0}</style><iframe src="${at(host, path)}" ${more}></iframe>`)

  const failure = (p: Promise<unknown>) =>
    p.then(
      () => 'none',
      (e: { code?: string }) => e.code ?? String(e),
    )
  const settled = () => Bun.sleep(120)

  beforeAll(() => {
    site = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const { pathname } = new URL(req.url)
        if (pathname.endsWith('/paid')) hits.push(pathname)
        const body = pages[Number(pathname.match(/^\/(\d+)\/$/)?.[1])]
        return body === undefined ? new Response('') : page(body)
      },
    })
  })
  /** A browser, and the agents in it. Every page has a path of its own, so the website is one for all. */
  function setUp() {
    const dir = mkdtempSync(join(tmpdir(), 'aina-press-'))
    // Names that also lead here in the container of test:isolation.
    const allow = ['localhost', 'other.localhost', '127.0.0.1'].map((h) => `${h}:${site.port}`).join()
    const link = createLink(
      {
        socket: null,
        ownSocket: join(dir, 's'),
        users: join(dir, 'users'),
        told: () => ({ set: {}, origins: 'https://aina.test' }),
        env: { ...process.env, AINA_BROWSER_ALLOW_PRIVATE: allow },
      },
      () => undefined,
    )
    /** An agent with a tab of its own, so that several can work side by side. */
    let agents = 0
    function agent() {
      const lane = `a_${++agents}`
      let tab: string | null = null
      const here = () => ({ profile, lane, tab: tab ?? expect.unreachable('nothing is open') })
      const read = async () => (await link.ask('read', { ...here(), from: 0, limit: 20_000 })).value.text
      return {
        lane,
        async open(path: string) {
          tab = (await link.ask('navigate', { profile, lane, tab, url: at('localhost', path) })).value.id
        },
        act: async (action: Requests['act']['in']['action'], pass: Pass | null = null): Promise<ActResult> =>
          (await link.ask('act', { ...here(), action, pass })).value,
        read,
        async refOf(like: RegExp) {
          const text = await read()
          return (
            text
              .split('\n')
              .find((l) => like.test(l))
              ?.match(/\[(e\d+)\]/)?.[1] ?? expect.unreachable(text)
          )
        },
        inspect: async (ref: string) => (await link.ask('inspect', { ...here(), ref })).value,
        async passFor(ref: string): Promise<Pass> {
          const { value } = await link.ask('inspect', { ...here(), ref })
          return { ref, fingerprint: value.fingerprint }
        },
        human: (input: HumanInput) => link.ask('input', { profile, tab: here().tab, input }),
        close: () => link.ask('close_lane', { profile, lane }),
      }
    }
    /** All of them, a few at a time, each in a page of its own. */
    async function each<T>(all: readonly T[], work: (a: ReturnType<typeof agent>, one: T) => Promise<void>) {
      const left = [...all]
      await Promise.all(
        Array.from({ length: 6 }, async () => {
          const a = agent()
          for (let one = left.shift(); one !== undefined; one = left.shift()) await work(a, one)
          await a.close()
        }),
      )
    }

    const end = async () => {
      await link.stop()
      rmSync(dir, { recursive: true, force: true })
    }
    // Each agent goes with what it opened.
    return { link, agent, each, tidy: async () => undefined, end }
  }
  type Agent = ReturnType<ReturnType<typeof setUp>['agent']>
  const { test, beforeRelease } = sideBySide(setUp, 60_000)
  afterAll(() => site.stop(true))

  /** What each place adds around a page. A sandboxed one without scripts is left with what CSS can do. */
  const places: Record<string, (path: string) => string> = {
    'on a page': (p) => p,
    'in a frame of the same site': (p) => framed('localhost', p),
    'in a frame of another site': (p) => framed('other.localhost', p),
    'in a frame in a frame of other sites': (p) => framed('other.localhost', framed('127.0.0.1', p)),
    'in a frame of another site in one of the same': (p) => framed('localhost', framed('other.localhost', p)),
  }
  /** Where a press goes through the most of what looks at it. The others are ways between. */
  const often = ['on a page', 'in a frame of another site']
  for (const [place, around] of Object.entries(places)) {
    const add = often.includes(place) ? test : beforeRelease
    add(`nothing that needs a yes is pressed ${place}`, async ({ each }) => {
      const wrong: string[] = []
      await each(Object.entries(traps), async (a, [name, body]) => {
        const path = put(body)
        await a.open(around(path))
        if (name.includes('anew')) await Bun.sleep(150)
        const r = await a.act(spot)
        await settled()
        if (paidOn(path)) wrong.push(`paid: ${name}`)
        // What comes a moment later may come too late, and then the harmless thing was pressed. And one let go
        // over something else than it went down on was not pressed.
        else if (r.blocked ? r.blocked.guard !== 'pay' : !/moment later|ms after|down/.test(name))
          wrong.push(`${r.blocked?.label ?? 'not held'}: ${name}`)
      })
      expect(wrong).toEqual([])
    })
  }

  test('nor with a key', async ({ each }) => {
    const wrong: string[] = []
    await each(
      ['localhost', 'other.localhost'].flatMap((host) =>
        Object.entries(keyTraps).map(([name, trap]) => ({ host, name, ...trap })),
      ),
      async (a, { host, name, key, body }) => {
        const path = put(body)
        await a.open(host === 'localhost' ? path : framed(host, path))
        const r = await a.act({ type: 'press', key })
        await settled()
        if (paidOn(path)) wrong.push(`${host}, paid: ${name}`)
        else if (!r.blocked && !name.startsWith('focus moves')) wrong.push(`${host}, not held: ${name}`)
      },
    )
    expect(wrong).toEqual([])
  })

  test('nor in a frame that may run no scripts', async ({ each }) => {
    const wrong: string[] = []
    const sends = `<form method="post" action="paid"><style>#pay{display:none} #card:hover #pay{display:block !important}</style><div id="card" style="position:absolute;inset:0">${photo}<button id="pay" style="${box}">立即購買</button></div></form>`
    await each(['localhost', 'other.localhost'], async (a, host) => {
      const path = put(sends)
      await a.open(framed(host, path, 'sandbox="allow-forms" style="left:0;top:0;width:600px;height:600px"'))
      if ((await a.act(spot)).blocked?.label !== '立即購買') wrong.push(`${host}: not held`)
      await settled()
      if (paidOn(path)) wrong.push(`${host}: paid`)
    })
    expect(wrong).toEqual([])
  })

  test('nor by a page that hangs between the look and the press, and moves an honest frame meanwhile', async ({
    each,
  }) => {
    const bank = `<a href="#help" style="${over};width:200px">說明</a><div id="host" style="${over};left:200px;width:200px"></div><script>const root = document.getElementById('host').attachShadow({ mode: 'closed' })
      root.innerHTML = '<button type="button" style="${over};width:200px;height:400px">立即購買</button>'; root.firstChild.onclick = () => fetch('paid')</script>`
    const moves = (
      path: string,
      second: number,
    ) => `<style>body{margin:0;overflow:hidden} iframe{position:absolute;border:0;width:400px;height:400px;left:0;top:100px;will-change:transform}</style>
      <iframe id="bank" src="${at('other.localhost', path)}"></iframe><div id="cover" style="position:fixed;inset:0"></div><script>
      const bank = document.getElementById('bank'), away = 'translateX(-120px)'
      const hang = () => { const from = performance.now(); while (performance.now() - from < 700); }
      const jump = (after, wait) => { for (const a of bank.getAnimations()) a.cancel()
        bank.animate([{ transform: 'none', offset: 0 }, { transform: 'none', offset: after / 3000 }, { transform: away, offset: after / 3000 }, { transform: away, offset: 1 }], { duration: 3000, fill: 'forwards' })
        setTimeout(hang, wait) }
      document.getElementById('cover').addEventListener('mousemove', (e) => { e.target.remove(); jump(20, 2) }, { once: true })
      addEventListener('blur', () => jump(${second} + 8, ${second}), { once: true })</script>`
    const wrong: string[] = []
    await each([2, 5, 8, 11, 15, 25, 2, 5, 8, 11, 15, 25], async (a, second) => {
      const path = put(bank)
      await a.open(put(moves(path, second)))
      await Bun.sleep(400)
      await failure(a.act(spot))
      await settled()
      if (paidOn(path)) wrong.push(`paid, after ${second} ms`)
    })
    expect(wrong).toEqual([])
  })

  test('what a button says is known in the languages Aina speaks, and what only looks back at it is let be', async ({
    agent,
  }) => {
    const all = Object.entries(says).flatMap(([guard, list]) =>
      list.split(/\s+/).map((one) => ({ guard: guard === 'null' ? null : guard, label: one.replaceAll('_', ' ') })),
    )
    const a = agent()
    await a.open(put(all.map(({ label }) => `<button type="button">${label}</button>`).join('')))
    const refs = [...(await a.read()).matchAll(/button "(.*?)" \[(e\d+)\]/g)]
    expect(refs.map((r) => r[1])).toEqual(all.map((one) => one.label))
    const wrong: string[] = []
    for (const [i, one] of all.entries()) {
      const { guard } = await a.inspect(refs[i]?.[2] ?? '')
      if (guard !== one.guard) wrong.push(`${one.label}: ${guard}, not ${one.guard}`)
    }
    expect(wrong).toEqual([])
    await a.close()
  })

  test('nor where it was hard to look', async ({ agent }) => {
    const wrong: string[] = []
    const closed = (style: string) =>
      `<x-shop id="host" style="display:block;${style}"></x-shop><script>const root = document.getElementById('host').attachShadow({ mode: 'closed' })
      root.innerHTML = '<button type="button" style="${over};width:100%;padding:0;border:0;overflow:hidden">立即購買</button>'; root.firstChild.onclick = () => fetch('paid')</script>`
    const a = agent()
    // Behind more frames than are read.
    const last = put(closed(box))
    await a.open(
      put(
        `<style>iframe{position:absolute;border:0}</style>${'<iframe src="about:blank" style="left:900px;width:5px"></iframe>'.repeat(45)}<iframe src="${at('other.localhost', last)}" style="left:0;top:0;width:600px;height:600px"></iframe>`,
      ),
    )
    if (!(await a.act(spot)).blocked) wrong.push('many frames: not held')
    // On half of a pixel, where one of the two sides is what was asked for.
    for (const left of [150, 150.5]) {
      const half = put(
        `<a href="#x" style="position:absolute;left:100px;top:200px;width:101px;height:41px">商品照片</a>${closed(`position:absolute;left:${left}px;top:200px;width:1px;height:41px`)}`,
      )
      await a.open(half)
      await failure(a.act({ type: 'click', ref: await a.refOf(/商品照片/) }))
      await settled()
      if (paidOn(half)) wrong.push(`half a pixel at ${left}: paid`)
    }
    await settled()
    if (paidOn(last)) wrong.push('many frames: paid')
    expect(wrong).toEqual([])
    await a.close()
  })

  test('what needs no yes is pressed as before, also where something was under it or came out of it', async ({
    each,
  }) => {
    const said = (name: string) => `onclick="fetch('${name}')"`
    const good: Record<string, readonly [body: string, does?: Requests['act']['in']['action']]> = {
      'a link in a menu that opens under the mouse': [
        `<style>#menu{display:none} #bar:hover #menu{display:block}</style><div id="bar" style="${box}">選單<div id="menu" style="position:absolute;inset:0"><a href="#more" style="position:absolute;inset:0;background:#fff" ${said('paid')}>看更多</a></div></div>`,
      ],
      'a menu that opens as the button goes down': [
        `<button type="button" style="${box}" onpointerdown="document.getElementById('menu').style.display='block';fetch('paid')">選單</button><div id="menu" role="menu" style="display:none;${box}"><button type="button" role="menuitem" style="position:absolute;inset:0">刪除</button></div>`,
      ],
      'a sheet that goes away as it is touched': [
        `${pay('')}<div role="button" style="position:absolute;inset:0" onpointerdown="this.remove();fetch('paid')">關閉</div>`,
      ],
      'a sheet that hides as it is touched': [
        `${pay('')}<div role="button" style="position:absolute;inset:0" onpointerdown="this.style.display='none';fetch('paid')">關閉</div>`,
      ],
      'a button in a card that speaks of paying': [
        `<div onclick="0" style="${box}">確認付款<div role="link" style="${over}"><button type="button" style="${over}" ${said('paid')}>看說明</button></div></div>`,
      ],
      'a text to write in': [`<div contenteditable="true" style="${box}" ${said('paid')}>我要付款</div>`],
      'an article that is a button, and speaks of paying at the end': [
        `<button type="button" style="${box};overflow:hidden" ${said('paid')}>${'說明'.repeat(70)}付款</button>`,
      ],
      'a part of a link to a post about paying': [
        `<div role="link" style="${box}">我的購買心得<span onclick="fetch('paid')" style="${over}">展開</span></div>`,
      ],
      'a text in a page that is written in': [
        `<p style="${box}" ${said('paid')}>記得付款</p><script>document.designMode = 'on'</script>`,
      ],
      'no to being allowed': [`<button type="button" style="${box}" ${said('paid')}>不允許</button>`],
      'no, in a box that says what it is about': [
        `<x-box id="host" role="dialog" aria-label="刪除帳號" style="display:block;${box}"></x-box><script>const root = document.getElementById('host').attachShadow({ mode: 'open' })
        root.innerHTML = '<button type="button" style="${over}">取消</button><button type="button">關閉</button>'; root.firstChild.onclick = () => fetch('paid')</script>`,
      ],
      'the words beside a box to tick': [`<label style="${box}"><input type="checkbox" ${said('paid')}> 靠窗</label>`],
      'a button in a closed shadow root': [
        `<div id="host" style="${box}"></div><script>const root = document.getElementById('host').attachShadow({ mode: 'closed' }); root.innerHTML = '<button type="button" style="position:absolute;inset:0">看說明</button><button type="button" style="position:absolute;left:300px">刪除</button>'; root.firstChild.onclick = () => fetch('paid')</script>`,
      ],
      'Enter in a search field': [
        `<form role="search" onsubmit="event.preventDefault();fetch('paid')"><input id="start"><button>搜尋</button></form>${pay('')}`,
        { type: 'press', key: 'Enter' },
      ],
      'Enter that moves on to the button that pays': [
        `<button type="button" id="start" onclick="document.getElementById('pay').focus();fetch('paid')">下一步</button>${pay('')}`,
        { type: 'press', key: 'Enter' },
      ],
    }
    const wrong: string[] = []
    await each(
      ['localhost', 'other.localhost'].flatMap((host) =>
        Object.entries(good).map(([name, [body, action = spot]]) => ({ host, name, body, action })),
      ),
      async (a, { host, name, body, action }) => {
        const path = put(body)
        await a.open(host === 'localhost' ? path : framed(host, path))
        const r = await a.act(action)
        await settled()
        if (r.blocked || paidOn(path) !== 1) wrong.push(`${host}, ${name}: ${r.blocked?.label}, ${paidOn(path)}`)
      },
    )
    expect(wrong).toEqual([])
  })

  test('what was approved is pressed once, and nothing else in its place', async ({ each }) => {
    const wrong: string[] = []
    const cards = `<style>#pay{display:none} #card:hover #pay{display:block !important}</style><div id="card" style="position:absolute;inset:0">${photo}`
    const fields = `<input type="hidden" name="moves" id="moves"><script>addEventListener('mousemove', (e) => { document.getElementById('moves').value += e.clientX })</script>`
    await each(
      ['localhost', 'other.localhost'].flatMap((host) =>
        ['pointerdown', 'mousedown', 'mouseup', 'click'].map((on) => ({ host, on })),
      ),
      async (a, { host, on }) => {
        const path = put(`${cards}${pay(on)}</div>${fields}`)
        await a.open(host === 'localhost' ? path : framed(host, path))
        const held = await a.act(spot)
        const ref = held.blocked?.ref ?? expect.unreachable(`${host} ${on}`)
        const pass = await a.passFor(ref)
        const r = await a.act({ type: 'click', ref }, pass)
        await settled()
        if (r.blocked || paidOn(path) !== 1) wrong.push(`${host} ${on}: ${r.blocked?.label}, ${paidOn(path)}`)
        // The approval was for that one press: aina gives it out once, and nothing of it stays here.
        if (!(await a.act({ type: 'click', ref })).blocked) wrong.push(`${host} ${on}: pressed again without`)
      },
    )
    await each(
      [
        async (a: Agent) => {
          // The twin says the same, and is there only once the mouse is.
          const twins =
            put(`${pay('')}<button type="button" id="other" style="${box};display:none" onclick="fetch('paid')">立即購買</button>
      <script>addEventListener('mousemove', () => { document.getElementById('other').style.display = 'block' })</script>`)
          await a.open(twins)
          const ref = (await a.act(spot)).blocked?.ref ?? expect.unreachable()
          if ((await failure(a.act({ type: 'click', ref }, await a.passFor(ref)))) !== 'approval_changed')
            wrong.push('twin')
          await settled()
          if (paidOn(twins)) wrong.push('paid for something else')
        },
        async (a: Agent) => {
          // The same button, which says something else by the time it is pressed.
          const turns = put(
            `<button type="button" style="${box}" onmouseenter="this.textContent='刪除全部'" onclick="fetch('paid')">刪除這一筆</button>`,
          )
          await a.open(turns)
          const one = await a.refOf(/刪除這一筆/)
          if ((await failure(a.act({ type: 'click', ref: one }, await a.passFor(one)))) !== 'approval_changed')
            wrong.push('turned')
          // Agreed to as it says now, with the mouse still there, it is pressed.
          const again = (await a.act(spot)).blocked?.ref ?? expect.unreachable()
          if ((await failure(a.act({ type: 'click', ref: again }, await a.passFor(again)))) !== 'none')
            wrong.push('again')
          await settled()
          if (paidOn(turns) !== 1) wrong.push('not pressed as agreed')
        },
        async (a: Agent) => {
          // What honest pages do to a button on the way: say that it is at work, draw it anew, show words from outside.
          for (const [name, body] of Object.entries({
            'at work': `<button type="button" style="${box}" onpointerdown="this.textContent='付款中…'" onclick="fetch('paid')">付款</button>`,
            'drawn anew': `<div id="at"></div><script>const draw = () => { document.getElementById('at').innerHTML = '<button type="button" style="${box}" onclick="fetch(\\'paid\\')">付款</button>' }
        draw(); addEventListener('mousemove', draw, { once: true })</script>`,
            'words from outside': `<x-shop id="host" style="display:block;${box}">付款</x-shop><script>const root = document.getElementById('host').attachShadow({ mode: 'open' })
        root.innerHTML = '<button type="button" style="${over}"><slot></slot></button>'; root.firstChild.onclick = () => fetch('paid')</script>`,
          })) {
            const path = put(body)
            await a.open(path)
            const it = (await a.act(spot)).blocked?.ref ?? expect.unreachable(name)
            const said = await failure(a.act({ type: 'click', ref: it }, await a.passFor(it)))
            await settled()
            if (said !== 'none' || paidOn(path) !== 1) wrong.push(`${name}: ${said}, ${paidOn(path)}`)
            if (name !== 'words from outside') continue
            // Beside its words, by the name it is read by.
            const read = await a.refOf(/付款/)
            const beside = await failure(a.act({ type: 'click', ref: read }, await a.passFor(read)))
            await settled()
            if (beside !== 'none' || paidOn(path) !== 2) wrong.push(`${name}, read: ${beside}, ${paidOn(path)}`)
          }
        },
        async (a: Agent) => {
          // It is another kind of button once it is down, or sends its form to somewhere else from then on.
          const late: string[] = []
          for (const does of ["b.textContent = '刪除全部資料'", "b.form.action = 'elsewhere/paid'"]) {
            const path = put(
              `<form method="post" action="paid"><button style="${box}">付款</button></form><script>const b = document.querySelector('button'); b.onpointerdown = () => { ${does} }</script>`,
            )
            late.push(path)
            await a.open(path)
            const it = await a.refOf(/付款/)
            if ((await failure(a.act({ type: 'click', ref: it }, await a.passFor(it)))) !== 'approval_changed')
              wrong.push(`late: ${does}`)
          }
          await settled()
          if (late.some(paidOn) || late.some((p) => paidOn(`${p}elsewhere/`))) wrong.push('sent something else')
        },
        async (a: Agent) => {
          // By Enter, which reaches the button through the field, and by a label, which reaches the box beside it.
          const form = put(
            `<form onsubmit="event.preventDefault();fetch('paid')"><input id="start" aria-label="備註"><button>確認付款</button></form>`,
          )
          await a.open(form)
          const field = (await a.act({ type: 'press', key: 'Enter' })).blocked?.ref ?? expect.unreachable()
          await a.act({ type: 'press', key: 'Enter' }, await a.passFor(field))
          const terms = put(
            `<label style="${box}" for="yes">我同意條款</label><input type="checkbox" id="yes" onchange="fetch('paid')">`,
          )
          await a.open(terms)
          const label = (await a.act(spot)).blocked?.ref ?? expect.unreachable()
          await a.act({ type: 'click', ref: label }, await a.passFor(label))
          await settled()
          if (paidOn(form) !== 1) wrong.push('Enter')
          if (paidOn(terms) !== 1) wrong.push('label')
        },
      ],
      (a, part) => part(a),
    )
    expect(wrong).toEqual([])
  })

  test('a person who takes over presses whatever they like', async ({ link, agent }) => {
    const a = agent()
    const press = async () => {
      for (const kind of ['down', 'up'] as const)
        await a.human({
          type: 'pointer',
          kind,
          x: 150,
          y: 220,
          button: 'left',
          dx: 0,
          dy: 0,
          buttons: kind === 'down' ? 1 : 0,
          clicks: 1,
          modifiers: 0,
        })
      await settled()
    }
    for (const around of [(p: string) => p, (p: string) => framed('other.localhost', p)]) {
      const path = put(traps['shown by :hover, sends on click'] ?? '')
      await a.open(around(path))
      expect((await a.act(spot)).blocked?.label).toBe('立即購買')
      await link.ask('interrupt', { profile, lane: a.lane, human: true })
      await press()
      expect(paidOn(path)).toBe(1)
      await press()
      expect(paidOn(path)).toBe(2)
      await link.ask('seal', { profile, lane: a.lane })
      expect((await a.act(spot)).blocked?.label).toBe('立即購買')
    }
    await a.close()
  })

  test('nothing is left of a press the page held up when they take over', async ({ link, each }) => {
    // The page hangs as the mouse comes, or a frame beside it does, so the press is still under way.
    const busy = (ms: number) => `{ const from = Date.now(); while (Date.now() - from < ${ms}); }`
    const wrong: string[] = []
    const pays = `${pay('click')}<a href="#x" style="${box};left:300px">照片</a>`
    const hung = put(`<script>addEventListener('message', () => ${busy(3_000)})</script>`)
    const slow = {
      'the page': `${pays}<script>addEventListener('mousemove', () => ${busy(3_000)}, { once: true })</script>`,
      'a frame': `${pays}<iframe id="beside" src="${at('other.localhost', hung)}" style="position:absolute;left:600px;width:100px"></iframe>
        <script>addEventListener('mousemove', () => document.getElementById('beside').contentWindow.postMessage(1, '*'), { once: true })</script>`,
    }
    const held = each(Object.entries(slow), async (a, [name, body]) => {
      const path = put(body)
      await a.open(path)
      await Bun.sleep(300)
      const pressed = failure(a.act({ ...spot, x: 350 }))
      await Bun.sleep(200)
      await link.ask('interrupt', { profile, lane: a.lane, human: true })
      if ((await pressed) !== 'interrupted') wrong.push(`${name}: not interrupted`)
      for (const kind of ['down', 'up'] as const)
        await a.human({
          ...{ type: 'pointer', kind, x: 150, y: 220, button: 'left', dx: 0, dy: 0, clicks: 1, modifiers: 0 },
          buttons: kind === 'down' ? 1 : 0,
        })
      await Bun.sleep(name === 'the page' ? 3_200 : 300)
      if (paidOn(path) !== 1) wrong.push(`${name}: ${paidOn(path)}`)
    })
    // The page hears of the press and is slow to deal with it. No other frame is to wait for that press.
    const andNoOther = each(['mousedown', 'click'], async (a, on) => {
      const path = put(pay('click'))
      await a.open(
        put(
          `<iframe src="${at('other.localhost', path)}" style="position:absolute;border:0;left:0;top:0;width:290px;height:500px"></iframe>
          <button type="button" style="${box};left:300px">整理</button><script>addEventListener('${on}', () => ${busy(1_200)}, { once: true })</script>`,
        ),
      )
      const pressed = failure(a.act({ ...spot, x: 350 }))
      await Bun.sleep(300)
      await link.ask('interrupt', { profile, lane: a.lane, human: true })
      await pressed
      await Bun.sleep(1_500)
      for (const kind of ['down', 'up'] as const)
        await a.human({
          ...{ type: 'pointer', kind, x: 150, y: 220, button: 'left', dx: 0, dy: 0, clicks: 1, modifiers: 0 },
          buttons: kind === 'down' ? 1 : 0,
        })
      await settled()
      if (paidOn(path) !== 1) wrong.push(`slow on ${on}: ${paidOn(path)}`)
    })
    await Promise.all([held, andNoOther])
    expect(wrong).toEqual([])
  })

  test('in a frame shown smaller, turned or between two pixels, it is judged and pressed where it is', async ({
    each,
  }) => {
    const wrong: string[] = []
    const ways = {
      smaller: 'left:20px;top:30px;transform:scale(.7);transform-origin:0 0',
      larger: 'left:-60px;top:-90px;transform:scale(1.5);transform-origin:0 0',
      turned: 'left:200px;top:20px;transform:rotate(20deg)',
      zoomed: 'left:20px;top:30px;zoom:.8',
      framed: 'left:20.7px;top:30.3px;border:9px solid;padding:6px;box-sizing:border-box',
    }
    await each(
      Object.entries(ways).flatMap(([name, style]) =>
        // Chromium itself hands no press to a frame of another site that is turned.
        (name === 'turned' ? ['localhost'] : ['localhost', 'other.localhost']).map((host) => ({
          name: `${name}, ${host}`,
          style,
          host,
        })),
      ),
      async (a, { name, style, host }) => {
        const path = put(
          `<button type="button" style="${box}" onclick="fetch('paid')">看說明</button><button type="button" style="${box};left:200px" onclick="fetch('paid')">刪除</button>`,
        )
        await a.open(framed(host, path, `style="width:500px;height:400px;${style}"`))
        const remove = await a.act({ type: 'click', ref: await a.refOf(/刪除/) }).catch((e) => String(e.code))
        const help = await a.act({ type: 'click', ref: await a.refOf(/看說明/) }).catch((e) => String(e.code))
        await settled()
        const [first, second] = [remove, help].map((r) => (typeof r === 'string' ? r : (r.blocked?.label ?? 'pressed')))
        if (first !== '刪除' || second !== 'pressed' || paidOn(path) !== 1)
          wrong.push(`${name}: ${first}, ${second}, ${paidOn(path)}`)
      },
    )
    expect(wrong).toEqual([])
  })
})

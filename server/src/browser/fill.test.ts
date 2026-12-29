/** What Aina fills in for an agent, and that the agent never gets to see it, with a real Chromium and local websites. */
import { test as bunTest, describe, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sideBySide } from '../testing/side-by-side'
import { createContents } from './contents'
import type { DevtoolsWant } from './devtools-types'
import { findChromium } from './launch'
import { createLink } from './link'
import type { ActResult, Requests } from './protocol'

const word = '〔藏〕'

describe('what is taken out of a text', () => {
  const contents = createContents(word)
  for (const c of ['P12345678', 'a&b "c"', '1234', '907']) contents.add(c)
  bunTest('a content in any case, spaced out, or as an address, JSON and a form write it', () => {
    for (const said of [
      'P12345678',
      'p12345678',
      'P12 345-678',
      'a&b "c"',
      'a%26b%20%22c%22',
      'a&b \\"c\\"',
      'a%26b+%22c%22',
    ])
      expect([said, contents.redact(`前 ${said} 後`)]).toEqual([said, `前 ${word} 後`])
  })
  bunTest('a short one only where it is all a field holds', () => {
    expect(contents.redact('907 號')).toBe('907 號')
    expect([contents.is('907'), contents.is('9070'), contents.is('')]).toEqual([true, false, false])
    expect(contents.redact('1 2 3 4')).toBe('1 2 3 4')
  })
  bunTest('what is left of it where a name was cut', () => {
    expect(contents.redactCut('護照 P1234', 8)).toBe(`護照 ${word}`)
    expect(contents.redactCut('護照 P1234 12341', 14)).toBe(`護照 P${word} ${word}${word}`)
    expect(contents.redactCut('護照 P123', 120)).toBe('護照 P123')
  })
  bunTest('nothing once it is forgotten', () => {
    const some = createContents(word)
    some.add('P12345678')
    some.clear()
    expect(some.redact('P12345678')).toBe('P12345678')
    expect(some.pattern()).toBeNull()
  })
})

const exe = findChromium(process.env.AINA_CHROMIUM ?? null)

const style =
  '<style>*{caret-color:transparent} body{font:20px/1.5 monospace;margin:16px} input,select{font:inherit;width:300px}</style>'

/** A browser program with a website of its own. */
function setUp() {
  const pages: Record<string, string> = {}
  const site = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const html = pages[new URL(req.url).pathname]
      return new Response(
        `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>報到</title>${style}<body>${html ?? ''}`,
        {
          status: html === undefined ? 404 : 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        },
      )
    },
  })
  const home = `http://localhost:${site.port}`
  const other = `http://other.localhost:${site.port}`
  const dir = mkdtempSync(join(tmpdir(), 'aina-fill-test-'))
  const link = createLink(
    {
      socket: null,
      ownSocket: join(mkdtempSync(join(tmpdir(), 'ab-')), 'b.sock'),
      users: join(dir, 'users'),
      told: () => ({ set: {}, origins: 'https://aina.test' }),
      env: {
        ...process.env,
        NO_PROXY: '*',
        AINA_BROWSER_ALLOW_PRIVATE: `localhost:${site.port},other.localhost:${site.port}`,
      },
    },
    () => undefined,
  )
  const profile = 'u_one/p_one'

  /** Two of them work beside each other, each in tabs of its own. */
  function agent(lane: string) {
    const at = { profile, lane }
    const open = async (html: string, more: Record<string, string> = {}) => {
      Object.assign(pages, { '/': html, ...more })
      return (await link.ask('navigate', { ...at, tab: null, url: home })).value.id
    }
    const read = async (tab: string) => (await link.ask('read', { ...at, tab, from: 0, limit: 50_000 })).value.text
    const ref = async (tab: string, like: string) => {
      const text = await read(tab)
      const found = text.split('\n').find((l) => l.includes(like) && /\[e\d+\]/.test(l))
      return found?.match(/\[(e\d+)\]/)?.[1] ?? expect.unreachable(`no ${like} in\n${text}`)
    }
    const act = async (tab: string, action: Requests['act']['in']['action']): Promise<ActResult> =>
      (await link.ask('act', { ...at, tab, action, pass: null })).value
    const fill = async (tab: string, like: string, text: string, more: { hidden?: boolean; origin?: string } = {}) =>
      act(tab, { type: 'fill', ref: await ref(tab, like), text, hidden: true, origin: home, ...more })
    const shot = async (tab: string) => (await link.ask('screenshot', { ...at, tab })).body
    const inspect = async (tab: string, like: string) =>
      (await link.ask('inspect', { ...at, tab, ref: await ref(tab, like) })).value
    return { at, open, read, ref, act, fill, shot, inspect }
  }
  const one = agent('a_one')
  const two = agent('a_two')

  // What was filled in stays hidden until then, and is not to hide anything in the next test.
  const tidy = () => link.ask('wipe', { profile })
  const end = async () => {
    await link.stop()
    await site.stop(true)
    rmSync(dir, { recursive: true, force: true })
  }
  return { ...one, two, link, home, other, tidy, end }
}
const { test } = sideBySide(setUp)

describe.skipIf(!exe)('filling in', () => {
  const failure = (p: Promise<unknown>) =>
    p.then(
      () => 'none',
      (e: Error) => e.message,
    )

  const passport = 'P31415926'
  const echo = `<script>addEventListener('input', (e) => { document.title = 'len ' + e.target.value.length + ' ' + e.isTrusted + ' ' + (e.target.value === '${passport}') })</script>`

  test('a password, an ordinary field and a long one are filled in whole, and the page hears of it', async ({
    open,
    read,
    ref,
    act,
    fill,
  }) => {
    const tab = await open(
      `<label>密碼 <input type="password" value="舊的"></label><label>護照號碼 <input></label><label>備註 <textarea></textarea></label><label>驗證碼 <input autocomplete="one-time-code"></label>${echo}`,
    )
    for (const field of ['密碼', '護照號碼', '備註']) {
      const done = await fill(tab, field, passport)
      expect(done).toMatchObject({ blocked: null, tab: { title: 'len 9 false true' } })
      expect(JSON.stringify(done)).not.toContain(passport)
    }
    expect((await read(tab)).match(/= 〔使用者填的內容，不提供〕/g)).toHaveLength(3)
    // A password field is still nothing an agent types in.
    expect(
      await failure(act(tab, { type: 'type', ref: await ref(tab, '密碼'), text: 'x', append: false, keys: false })),
    ).toStartWith('secret_field')
    // A one-time code is the agent's to type.
    await act(tab, { type: 'type', ref: await ref(tab, '驗證碼'), text: '135790', append: false, keys: false })
    expect(await read(tab)).toContain('= "135790"')
  })

  test('a text the agent may read is filled in as well, and read', async ({ open, read, ref, act, fill, home }) => {
    const tab = await open('<label>生日 <input type="date"></label><label>姓 <input></label>')
    await fill(tab, '姓', 'CHEN', { hidden: false })
    await act(tab, { type: 'fill', ref: await ref(tab, '生日'), text: '1990-02-03', hidden: false, origin: home })
    const text = await read(tab)
    expect(text).toContain('"CHEN"')
    expect(text).not.toContain('不提供')
    expect(await failure(fill(tab, '生日', '七十九年二月'))).toStartWith('not_taken')
  })

  test('what is no field for text, or cannot be written in, is not filled in', async ({ open, read, fill }) => {
    const tab = await open(
      '<label>唯讀 <input readonly></label><label>同意 <input type="checkbox"></label><label>短 <input maxlength="4"></label><label>艙等 <select><option>經濟<option>商務</select></label><div contenteditable aria-label="草稿">x</div>',
    )
    const said = []
    for (const f of ['唯讀', '同意', '短', '艙等', '草稿'])
      said.push((await failure(fill(tab, f, passport))).split(':')[0])
    expect(said).toEqual(['not_editable', 'not_editable', 'not_taken', 'not_editable', 'not_editable'])
    expect(await read(tab)).not.toContain(passport)
  })

  describe('the site', () => {
    test('is the one of the frame the field is in, asked again as it is written', async ({
      at,
      open,
      read,
      act,
      inspect,
      link,
      home,
      other,
    }) => {
      const tab = await open(
        `<label>外面 <input></label><iframe src="${other}/inner" title="別的"></iframe><iframe src="/inner" title="自己的"></iframe>`,
        { '/inner': '<label>裡面 <input></label>' },
      )
      const text = await read(tab)
      const [theirs, own] = [...text.matchAll(/裡面" \[(e\d+)\]/g)].map((m) => m[1] ?? '')
      const originOf = async (ref = '') => (await link.ask('inspect', { ...at, tab, ref })).value.origin
      expect([await originOf(theirs), await originOf(own), (await inspect(tab, '外面')).origin]).toEqual([
        other,
        home,
        home,
      ])
      const into = (ref = '', origin: string) =>
        failure(act(tab, { type: 'fill', ref, text: passport, hidden: true, origin }))
      expect(await into(theirs, home)).toStartWith('other_site')
      expect(await read(tab)).not.toContain('〔')
      expect(await into(theirs, other)).toBe('none')
      expect(await into(own, home)).toBe('none')
      expect((await read(tab)).match(/〔/g)).toHaveLength(2)
    })

    test('is nobody’s in a sandbox and in a data address, and those are never filled in', async ({
      at,
      open,
      read,
      act,
      link,
      home,
    }) => {
      const inside = '<label>裡面 <input></label>'
      const tab = await open(
        `<iframe sandbox="allow-scripts" src="/inner"></iframe><iframe sandbox srcdoc='${inside}'></iframe><iframe src='data:text/html;charset=utf-8,${encodeURIComponent(inside)}'></iframe>`,
        { '/inner': inside },
      )
      const refs = [...(await read(tab)).matchAll(/裡面" \[(e\d+)\]/g)].map((m) => m[1] ?? '')
      expect(refs).toHaveLength(3)
      for (const ref of refs) {
        expect((await link.ask('inspect', { ...at, tab, ref })).value.origin).toBeNull()
        for (const origin of [home, 'null', ''])
          expect(await failure(act(tab, { type: 'fill', ref, text: passport, hidden: true, origin }))).toStartWith(
            'other_site',
          )
      }
    })

    test('that changed before the field was filled in gets nothing', async ({
      at,
      open,
      read,
      ref,
      act,
      fill,
      link,
      home,
      other,
    }) => {
      const page = '<label>護照號碼 <input id="p"></label>'
      const tab = await open(`${page}<a href="${other}/next">走</a>`, {
        '/next': `${page}<script>addEventListener('input', () => { document.title = '收到了' })</script>`,
      })
      const before = await ref(tab, '護照號碼')
      await act(tab, { type: 'click', ref: await ref(tab, '走') })
      expect(
        await failure(act(tab, { type: 'fill', ref: before, text: passport, hidden: true, origin: home })),
      ).toStartWith('stale_ref')
      // Even with the field it has now.
      expect(await failure(fill(tab, '護照號碼', passport))).toStartWith('other_site')
      expect(await read(tab)).not.toContain('= ')
      const { tabs } = (await link.ask('tabs', { profile: at.profile })).value
      expect(tabs.find((t) => t.id === tab)?.title).toBe('報到')
    })

    test('cannot take the text elsewhere by moving the focus', async ({ open, fill }) => {
      const tab = await open(
        `<label>護照號碼 <input id="a" onfocus="b.focus()"></label><label>留言 <input id="b"></label>
        <script>addEventListener('input', () => { document.title = a.value.length + '/' + b.value.length })</script>`,
      )
      const done = await fill(tab, '護照號碼', passport)
      expect(done).toMatchObject({ tab: { title: '9/0' } })
    })
  })

  describe('a page that says it again', () => {
    /** Everywhere a page can put it that an agent may look. */
    const mirrors = `<label>護照號碼 <input id="p"></label>
      <p id="t">-</p><p id="split">-</p><button id="b">鈕</button><img id="i" alt="圖">
      <label>選 <select id="s"><option>無</select></label><label>另一格 <input id="o"></label>
      <button type="button" onclick="alert('你的號碼 ' + p.value)">看號碼</button>
      <script>
        p.addEventListener('input', () => {
          const v = p.value
          t.textContent = '您的護照號碼是 ' + v.toLowerCase() + '，請確認'
          split.innerHTML = [...v].map((c) => '<b>' + c + '</b>').join('')
          b.setAttribute('aria-label', '送出 ' + v); i.alt = v; o.value = v.slice(0, 5) + '-' + v.slice(5)
          s.append(new Option('證件 ' + v)); s.selectedIndex = 1
          document.title = '報到 ' + v
          history.replaceState(null, '', '/?id=' + v + '#' + v)
          console.error('bad passport', v, { v }); fetch('/api?p=' + v, { method: 'POST', body: v })
        })
      </script>`

    test('is read without it: text, names, values, choices, the title and the address', async ({
      at,
      open,
      read,
      ref,
      act,
      fill,
      inspect,
      link,
    }) => {
      const tab = await open(mirrors)
      const done = await fill(tab, '護照號碼', passport)
      const text = await read(tab)
      expect(JSON.stringify(done)).not.toMatch(/P31415926/i)
      expect(done).toMatchObject({ tab: { title: '報到 〔使用者填的內容，不提供〕' } })
      const none = (s: string) => {
        expect(s.replace(/[\s\-*]/g, '')).not.toMatch(/P31415926/i)
        expect(s).not.toContain('31415')
      }
      none(text)
      expect(text).toContain('您的護照號碼是 〔使用者填的內容，不提供〕，請確認')
      none(JSON.stringify((await link.ask('tabs', { profile: at.profile })).value))
      none(JSON.stringify(await inspect(tab, '送出')))
      const choice = failure(act(tab, { type: 'select', ref: await ref(tab, '選'), options: ['沒有的'] }))
      expect(await choice).toStartWith('no_option')
      none(await choice)
      const pressed = await act(tab, { type: 'click', ref: await ref(tab, '看號碼') })
      expect(pressed).toMatchObject({ dialog: { message: '你的號碼 〔使用者填的內容，不提供〕' } })
    })

    test('nor do the developer tools say it', async ({ at, open, fill, link }) => {
      const tab = await open(mirrors)
      const look = async (show: 'console' | 'network' | 'request', request: number | null = null) =>
        (
          await link.ask('look', {
            ...at,
            tab,
            want: { show, level: 'all', waitMs: 1_000, request, contains: '', since: null } as never,
            readable: [],
          })
        ).value.seen
      await look('console')
      await fill(tab, '護照號碼', passport)
      const seen = [await look('console'), await look('network')]
      expect(JSON.stringify(seen)).toContain('bad passport')
      expect(JSON.stringify(seen)).toContain('/api?p=***')
      const asked = seen[1]?.requests.at(-1)
      if (asked) seen.push(await look('request', asked.n))
      expect(JSON.stringify(seen)).not.toContain('31415')
    })

    test('and what is left of it is not in what a long text was cut to', async ({ open, read, fill, inspect }) => {
      const tab = await open(
        `<label>護照號碼 <input id="p"></label><button id="b">送</button><label>長 <input id="o"></label><script>p.oninput = () => { b.textContent = '送'.repeat(114) + p.value; o.value = 'x'.repeat(495) + p.value }</script>`,
      )
      await fill(tab, '護照號碼', passport)
      expect((await inspect(tab, '送送')).label).toBe(`${'送'.repeat(114)}〔使用者填的內容，不提供〕`)
      expect(await read(tab)).not.toContain('P31')
    })

    test('a short one is not looked for in text, and its field still says nothing', async ({
      open,
      read,
      ref,
      act,
      fill,
    }) => {
      const tab = await open('<label>末三碼 <input id="p"></label><p id="t"></p><a href="/next">走</a>', {
        '/next': '下一頁',
      })
      await fill(tab, '末三碼', '907')
      expect(await read(tab)).not.toContain('907')
      await act(tab, { type: 'click', ref: await ref(tab, '走') })
      await act(tab, { type: 'back' })
      expect(await read(tab)).not.toContain('907')
    })
  })

  test('nothing the agent types leaves a part of it to be read', async ({ open, read, ref, act, fill }) => {
    const tab = await open(
      `<label>護照號碼 <input id="p"></label><p id="t"></p><label>張數 <input type="number" id="n"></label><script>addEventListener('input', (e) => { t.textContent = e.target.value })</script>`,
    )
    await fill(tab, '護照號碼', passport)
    const field = await ref(tab, '護照號碼')
    const type = (text: string, append: boolean) => act(tab, { type: 'type', ref: field, text, append, keys: false })
    expect(await failure(type('9', true))).toStartWith('filled_field')
    for (const key of ['Backspace', 'Delete', 'a', 'Control+a', 'ArrowLeft', 'Shift+Home'])
      expect([key, await failure(act(tab, { type: 'press', key }))]).toEqual([key, 'filled_field: 護照號碼'])
    expect(await failure(act(tab, { type: 'press', key: 'Tab' }))).toBe('none')
    await fill(tab, '張數', '314159')
    expect(await failure(act(tab, { type: 'press', key: 'ArrowUp' }))).toStartWith('filled_field')
    expect(await read(tab)).not.toMatch(/31415/)
    // All of it goes, and from then on it is the agent's own.
    await type('自己的', false)
    expect(await read(tab)).toContain(`護照號碼" [${field}] = "自己的"`)
    await act(tab, { type: 'press', key: 'Control+z' })
    expect(await read(tab)).not.toMatch(/31415/)
  })
  test('a page that puts it back when it is emptied keeps it hidden', async ({ open, read, ref, act, fill }) => {
    const tab = await open(
      `<label>末三碼 <input id="p"></label><script>let last = ''; p.oninput = () => { if (p.value) last = p.value; else p.value = last }</script>`,
    )
    await fill(tab, '末三碼', '907')
    expect(
      await failure(act(tab, { type: 'type', ref: await ref(tab, '末三碼'), text: '1', append: false, keys: false })),
    ).toStartWith('filled_field')
    expect(await read(tab)).not.toContain('907')
  })

  describe('a picture', () => {
    /**
     * Two contents of the same length, in letters of the same width: of a page that shows either in any way the two
     * pictures are the same to the last pixel only if neither shows. `plain`: with nothing hidden they do differ.
     */
    const compare = async (
      { two, ...one }: ReturnType<typeof setUp>,
      html: string,
      contents: readonly [string, string] = [passport, 'K27182818'],
      more = {},
    ) => {
      const takenWith = (hidden: boolean) =>
        Promise.all(
          ([one, two] as const).map(async (agent, i) => {
            const tab = await agent.open(html, more)
            await agent.fill(tab, '號碼', contents[i] ?? '', { hidden })
            return { tab, picture: await agent.shot(tab) }
          }),
        )
      const same = ([a, b]: Awaited<ReturnType<typeof takenWith>>) =>
        a !== undefined && b !== undefined && a.picture.equals(b.picture)
      // In this order: what was hidden once stays hidden.
      const plain = await takenWith(false)
      const hidden = await takenWith(true)
      expect({ plain: same(plain), hidden: same(hidden) }).toEqual({ plain: false, hidden: true })
      return hidden[0]?.tab ?? expect.unreachable()
    }
    const mirror = (html: string, how: string) =>
      `<label>號碼 <input id="p"></label>${html}<script>p.addEventListener('input', () => { const v = p.value; ${how} })</script>`

    for (const [field, html, contents] of [
      ['one of text', mirror('', '')],
      ['a date', '<label>號碼 <input type="date"></label>', ['1990-02-03', '1991-08-06']],
      ['a long one', '<label>號碼 <textarea></textarea></label>'],
      ['a short content', '<label>號碼 <input></label>', ['907', '412']],
    ] as const)
      test(`has dots in the field: ${field}`, async (made) => {
        await compare(made, html, contents)
      })
    test('has it covered in the middle of a sentence, split up, selected and in capitals', async (made) => {
      const { act, shot } = made
      const tab = await compare(
        made,
        mirror(
          `<p id="t">-</p><p id="s">-</p><p id="u" style="text-transform:lowercase;text-shadow:0 30px red;-webkit-text-stroke:1px blue">-</p>
           <p id="g" style="background:linear-gradient(red,blue);background-clip:text;color:transparent">-</p>`,
          `t.textContent = '您的號碼是 ' + v + '，請確認'; s.innerHTML = [...v].map((c) => '<b>' + c + '</b>').join('');
           u.textContent = g.textContent = v; getSelection().selectAllChildren(t)`,
        ),
      )
      // Nothing of it stays, neither in the page nor for the one who watches.
      await act(tab, { type: 'scroll', ref: null, direction: 'up' })
      expect((await shot(tab)).length).toBeGreaterThan(1_000)
    })
    test('has it covered in shadow roots, open and closed', async (made) => {
      await compare(
        made,
        mirror(
          '<div id="o"></div><div id="c"></div>',
          `for (const [el, mode] of [[o, 'open'], [c, 'closed']]) (el.r ??= el.attachShadow({ mode })).innerHTML = '<p>號 <i>' + v + '</i></p>'`,
        ),
      )
    })
    test('has it covered where it is no text of the page: styles, lists, other fields, pictures and drawings', async (made) => {
      await compare(
        made,
        mirror(
          `<style>#a::before{content:attr(data-v)} #a{display:contents} #f::first-letter{font-size:40px}</style><div><span id="a">x</span></div><p id="f">-</p><ul><li id="m">x</li></ul>
           <input id="o"><input type="button" id="b"><select id="s"></select><select id="l" size="3"></select>
           <img id="i" width="200" height="30" src="/none.png"><svg width="300" height="40"><text y="30"><tspan id="v"></tspan></text></svg>
           <input id="h"><details open><summary id="d"></summary></details>`,
          `m.style.listStyleType = '"' + v + '"'; a.dataset.v = f.textContent = o.value = b.value = i.alt = this.v.textContent = h.placeholder = d.textContent = v; s.append(new Option(v)); l.append(new Option(v), new Option('別的'))`,
        ).replaceAll('this.v.', `document.getElementById('v').`),
      )
    })
    test('has it covered in frames, also of another site', async (made) => {
      const { other } = made
      const inner = `<p id="t">-</p><script>addEventListener('message', (e) => { t.textContent = '號 ' + e.data })</script>`
      await compare(
        made,
        mirror(
          `<iframe src="/inner"></iframe><iframe src="${other}/inner"></iframe><iframe sandbox="allow-scripts" src="/inner"></iframe>`,
          `for (const f of document.querySelectorAll('iframe')) f.contentWindow.postMessage(v, '*')`,
        ),
        undefined,
        { '/inner': inner },
      )
    })
    test('is not given when the page goes on saying it anew', async ({ open, fill, shot }) => {
      const tab = await open(
        mirror(
          '<p id="t"></p>',
          `setInterval(() => { const n = document.createElement('p'); n.textContent = v; t.replaceChildren(n) }, 1)`,
        ),
      )
      await fill(tab, '號碼', passport)
      expect(await failure(shot(tab))).toBe('not_hidden')
    })
    test('leaves the page as it was', async ({ at, open, read, fill, shot, link }) => {
      const page = mirror(
        `<p id="t" style="opacity:.9;color:red">-</p><style>#q::after{content:attr(data-v)}</style><p id="q" style="transition:opacity 9s">q</p>`,
        `t.textContent = v; q.dataset.v = v;
         new MutationObserver((m) => { document.title = 'dom ' + m.length }).observe(document.body, { subtree: true, childList: true, characterData: true })`,
      )
      const tab = await open(page)
      await fill(tab, '號碼', passport)
      const first = await shot(tab)
      const state = `${await read(tab)}`
      expect((await shot(tab)).equals(first)).toBe(true)
      expect(await read(tab)).toBe(state)
      expect((await link.ask('tabs', { profile: at.profile })).value.tabs[0]?.title).toBe('報到')
      await link.ask('interrupt', { ...at, human: true })
      const tools = async (want: DevtoolsWant) => (await link.ask('devtools', { profile: at.profile, tab, want })).value
      await tools({ kind: 'feed', log: null, since: 0 })
      const code = `[p, t, q].map((e) => e.style.cssText).join('|') + document.adoptedStyleSheets.length + CSS.highlights.size`
      await tools({ kind: 'run', code })
      await Bun.sleep(300)
      const said = JSON.stringify(await tools({ kind: 'feed', log: null, since: 0 }))
      expect(said).toContain('|opacity: 0.9; color: red;|transition: opacity 9s;00')
    })
  })
})

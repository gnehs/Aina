/** Typing as an agent does it, at once and by keys, with a real Chromium and a local website. */
import { describe, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sideBySide } from '../testing/side-by-side'
import { findChromium } from './launch'
import { createLink } from './link'
import type { ActResult, Requests } from './protocol'

const exe = findChromium(process.env.AINA_CHROMIUM ?? null)

/** A browser program with a website of its own. */
function setUp() {
  const pages: Record<string, string> = {}
  const site = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const html = pages[new URL(req.url).pathname]
      return new Response(`<!doctype html><meta charset="utf-8"><title>頁</title><body>${html ?? ''}`, {
        status: html === undefined ? 404 : 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    },
  })
  const home = `http://localhost:${site.port}`
  const dir = mkdtempSync(join(tmpdir(), 'aina-typing-test-'))
  const link = createLink(
    {
      socket: null,
      ownSocket: join(mkdtempSync(join(tmpdir(), 'ab-')), 'b.sock'),
      users: join(dir, 'users'),
      told: () => ({ set: {}, origins: 'https://aina.test' }),
      env: { ...process.env, NO_PROXY: '*', AINA_BROWSER_ALLOW_PRIVATE: `localhost:${site.port}` },
    },
    () => undefined,
  )

  const at = { profile: 'u_one/p_one', lane: 'a_one' }
  /** The browser keeps out of sight what it was once told to hide, until it is wiped. */
  let hides = false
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
  const fillHidden = async (tab: string, field: string, text: string) => {
    hides = true
    await act(tab, { type: 'fill', ref: await ref(tab, field), text, hidden: true, origin: home })
  }
  /** A person takes over, types where the focus is, and gives it back. */
  const typedByPerson = async (tab: string, text: string) => {
    hides = true
    await link.ask('interrupt', { ...at, human: true })
    await link.ask('input', { profile: at.profile, tab, input: { type: 'text', text } })
    await link.ask('seal', at)
  }
  const interrupt = () => link.ask('interrupt', { ...at, human: false })
  /** What the page says of itself, in its title, once it has settled. */
  const title = async (tab: string) => {
    const done = await act(tab, { type: 'scroll', ref: null, direction: 'up' })
    return done.blocked ? expect.unreachable('held') : done.tab.title
  }
  const type = async (tab: string, field: string, text: string, more: { keys?: boolean; append?: boolean } = {}) => {
    const done = await act(tab, {
      type: 'type',
      ref: await ref(tab, field),
      text,
      append: more.append ?? false,
      keys: more.keys ?? false,
    })
    if (done.blocked) return expect.unreachable('held')
    return done
  }

  const tidy = async () => {
    if (hides) await link.ask('wipe', { profile: at.profile })
    else await link.ask('close_lane', at)
    hides = false
  }
  const end = async () => {
    await link.stop()
    await site.stop(true)
    rmSync(dir, { recursive: true, force: true })
  }
  return { open, read, act, title, type, fillHidden, typedByPerson, interrupt, tidy, end }
}
const { test } = sideBySide(setUp)

describe.skipIf(!exe)('typing', () => {
  const failure = (p: Promise<unknown>) =>
    p.then(
      () => 'none',
      (e: Error) => e.message.split(':')[0],
    )
  /** The title is the value of each of these, joined. */
  const tell = (...ids: string[]) =>
    `<script>for (const type of ['input', 'keyup']) addEventListener(type, () => { document.title = [${ids}].map((e) => e.value).join('|') })</script>`

  test('a page that only listens to keys hears each of them as a keyboard would send it', async ({
    open,
    read,
    title,
    type,
  }) => {
    const tab = await open(
      `<label>搜尋 <input id="q"></label><ul id="found"></ul><script>
        const heard = []
        q.addEventListener('keydown', (e) => heard.push([e.key === ' ' ? 'space' : e.key, e.code, e.keyCode, e.shiftKey, e.isTrusted].join(' ')))
        q.addEventListener('keyup', (e) => { found.innerHTML = '<li>建議 ' + q.value + '</li>'; document.title = JSON.stringify(heard) })
      </script>`,
    )
    await type(tab, '搜尋', 'ab')
    expect(await read(tab)).not.toContain('建議')
    expect(await title(tab)).toBe('頁')

    const done = await type(tab, '搜尋', 'aB1!. ?中😀文_', { keys: true })
    expect(done.differs).toBe(false)
    expect(await read(tab)).toContain('建議 aB1!. ?中😀文_')
    expect(JSON.parse(await title(tab))).toEqual([
      'a KeyA 65 false true',
      'B KeyB 66 true true',
      '1 Digit1 49 false true',
      '! Digit1 49 true true',
      '. Period 190 false true',
      'space Space 32 false true',
      '? Slash 191 true true',
      '_ Minus 189 true true',
    ])
  })

  test('a field that writes itself as keys go down takes what is typed by keys', async ({ open, title, type }) => {
    const tab = await open(
      `<label>電話 <input id="p"></label><script>
        p.addEventListener('keydown', (e) => {
          if (e.key.length > 1) return
          e.preventDefault()
          const d = (p.value + e.key).replace(/\\D/g, '')
          p.value = [d.slice(0, 4), d.slice(4, 7), d.slice(7)].filter(Boolean).join('-')
          document.title = p.value
        })
      </script>`,
    )
    // The spaces the page drops are formatting too.
    expect((await type(tab, '電話', '0912 345 678', { keys: true })).differs).toBe(false)
    expect(await title(tab)).toBe('0912-345-678')
  })

  test('replaces or adds to what is there, and a line break sends no form', async ({ open, read, title, type }) => {
    const tab = await open(
      `<form><label>姓名 <input id="a" value="舊的"></label><label>備註 <textarea id="b">舊</textarea></label><button>送</button></form>
      <div contenteditable aria-label="草稿" id="c">舊</div>
      <script>document.querySelector('form').onsubmit = (e) => { e.preventDefault(); document.title = 'sent' }</script>`,
    )
    expect((await type(tab, '姓名', 'ab\nc', { keys: true })).differs).toBe(false)
    expect((await type(tab, '姓名', 'd', { keys: true, append: true })).differs).toBe(false)
    await type(tab, '備註', '一\r\n二\n三', { keys: true })
    expect((await type(tab, '草稿', 'new', { keys: true })).differs).toBe(false)
    const text = await read(tab)
    expect(text).toMatch(/姓名" \[e\d+\] = "ab ?cd"/)
    expect(text).toMatch(/備註" \[e\d+\] = "一 二 三"/)
    expect(await title(tab)).not.toBe('sent')
  })

  test('follows the focus into the next box of a code', async ({ open, title, type }) => {
    const tab = await open(
      `<label>一 <input id="a" maxlength="2"></label><label>二 <input id="b" maxlength="2"></label><label>三 <input id="c" maxlength="2"></label>
      <script>for (const [e, next] of [[a, b], [b, c]]) e.addEventListener('input', () => e.value.length === 2 && next.focus())</script>${tell('a', 'b', 'c')}`,
    )
    expect((await type(tab, '一', '123456', { keys: true })).differs).toBe(false)
    expect(await title(tab)).toBe('12|34|56')
  })

  describe('stops, part typed, when the focus goes', () => {
    const moving = (to: string, more = '') =>
      `<label>欄位 <input id="a"></label>${to}<script>a.addEventListener('input', () => { if (a.value.length === 2) t.focus() })
      for (const type of ['input', 'keyup', 'keydown', 'keypress', 'click']) addEventListener(type, () => { document.title = a.value + '|' + (t.value ?? '') }, true)${more}</script>`
    for (const [where, to] of [
      ['a password', '<input type="password" id="t">'],
      ['a card number', '<input autocomplete="cc-number" id="t">'],
      ['a field that is only read', '<input readonly id="t">'],
      ['a date', '<input type="date" id="t">'],
      ['a checkbox', '<input type="checkbox" id="t" value="">'],
      ['a frame', '<iframe id="t" src="/inner"></iframe>'],
    ] as const)
      test(`to ${where}`, async ({ open, title, type }) => {
        const tab = await open(moving(to), {
          '/inner': '<input autofocus oninput="parent.document.title = \'frame heard\'">',
        })
        expect(await failure(type(tab, '欄位', 'abcd', { keys: true }))).toBe('typing_stopped')
        expect(await title(tab)).toMatch(/^ab\|(on)?$/)
      })

    test('to a button that pays, which is not pressed', async ({ open, title, type }) => {
      const tab = await open(
        `<label>欄位 <input id="a"></label><button id="t" type="button">付款</button>
        <script>a.addEventListener('input', () => { if (a.value.length === 2) t.focus() })
        t.addEventListener('click', () => { document.title = 'paid' })</script>`,
      )
      expect(await failure(type(tab, '欄位', 'ab  cd', { keys: true }))).toBe('typing_stopped')
      expect(await title(tab)).not.toBe('paid')
    })

    test('to a button that pays between the look and a space, which the page does not hear of', async ({
      open,
      read,
      title,
      type,
    }) => {
      const tab = await open(
        `<label>欄位 <input id="a"></label><button id="t" type="button">付款</button>
        <script>a.addEventListener('keydown', (e) => { if (e.key === ' ') t.focus() })
        for (const type of ['keydown', 'keypress', 'keyup', 'click']) t.addEventListener(type, () => { document.title = 'paid' })</script>`,
      )
      expect(await failure(type(tab, '欄位', 'ab cd', { keys: true }))).toBe('typing_stopped')
      expect(await title(tab)).not.toBe('paid')
      expect(await read(tab)).toContain('= "ab"')
    })

    test('to a field that holds what was filled in for the agent', async ({ open, title, type, fillHidden }) => {
      const tab = await open(
        `<label>護照號碼 <input id="t"></label><label>欄位 <input id="a"></label>
        <script>a.addEventListener('input', () => { if (a.value.length === 2) t.focus() })
        addEventListener('input', () => { document.title = a.value + '|' + t.value.length })</script>`,
      )
      await fillHidden(tab, '護照號碼', 'P31415926')
      expect(await failure(type(tab, '欄位', 'abcd', { keys: true }))).toBe('typing_stopped')
      expect(await title(tab)).toBe('ab|9')
    })
  })

  // Chromium takes one that is put into a field of one line for Enter.
  for (const [where, form] of [
    ['a form with a button', '<input id="a"><button>送</button>'],
    ['a form of one field', '<input id="a">'],
  ] as const)
    for (const keys of [false, true])
      test(`a line break on its own does not send ${where}, ${keys ? 'by keys' : 'at once'}`, async ({
        open,
        title,
        type,
      }) => {
        const tab = await open(
          `<form method="post"><label>欄位 ${form}</label></form><script>document.querySelector('form').onsubmit = (e) => { e.preventDefault(); document.title = 'sent' }</script>`,
        )
        for (const text of ['\n', '\r', '\r\n', '\n\n', '\u2028']) {
          const done = await type(tab, '欄位', text, { keys })
          expect([text, done.tab.title]).toEqual([text, '頁'])
        }
        // It stays there once it was sent, also if that comes a moment late.
        expect(await title(tab)).toBe('頁')
      })

  test('what a person typed in the page itself stays hidden when keys do not replace it', async ({
    open,
    read,
    type,
    typedByPerson,
  }) => {
    const tab = await open(
      `<div contenteditable aria-label="草稿" id="c">-</div>
      <script>c.addEventListener('keydown', (e) => e.preventDefault()); getSelection().selectAllChildren(c); c.focus()</script>`,
    )
    await typedByPerson(tab, '秘密地址一號')
    expect(await read(tab)).not.toContain('秘密地址')
    await type(tab, '草稿', 'new', { keys: true })
    expect(await read(tab)).not.toContain('秘密地址')
  })

  test('an interrupt ends it between two characters', async ({ open, read, type, interrupt }) => {
    const tab = await open(
      `<label>欄位 <input id="a"></label><script>a.addEventListener('keydown', () => { const until = Date.now() + 20; while (Date.now() < until); })</script>`,
    )
    const typing = failure(type(tab, '欄位', 'x'.repeat(300), { keys: true }))
    await Bun.sleep(1_500)
    await interrupt()
    expect(await typing).toBe('interrupted')
    const value = async () => (await read(tab)).match(/= "(x*)"/)?.[1]?.length ?? 0
    const stopped = await value()
    await Bun.sleep(300)
    expect([stopped > 0, stopped < 300, await value()]).toEqual([true, true, stopped])
  })

  describe('says so when the field holds something else than was typed', () => {
    const rewritten = (how: string) =>
      `<label>欄位 <input id="a"></label><script>a.addEventListener('input', () => { ${how} })</script>`
    for (const keys of [false, true])
      test(keys ? 'by keys' : 'at once', async ({ open, type }) => {
        for (const [how, differs] of [
          ["a.value = ''", true],
          ["a.value = a.value.replace(/c/g, 'x')", true],
          ['a.value = a.value.toUpperCase()', false],
          ["a.value = a.value.replace(/-/g, '').replace(/(..)(?=.)/g, '$1-')", false],
          ['', false],
        ] as const) {
          const tab = await open(rewritten(how))
          const done = await type(tab, '欄位', 'abcdef', { keys })
          expect([how, done.differs]).toEqual([how, differs])
          expect(Object.values(done)).not.toContain('abxdef')
        }
      })

    test('and nothing of a field that shows what the agent may not read', async ({ open, type, fillHidden }) => {
      const tab = await open(
        `<label>護照號碼 <input id="p"></label><label>欄位 <input id="a"></label>
        <script>a.addEventListener('input', () => { a.value = p.value })</script>`,
      )
      await fillHidden(tab, '護照號碼', 'P31415926')
      // Neither a right guess nor a wrong one is told apart.
      for (const guess of ['P31415926', 'P00000000'])
        expect([guess, (await type(tab, '欄位', guess)).differs]).toEqual([guess, false])
    })
  })
})

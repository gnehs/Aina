import { afterEach, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { issueLink, loginPolicy } from '../auth/logins'
import type { UserId } from '../core/ids'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'

afterEach(cleanupTempDirs)

const site = 'http://aina.test'

/** A browser: keeps the login cookie and sends the site's own Origin, like fetch() from the web app. */
function browser(w: World, opts: { origins?: string[] } = {}) {
  const app = w.aina.http(opts.origins ? { origins: opts.origins } : {})
  let cookie: string | null = null
  const send = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (cookie && !headers.has('cookie')) headers.set('cookie', cookie)
    const res = await app.request(`${site}${path}`, { ...init, headers })
    const set = res.headers.get('set-cookie')?.match(/aina_login=([^;]*)/)?.[1]
    if (set !== undefined) cookie = set ? `aina_login=${set}` : null
    return res
  }
  return {
    app,
    get cookie() {
      return cookie
    },
    set cookie(v: string | null) {
      cookie = v
    },
    open: (path: string) => send(path),
    action: (name: string, input: unknown = {}, headers: Record<string, string> = { origin: site }) =>
      send(`/api/actions/${name}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(input),
      }),
  }
}

const linkFor = (w: World, userId: UserId, now?: Date) =>
  `/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId }, now)}`

test('a login link gives a cookie that calls actions; without it the caller is not logged in', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const b = browser(w)
  const redeemed = await b.open(linkFor(w, ann.id))
  expect(redeemed.status).toBe(303)
  expect(redeemed.headers.get('location')).toBe('/')
  const setCookie = redeemed.headers.get('set-cookie') ?? ''
  expect(setCookie).toContain('HttpOnly')
  expect(setCookie).toContain('SameSite=Lax')
  expect(setCookie).not.toContain('Domain')
  expect(setCookie).not.toContain('Secure')

  const me = await b.action('account.me')
  expect(me.status).toBe(200)
  expect(await me.json()).toEqual({
    ok: true,
    value: { username: 'ann', displayName: '小安', isAdmin: false, timezone: 'UTC' },
  })
  const anonymous = await b.action('account.me', {}, { origin: site, cookie: '' })
  expect(anonymous.status).toBe(401)
  w.close()
})

test('the cookie is Secure when the browser came over HTTPS', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const res = await w.aina.http().request(`https://aina.test${linkFor(w, ann.id)}`)
  expect(res.headers.get('set-cookie')).toContain('Secure')
  w.close()
})

test('a used, an expired and an unknown link answer with the same bytes', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const b = browser(w)
  const once = linkFor(w, ann.id)
  expect((await b.open(once)).status).toBe(303)
  const expired = linkFor(w, ann.id, new Date(Date.now() - loginPolicy.linkMs - 1000))

  const answers = await Promise.all(
    [once, expired, '/auth/login/nope', '/auth/setup/nope'].map(async (path) => {
      const res = await browser(w).open(path)
      return { status: res.status, type: res.headers.get('content-type'), body: await res.text() }
    }),
  )
  expect(answers[0]?.status).toBe(404)
  for (const a of answers) expect(a).toEqual(answers[0] ?? a)
  w.close()
})

test('disabling an account ends its existing cookie on the next request', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const b = browser(w)
  await b.open(linkFor(w, ann.id))
  expect((await b.action('projects.list')).status).toBe(200)
  w.aina.aina.disableUser(ann.id)
  const after = await b.action('projects.list')
  expect(after.status).toBe(401)
  expect(b.cookie).toBeNull()
  w.close()
})

test('a cookie write from another origin is refused; a Bearer request is not checked for Origin', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const b = browser(w)
  await b.open(linkFor(w, ann.id))

  const app = { origin: 'http://app1.aina.test' }
  const evil = await b.action('projects.create', { name: '偷建' }, app)
  expect(evil.status).toBe(403)
  expect(await evil.json()).toMatchObject({ ok: false, error: { code: 'bad_origin' } })
  expect((await b.action('projects.create', { name: '偷建' }, {})).status).toBe(403)
  expect((await b.action('projects.create', { name: '旅行' })).status).toBe(200)

  const configured = browser(w, { origins: ['https://aina.example'] })
  configured.cookie = b.cookie
  expect((await configured.action('projects.list')).status).toBe(403)
  expect((await configured.action('projects.list', {}, { origin: 'https://aina.example' })).status).toBe(200)

  const agent = w.agent(ann, 'Rakazo', { canCreateProjects: true })
  const bearer = await b.app.request(`${site}/api/actions/projects.list`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${w.agentToken(agent)}`,
      origin: 'http://evil.test',
      'content-type': 'application/json',
    },
    body: '{}',
  })
  expect(bearer.status).toBe(200)
  w.close()
})

test('logout ends this cookie; logging out other devices ends the rest and keeps this one', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const [laptop, phone, tablet] = [browser(w), browser(w), browser(w)]
  for (const b of [laptop, phone, tablet]) await b.open(linkFor(w, ann.id))

  const listed = (await (await laptop.action('account.list_logins')).json()) as {
    value: { logins: { current: boolean }[] }
  }
  expect(listed.value.logins.filter((l) => l.current)).toHaveLength(1)

  expect(await (await laptop.action('account.logout_others')).json()).toMatchObject({
    ok: true,
    value: { ended: 3 },
  })
  expect((await laptop.action('projects.list')).status).toBe(200)
  expect((await phone.action('projects.list')).status).toBe(401)
  expect((await tablet.action('projects.list')).status).toBe(401)

  expect((await laptop.action('account.logout')).status).toBe(200)
  const stale = laptop.cookie
  const after = await laptop.action('projects.list', {}, { origin: site, cookie: stale ?? '' })
  expect(after.status).toBe(401)
  w.close()
})

test('a fresh folder makes a setup link; it creates one admin and no second one', async () => {
  const w = createWorld()
  const [first, second] = [w.aina.setupLink(), w.aina.setupLink()]
  if (!first || !second) throw new Error('a fresh folder must give setup links')
  const b = browser(w)
  const form = await b.open(new URL(first).pathname)
  expect(form.status).toBe(200)
  expect(await form.text()).toContain('name="username"')

  const submit = (path: string, fields: Record<string, string>) =>
    b.app.request(`${site}${path}`, { method: 'POST', body: new URLSearchParams(fields) })
  const bad = await submit(new URL(first).pathname, { username: '小安', displayName: '小安' })
  expect(bad.status).toBe(422)

  const ok = await submit(new URL(first).pathname, { username: 'Ann', displayName: '小安', timezone: 'Asia/Taipei' })
  expect(ok.status).toBe(303)
  b.cookie = `aina_login=${ok.headers.get('set-cookie')?.match(/aina_login=([^;]*)/)?.[1]}`
  expect(await (await b.action('account.me')).json()).toEqual({
    ok: true,
    value: { username: 'ann', displayName: '小安', isAdmin: true, timezone: 'Asia/Taipei' },
  })
  const notes = (await (await b.action('projects.list')).json()) as { value: { projects: { flavor: string }[] } }
  expect(notes.value.projects.map((p) => p.flavor)).toEqual(['notes'])

  expect((await b.open(new URL(second).pathname)).status).toBe(404)
  expect((await submit(new URL(second).pathname, { username: 'bob', displayName: 'Bob' })).status).toBe(404)
  expect(w.aina.aina.userCount()).toBe(1)
  expect(w.aina.setupLink()).toBeNull()
  w.close()
})

test('aina.db holds no login or link secret in the clear', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const b = browser(w)
  const link = issueLink(w.aina.aina, { purpose: 'login', userId: ann.id })
  const unused = issueLink(w.aina.aina, { purpose: 'login', userId: ann.id })
  const setup = issueLink(w.aina.aina, { purpose: 'setup' })
  await b.open(`/auth/login/${link}`)
  const cookie = b.cookie?.replace('aina_login=', '') ?? ''
  expect(cookie.length).toBeGreaterThan(20)
  const secrets = [link, unused, setup, cookie]

  const rows = w.aina.aina.db
    .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
    .map((t) => JSON.stringify(w.aina.aina.db.all(`SELECT * FROM "${t.name}"`)))
    .join('\n')
  w.close()
  const files = readdirSync(w.dir)
    .filter((f) => f.startsWith('aina.db'))
    .map((f) => readFileSync(join(w.dir, f)).toString('latin1'))
  for (const s of secrets) {
    expect(rows.includes(s)).toBe(false)
    for (const f of files) expect(f.includes(s)).toBe(false)
  }
})

import { afterEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { issueLink, loginPolicy } from '../auth/logins'
import type { UserId } from '../core/ids'
import { browser, site } from '../testing/browser'
import { pushService } from '../testing/push'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'

afterEach(cleanupTempDirs)

const linkFor = (w: World, userId: UserId, now?: Date) =>
  `/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId }, now)}`

test('a login link gives a cookie that calls actions; without it the caller is not logged in', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const b = browser(w)
  expect(await (await b.open(linkFor(w, ann.id))).text()).toContain('method="post"')
  const redeemed = await b.redeem(linkFor(w, ann.id))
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
    value: {
      id: ann.id,
      username: 'ann',
      canLogIn: false,
      displayName: '小安',
      isAdmin: false,
      language: null,
      timezone: 'UTC',
      notice: null,
    },
  })
  const anonymous = await b.action('account.me', {}, { origin: site, cookie: '' })
  expect(anonymous.status).toBe(401)
  w.close()
})

test('a page of one person does nothing in the name of another who logged in since, and keeps their login', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('小明')
  const { id: p } = await w.ok<{ id: string }>(bob.session, 'projects.create', { name: '小明的專案' })
  const b = browser(w)
  await b.redeem(linkFor(w, bob.id))
  const as = (id: string) => ({ origin: site, 'x-aina-user': id })
  const rename = { projectId: p, name: '小安的分頁改的' }

  const refused = await b.action('projects.rename', rename, as(ann.id))
  expect([refused.status, await refused.json()]).toMatchObject([401, { error: { code: 'unauthenticated' } }])
  expect(refused.headers.get('set-cookie')).toBeNull()

  expect((await b.action('projects.rename', { ...rename, name: '小明改的' }, as(bob.id))).status).toBe(200)
  expect(await (await b.action('projects.list')).text()).toContain('小明改的')
  w.close()
})

test('the cookie is Secure when the browser came over HTTPS', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const res = await w.aina.http({ origins: ['https://aina.test'] }).request(`https://aina.test${linkFor(w, ann.id)}`, {
    method: 'POST',
    headers: { origin: 'https://aina.test' },
  })
  expect(res.headers.get('set-cookie')).toContain('Secure')
  w.close()
})

test('with an HTTPS and an HTTP address, the cookie is Secure exactly when the browser used HTTPS', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const app = w.aina.http({ origins: ['https://aina.example', 'http://192.168.1.5:3000'] })
  const redeem = (origin: string) =>
    app.request(`${origin}${linkFor(w, ann.id)}`, { method: 'POST', headers: { origin } })
  const overHttp = await redeem('http://192.168.1.5:3000')
  expect(overHttp.status).toBe(303)
  expect(overHttp.headers.get('set-cookie')).not.toContain('Secure')
  const overHttps = await redeem('https://aina.example')
  expect(overHttps.status).toBe(303)
  expect(overHttps.headers.get('set-cookie')).toContain('Secure')
  w.close()
})

test('a used, an expired and an unknown link answer with the same bytes', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const b = browser(w)
  const once = linkFor(w, ann.id)
  expect((await b.redeem(once)).status).toBe(303)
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
  await b.redeem(linkFor(w, ann.id))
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
  await b.redeem(linkFor(w, ann.id))

  const app = { origin: 'http://app1.aina.test' }
  const evil = await b.action('projects.create', { name: '偷建' }, app)
  expect(evil.status).toBe(403)
  expect(await evil.json()).toMatchObject({ ok: false, error: { code: 'bad_origin' } })
  expect((await b.action('projects.create', { name: '偷建' }, {})).status).toBe(403)
  expect((await b.action('projects.create', { name: '旅行' })).status).toBe(200)

  const configured = browser(w, { origins: ['https://aina.example'] })
  configured.cookie = b.cookie
  expect((await configured.action('projects.list', {}, { origin: site })).status).toBe(403)
  expect((await configured.action('projects.list')).status).toBe(200)
  // Over HTTPS only the name no neighbouring host can set is read: an app's page could plant the other one.
  const planted = { origin: 'https://aina.example', cookie: b.cookie ?? '' }
  expect((await configured.action('projects.list', {}, planted)).status).toBe(401)

  const agent = w.agent(ann, 'Rakazo')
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
  for (const b of [laptop, phone, tablet]) await b.redeem(linkFor(w, ann.id))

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

test('one device is logged out by itself, and nobody can end the login of someone else', async () => {
  const w = createWorld()
  const [ann, bob] = [w.user('小安'), w.user('阿寶')]
  const [laptop, phone, other] = [browser(w), browser(w), browser(w)]
  for (const b of [laptop, phone]) await b.redeem(linkFor(w, ann.id))
  await other.redeem(linkFor(w, bob.id))
  const loginOf = async (b: typeof phone) => {
    const { value } = (await (await b.action('account.list_logins')).json()) as {
      value: { logins: { id: string; current: boolean }[] }
    }
    return value.logins.find((l) => l.current)?.id
  }
  const ids = { phone: await loginOf(phone), other: await loginOf(other) }
  expect((await laptop.action('account.end_login', { loginId: ids.other })).status).toBe(404)
  expect((await other.action('projects.list')).status).toBe(200)

  expect((await laptop.action('account.end_login', { loginId: ids.phone })).status).toBe(200)
  expect((await phone.action('projects.list')).status).toBe(401)
  expect((await laptop.action('projects.list')).status).toBe(200)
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
    b.app.request(`${site}${path}`, { method: 'POST', headers: { origin: site }, body: new URLSearchParams(fields) })
  const bad = await submit(new URL(first).pathname, { username: '小安', displayName: '小安' })
  expect(bad.status).toBe(422)

  const ok = await submit(new URL(first).pathname, { username: 'Ann', displayName: '小安', timezone: 'Asia/Taipei' })
  expect(ok.status).toBe(303)
  b.cookie = `aina_login=${ok.headers.get('set-cookie')?.match(/aina_login=([^;]*)/)?.[1]}`
  expect(await (await b.action('account.me')).json()).toEqual({
    ok: true,
    value: {
      id: expect.any(String),
      username: 'ann',
      canLogIn: false,
      displayName: '小安',
      isAdmin: true,
      timezone: 'Asia/Taipei',
      language: null,
      notice: null,
    },
  })
  expect(await (await b.action('projects.list')).json()).toEqual({ ok: true, value: { projects: [], sections: [] } })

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
  await b.redeem(`/auth/login/${link}`)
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

describe('a browser that logs in while it is logged in (docs/decisions/72)', () => {
  const https = 'https://aina.example.com'
  function phone() {
    const w = createWorld(undefined, { origins: [https] })
    const [ann, bob] = [w.user('小安'), w.user('小明')]
    const b = browser(w, { origins: [https] })
    const push = pushService()
    return {
      ...{ w, ann, bob, b, push },
      devices: () => [ann, bob].map((u) => w.aina.aina.push.devicesOf(u.id).length),
      logins: () => [ann, bob].map((u) => w.aina.aina.loginsOf(u.id).length),
      subscribe: async (s = push.browser()) => {
        expect((await b.action('account.push_subscribe', s)).status).toBe(200)
        return s
      },
    }
  }

  test('as someone else gets no more of the first one’s notifications, whose login goes on', async () => {
    const x = phone()
    await x.b.redeem(linkFor(x.w, x.ann.id))
    await x.subscribe()
    expect(x.devices()).toEqual([1, 0])
    const before = x.logins()
    await x.b.redeem(linkFor(x.w, x.bob.id))
    expect(x.devices()).toEqual([0, 0])
    expect(x.logins()).toEqual([before[0] ?? 0, (before[1] ?? 0) + 1])
    x.w.close()
  })

  test('as the same person goes on being told, as one device', async () => {
    const x = phone()
    await x.b.redeem(linkFor(x.w, x.ann.id))
    const { endpoint } = await x.subscribe()
    await x.b.redeem(linkFor(x.w, x.ann.id))
    expect(x.w.aina.aina.push.devicesOf(x.ann.id).map((d) => d.endpoint)).toEqual([endpoint])
    const settings = await (await x.b.action('account.push_settings')).json()
    expect(settings).toMatchObject({ value: { devices: [{ current: true }] } })
    x.w.close()
  })

  test('has one address for messages, which is of one login', async () => {
    const x = phone()
    await x.b.redeem(linkFor(x.w, x.ann.id))
    const s = await x.subscribe()
    // Without the cookie of the login before, which is what clearing the site's data leaves.
    x.b.forgetLogin()
    await x.b.redeem(linkFor(x.w, x.bob.id))
    expect(x.devices()).toEqual([1, 0])
    await x.subscribe(s)
    expect(x.devices()).toEqual([0, 1])
    x.w.close()
  })
})

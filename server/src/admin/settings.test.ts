import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { settingIds, settingRow } from '../core/settings'
import { text } from '../core/text'
import { hour, setup, stopServices, webhook } from '../testing/automation'
import { type Browser, browser, site } from '../testing/browser'
import { type Idp, startIdp } from '../testing/idp'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

type Row = { id: string; value: string; from: string; otherwise: string; min: number | null; max: number | null }
type Listed = { problems: string[]; settings: Row[]; here: { origin: string; address: string | null; known: boolean } }
type Updated = { saved: boolean; warnings: { id: string; text: string }[]; now: Listed | null }
type Reply<T> = { ok: boolean; value: T; error?: { code: string; issues?: { path: string; message: string }[] } }

const worlds: World[] = []
let warn: ReturnType<typeof spyOn<Console, 'warn'>>
beforeEach(() => {
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  for (const w of worlds.splice(0)) w.close()
  stopServices()
  warn.mockRestore()
  cleanupTempDirs()
})
const world = (...args: Parameters<typeof createWorld>) => {
  const w = createWorld(...args)
  worlds.push(w)
  return w
}

/** An admin at the web page, with a password so that they can always come back in. */
async function admin(w: World, opts: Parameters<typeof browser>[1] = {}) {
  const ann = w.user('小安', { admin: true, username: 'ann' })
  w.aina.aina.setPasswordHash(ann.id, 'not-a-hash')
  const page = browser(w, opts)
  page.cookie = `aina_login=${w.login(ann.id)}`
  const call = async <T>(name: string, input: unknown = {}) =>
    (await (await page.action(name, input)).json()) as Reply<T>
  const update = (changes: Record<string, string | null>, more: object = {}) =>
    call<Updated>('admin.update_server_settings', { changes, ...more })
  const listed = async () => (await call<Listed>('admin.server_settings')).value
  const row = async (id: string) => (await listed()).settings.find((s) => s.id === id)
  return { ann, page, call, update, listed, row }
}

describe('who may', () => {
  test('only an admin, in person: to everyone else the settings do not exist', async () => {
    const w = world()
    const { ann } = await admin(w)
    const bob = w.user('小白')
    const project = await w.createProject(ann)
    const agent = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project, role: 'develop' }] }))
    const asked: [string, unknown][] = [
      ['admin.server_settings', {}],
      ['admin.update_server_settings', { changes: { 'files.max_mb': '1' } }],
      ['admin.preview_proxies', { value: '1' }],
      ['admin.test_sso', { changes: { 'sso.issuer': 'https://id.example', 'sso.client_id': 'x' } }],
      ['admin.sso_draft', { draft: 'x' }],
      ['admin.setting_changes', {}],
    ]
    const nothing = await w.invoke(bob.session, 'projects.get', { projectId: w.unknownProjectId() })
    for (const [name, input] of asked) {
      for (const session of [bob.session, agent]) {
        expect([name, await w.invoke(session, name, input)]).toEqual([name, nothing])
      }
    }
    const mcp = await w.mcp(agent)
    expect((await mcp.tools()).filter((t) => /setting|sso|prox/.test(t))).toEqual([])
    await mcp.close()
    expect(w.aina.settings.now('files.max_mb').from).toBe('default')
  })

  test('no app a person has open can ask for them', async () => {
    const w = world()
    for (const name of ['admin.server_settings', 'admin.update_server_settings', 'admin.test_sso'])
      expect(w.aina.registry.byName(name)).not.toHaveProperty('app')
  })

  test('each change is written down with who and what, a secret without its content', async () => {
    const w = world(undefined, { origins: [site] })
    const { update, call } = await admin(w)
    await update({ 'files.max_mb': '100' })
    await update({ 'files.max_mb': null, 'sso.client_secret': 'test-only-secret-1' })
    await update({ 'sso.client_secret': 'test-only-secret-2' })
    await update({ 'sso.client_secret': '' })
    const { value } = await call<{ changes: { label: string; what: string; by: string }[] }>('admin.setting_changes')
    expect(value.changes.map((c) => [c.by, c.label, c.what])).toEqual([
      ['小安', 'Client secret', '清除了'],
      ['小安', 'Client secret', '更換了'],
      ['小安', 'Client secret', '更換了'],
      ['小安', '單一檔案', '從「100 MB」改回環境變數或預設'],
      ['小安', '單一檔案', '從「2048 MB」改成「100 MB」'],
    ])
    const everything = JSON.stringify(value) + JSON.stringify(w.aina.aina.settings.changes(100))
    expect(everything).not.toContain('test-only-secret')
  })
})

describe('which value counts', () => {
  test('stored before the environment before the default, at once, and back again', async () => {
    const w = world(undefined, { env: { AINA_MAX_FILE_MB: '500' } })
    const { update, row } = await admin(w)
    expect(await row('files.max_mb')).toMatchObject({ value: '500', from: 'env', otherwise: '500 MB' })
    expect(await row('files.project_mb')).toMatchObject({ value: '51200', from: 'default' })
    expect((await update({ 'files.max_mb': '0700' })).value.saved).toBe(true)
    expect(await row('files.max_mb')).toMatchObject({ value: '700', from: 'stored', otherwise: '500 MB' })
    expect(w.aina.settings.value('files.max_mb')).toBe(700)
    await update({ 'files.max_mb': null })
    expect(await row('files.max_mb')).toMatchObject({ value: '500', from: 'env' })
    // The environment is not copied: another start with another environment is another value.
    expect(w.aina.aina.settings.stored().has('files.max_mb')).toBe(false)
  })

  test('out of range, not a value at all, or not a setting is refused and changes nothing', async () => {
    const w = world(undefined, { origins: [site] })
    const { update } = await admin(w)
    for (const [id, bad] of [
      ['files.max_mb', '0'],
      ['files.max_mb', '1e3'],
      ['files.max_mb', '99999999'],
      ['browser.max', '1.5'],
      ['browser.gpu', 'yes'],
      ['browser.on', 'maybe'],
      ['network.dns', 'dns.example'],
      ['network.timezone', 'Asia/Nowhere'],
      ['origins', 'aina.example'],
      ['origins', `${site}/path`],
      ['trusted_proxies', 'nginx'],
      ['sso.issuer', 'https://user:pass@id.example'],
      ['sso.name', ''],
      ['terminal.minutes', '90'],
    ] as const) {
      const r = await update({ [id]: bad, 'files.project_mb': '60000' })
      expect([id, bad, r.error?.code, r.error?.issues?.[0]?.path]).toEqual([id, bad, 'invalid', id])
    }
    expect((await update({ 'no.such': '1' })).error?.code).toBe('not_found')
    expect(w.aina.aina.settings.changes(10)).toEqual([])
  })

  test('a stored value that is no longer good gives way to the last one that was, and it is said', async () => {
    const dir = tempDir('aina-settings')
    const before = createWorld(dir)
    const { update } = await admin(before)
    await update({ 'files.max_mb': '100' })
    await update({ 'files.max_mb': '200' })
    before.aina.aina.settings.save('files.max_mb', 'garbage')
    before.aina.aina.settings.save('browser.max', '-3')
    before.close()

    const w = world(dir, { env: { AINA_BROWSER_MAX: '7' } })
    expect(w.aina.settings.value('files.max_mb')).toBe(200)
    expect(w.aina.settings.value('browser.max')).toBe(7)
    expect(warn.mock.calls.flat().join('\n')).toContain(text.settings.items['files.max_mb'].label)
    const again = browser(w)
    const [ann] = w.aina.aina.users()
    again.cookie = `aina_login=${w.login(ann?.id ?? ('' as never))}`
    const { value } = (await (await again.action('admin.server_settings')).json()) as Reply<Listed>
    expect(value.problems).toHaveLength(2)
  })

  test('nothing stored in any setting keeps the server from starting', () => {
    const dir = tempDir('aina-settings')
    const before = createWorld(dir)
    for (const id of settingIds) before.aina.aina.settings.save(id, '\u0000nonsense')
    before.close()
    const w = world(dir)
    for (const id of settingIds) {
      if (id === 'sso.client_secret') continue
      expect([id, w.aina.settings.now(id).text]).toEqual([id, w.aina.settings.underneath(id).text])
    }
  })

  test('every range, choice and default of the table fits its own rules', () => {
    for (const id of settingIds) {
      const { type, default: usual } = settingRow(id)
      expect([id, type.read(usual)]).toEqual([id, expect.objectContaining({ text: usual })])
    }
  })
})

describe('not locking anyone out', () => {
  const here = 'https://aina.example'
  const at = { origins: [here, 'https://new.example'] }
  const cookieAt = async (w: World) => {
    const a = await admin(w, at)
    return a
  }

  test('the addresses must keep the one the admin is using', async () => {
    const w = world(undefined, { origins: [here] })
    const { update, listed } = await cookieAt(w)
    expect((await listed()).here.origin).toBe(here)
    for (const bad of ['https://new.example', '']) {
      const r = await update({ origins: bad })
      expect(r.error?.issues?.[0]?.message).toContain(here)
    }
    expect((await update({ origins: `https://new.example, ${here}/` })).value.saved).toBe(true)
    expect(w.aina.siteUrl()).toBe('https://new.example')
  })

  test('automations reach no address Aina was just given, and their webhooks carry it', async () => {
    // This machine stands for one inside the network, which an admin may open to automations.
    const x = await setup({ outbound: { allowPrivate: [], mayOpen: () => true, resolve: async () => ['127.0.0.1'] } })
    worlds.push(x.w)
    const page = browser(x.w, { origins: ['http://localhost:3000'] })
    page.cookie = `aina_login=${x.w.login(x.ann.id)}`
    const { port } = x.service
    const use = { browser: false, terminal: false, automation: true }
    await x.w.ok(x.ann.session, 'admin.open_address', { host: 'svc.example.com', ports: [port], ...use })
    await x.w.ok(x.ann.session, 'admin.open_address', { host: 'other.example.com', ports: [port], ...use })
    const source = { kind: 'cron', cron: '0 * * * *', timezone: 'Asia/Taipei' }
    const saved = await Promise.all(
      ['svc.example.com', 'other.example.com'].map((host) =>
        x.save(x.ann.session, { name: host, source, action: x.call('/in', { url: x.url('/in', host) }) }),
      ),
    )
    const hook = await x.save(x.ann.session, { name: '收信', source: webhook, action: x.call() })
    await x.pass(hour)
    expect(x.service.received).toHaveLength(2)

    const moved = `http://svc.example.com:${port}`
    const done = await page.action('admin.update_server_settings', {
      changes: { origins: `${moved},http://localhost:3000` },
    })
    expect(await done.json()).toMatchObject({ ok: true, value: { saved: true } })
    await x.pass(hour)
    // By its name, and by where that name leads.
    for (const t of saved) {
      expect((await x.runs(t.id))[0]).toMatchObject({ state: 'failed', problem: { code: 'address_never' } })
    }
    expect(x.service.received).toHaveLength(2)
    const { url } = (await x.act(x.ann.session, 'address', { triggerId: hook.id, renew: false })) as { url: string }
    expect(url).toStartWith(`${moved}/hooks/${hook.id}/`)
    expect((await x.post(url, '{}')).status).toBe(200)
  })

  test('a new address answers at once, and one taken off no longer does', async () => {
    const w = world(undefined, { origins: [here] })
    const { update } = await cookieAt(w)
    const app = w.aina.http()
    const ask = async (origin: string) => (await app.request(`${origin}/auth/methods`)).status
    expect([await ask(here), await ask('https://new.example')]).toEqual([200, 403])
    await update({ origins: `${here},https://new.example` })
    expect([await ask(here), await ask('https://new.example')]).toEqual([200, 200])
    await update({ origins: null })
    expect([await ask(here), await ask('https://new.example')]).toEqual([200, 403])
  })

  test('moving where passkeys belong says how many stop working, and an admin with nothing else is stopped', async () => {
    const w = world(undefined, { origins: [here] })
    const { ann, update } = await cookieAt(w)
    const key = (user: TestUser) =>
      w.aina.aina.insertPasskey({
        ...{ userId: user.id, name: '筆電', credentialId: `c-${user.id}`, publicKey: 'x', counter: 0 },
        ...{ transports: [], deviceType: 'singleDevice', backedUp: false, at: new Date().toISOString() },
      })
    key(ann)
    const bob = w.user('小白')
    key(bob)
    const moved = { origins: `https://new.example,${here}` }
    const asked = await update(moved)
    expect(asked.value.saved).toBe(false)
    expect(asked.value.warnings.map((x) => x.id)).toEqual(['passkeys', 'withoutWayIn'])
    expect(asked.value.warnings[0]?.text).toContain('aina.example')
    expect(asked.value.warnings[1]?.text).toContain('小白')
    expect(w.aina.settings.value('origins')).toEqual([here])
    // Agreeing to one of them is not agreeing to both.
    expect((await update(moved, { accept: ['passkeys'] })).value.saved).toBe(false)
    expect((await update(moved, { accept: ['passkeys', 'withoutWayIn'] })).value.saved).toBe(true)

    await update({ origins: null }, { accept: ['passkeys', 'withoutWayIn'] })
    w.aina.aina.setSetting('password_login', 'off')
    const refused = await update(moved, { accept: ['passkeys', 'withoutWayIn'] })
    expect(refused.error?.issues?.[0]?.message).toBe(text.settings.problems.lockedOut)
  })

  test('behind a proxy, the page shows whose address a choice would see, and an unknown one has to be agreed to', async () => {
    const w = world(undefined, { origins: [here] })
    const forwarded = { ...at, ip: '172.18.0.2', headers: { 'x-forwarded-for': '203.0.113.9' } }
    const { call, update } = await admin(w, forwarded)
    const see = async (value: string) => (await call('admin.preview_proxies', { value })).value
    expect(await see('')).toEqual({ known: false, address: '172.18.0.2' })
    expect(await see('1')).toEqual({ known: true, address: '203.0.113.9' })
    expect(await see('172.18.0.0/16')).toEqual({ known: true, address: '203.0.113.9' })
    // Two proxies where there is one: whoever sends the header would choose their own address.
    expect(await see('2')).toEqual({ known: false, address: '172.18.0.2' })
    expect((await update({ trusted_proxies: '2' })).value.warnings.map((x) => x.id)).toEqual(['proxiesUnknown'])
    expect((await update({ trusted_proxies: '1' })).value.saved).toBe(true)
  })
})

describe('SSO', () => {
  let idp: Idp
  beforeEach(async () => {
    idp = await startIdp()
  })
  afterEach(() => idp.stop())

  const settingsOf = (over: Record<string, string> = {}) => {
    const c = idp.config()
    return {
      'sso.issuer': c.issuer,
      'sso.client_id': c.clientId,
      'sso.client_secret': c.clientSecret ?? '',
      'sso.name': 'Pocket ID',
      ...over,
    }
  }
  const setUp = async () => {
    const w = world(undefined, { origins: [site] })
    return { w, ...(await admin(w)) }
  }
  const follow = async (page: Browser, url: string) => {
    const res = await fetch(url, { redirect: 'manual' })
    const back = await page.open((res.headers.get('location') ?? '').slice(site.length))
    return back.headers.get('location') ?? ''
  }
  const start = async (page: Browser, body: object) =>
    (await (await page.postJson('/auth/sso/start', body)).json()) as { ok: boolean; url?: string }

  test('set on the page it works at once, and the secret is never in an answer again', async () => {
    const { w, update, page, row } = await setUp()
    expect(await start(page, { purpose: 'login', timezone: 'UTC' })).toMatchObject({ ok: false })
    const saved = await update(settingsOf())
    expect(saved.value.saved).toBe(true)
    expect(JSON.stringify(saved)).not.toContain(idp.clientSecret)
    expect(await row('sso.client_secret')).toMatchObject({ value: 'set', from: 'stored' })
    // Neither in the file that is backed up.
    expect(JSON.stringify([...w.aina.aina.settings.stored()])).not.toContain(idp.clientSecret)
    expect((await start(page, { purpose: 'login', timezone: 'UTC' })).url).toStartWith(idp.issuer)
  })

  test('settings the identity service does not know are not saved, and it is said which', async () => {
    const { w, update, call } = await setUp()
    const problemOf = async (over: Record<string, string>) => {
      const r = await update(settingsOf(over))
      return [r.error?.issues?.[0]?.path, r.error?.issues?.[0]?.message]
    }
    const { problems } = text.settings
    expect(await problemOf({ 'sso.issuer': 'http://127.0.0.1:1' })).toEqual([
      'sso.issuer',
      problems.ssoIssuer.unreachable,
    ])
    expect(await problemOf({ 'sso.client_secret': 'wrong' })).toEqual(['sso.client_id', problems.ssoRejected])
    expect(await problemOf({ 'sso.client_id': 'wrong' })).toEqual(['sso.client_id', problems.ssoRejected])
    expect(await problemOf({ 'sso.client_id': '' })).toEqual(['sso.client_id', problems.clientId])
    expect(w.aina.settings.value('sso.issuer')).toBeNull()
    const tested = await call<{ ok: boolean; draft: string | null; message: string }>('admin.test_sso', {
      changes: settingsOf({ 'sso.client_secret': 'wrong' }),
    })
    expect(tested.value).toMatchObject({ ok: false, draft: null, message: problems.ssoRejected })
  })

  test('a stored secret does not go to another identity service, neither on saving nor on testing', async () => {
    const { update, call } = await setUp()
    await update(settingsOf())
    const other = await startIdp()
    try {
      const changes = { 'sso.issuer': other.issuer }
      for (const r of [await update(changes), await call('admin.test_sso', { changes })]) {
        expect(r.error?.issues?.[0]).toEqual({
          path: 'sso.client_secret',
          message: text.settings.problems.secretForNewIssuer,
        })
      }
      expect(other.requests.filter((r) => r.startsWith('POST'))).toHaveLength(0)
    } finally {
      await other.stop()
    }
  })

  test('the environment’s secret stays with the environment’s identity service', async () => {
    const { issuer, clientId, clientSecret } = idp.config()
    const w = world(undefined, {
      env: {
        ...{ AINA_ORIGIN: site, AINA_OIDC_ISSUER: issuer, AINA_OIDC_CLIENT_ID: clientId },
        AINA_OIDC_CLIENT_SECRET: clientSecret ?? '',
      },
    })
    const { update } = await admin(w)
    const other = await startIdp()
    try {
      expect((await update({ 'sso.issuer': other.issuer })).error?.issues?.[0]?.path).toBe('sso.client_secret')
      expect((await update({ 'sso.client_secret': 'x', 'sso.issuer': other.issuer })).error?.issues?.[0]?.path).toBe(
        'sso.client_id',
      )
      expect(other.requests.filter((r) => r.startsWith('POST'))).toHaveLength(1)
    } finally {
      await other.stop()
    }
  })

  test('a login can try settings before they are saved: it shows who came back and changes nothing', async () => {
    const { w, page, call, update } = await setUp()
    const changes = settingsOf()
    const { value } = await call<{ ok: boolean; draft: string }>('admin.test_sso', { changes })
    expect(value.ok).toBe(true)
    idp.signIn(idp.addPerson('mei'))
    const { url = '' } = await start(page, { purpose: 'try', draft: value.draft })
    const before = page.cookie
    const users = w.aina.aina.users().length
    expect(await follow(page, url)).toBe(`/admin/login?try=${value.draft}`)
    expect([page.cookie, w.aina.aina.users().length]).toEqual([before, users])
    const found = await call<{ draft: { changes: object; tried: object } }>('admin.sso_draft', { draft: value.draft })
    expect(found.value.draft.tried).toMatchObject({ username: 'mei', account: 'none', admin: null })
    expect(JSON.stringify(found)).not.toContain(idp.clientSecret)
    expect(w.aina.settings.value('sso.issuer')).toBeNull()
    expect((await update({}, { draft: value.draft })).value.saved).toBe(true)
    expect(w.aina.settings.value('sso.client_secret')).toBe(idp.clientSecret)
  })

  test('a draft is its own login’s only, and opens no account', async () => {
    const { w, call } = await setUp()
    const { value } = await call<{ draft: string }>('admin.test_sso', { changes: settingsOf() })
    const mei = w.user('小美', { admin: true })
    const other = browser(w)
    other.cookie = `aina_login=${w.login(mei.id)}`
    expect(await start(other, { purpose: 'try', draft: value.draft })).toMatchObject({ ok: false })
    const seen = (await (await other.action('admin.sso_draft', { draft: value.draft })).json()) as Reply<object>
    expect(seen.value).toEqual({ draft: null })
    const stolen = await other.action('admin.update_server_settings', { changes: {}, draft: value.draft })
    expect(((await stolen.json()) as Reply<unknown>).ok).toBe(false)
    expect(await start(browser(w), { purpose: 'try', draft: value.draft })).toMatchObject({ ok: false })
  })

  test('SSO alone needs a login with the settings as they are now, and ends when they change', async () => {
    const { w, ann, page, call, update } = await setUp()
    await update(settingsOf())
    const only = (on: boolean) => call<unknown>('admin.set_sso_only', { only: on })
    expect((await only(true)).ok).toBe(false)
    // Linking is a person's own act; then they come in with it.
    idp.signIn(idp.addPerson('ann'))
    const link = await start(page, { purpose: 'link' })
    await follow(page, link.url ?? '')
    const login = async () => {
      page.forgetLogin()
      const { url = '' } = await start(page, { purpose: 'login', timezone: 'UTC' })
      await follow(page, url)
    }
    await login()
    expect((await only(true)).ok).toBe(true)

    const changed = await update({ 'sso.client_secret': idp.clientSecret })
    expect(changed.value.warnings.map((x) => x.id)).toEqual(['ssoOnlyEnds'])
    await Bun.sleep(5)
    expect((await update({ 'sso.client_secret': idp.clientSecret }, { accept: ['ssoOnlyEnds'] })).value.saved).toBe(
      true,
    )
    expect(w.aina.aina.setting('sso_only')).toBe('')
    // The login from before the change confirms nothing about the settings after it.
    expect((await only(true)).ok).toBe(false)
    await Bun.sleep(5)
    await login()
    expect((await only(true)).ok).toBe(true)

    // Their password is off with SSO alone, and without SSO nobody could come in with it but them.
    w.aina.aina.setSetting('sso_only', '')
    w.aina.aina.setSetting('password_login', 'off')
    const off = await update({ 'sso.issuer': '' }, { accept: ['ssoOff', 'withoutWayIn', 'ssoOnlyEnds'] })
    expect(off.error?.issues?.[0]?.message).toBe(text.settings.problems.lockedOut)
    expect(w.aina.aina.user(ann.id)?.isAdmin).toBe(true)
  })

  test('with another master key SSO is off and says so; everything else goes on', async () => {
    const dir = tempDir('aina-settings')
    const key = (n: number) => ({ AINA_MASTER_KEY: String(n).repeat(64) })
    const before = createWorld(dir, { origins: [site], masterKey: key(1) })
    const { update, ann } = await admin(before)
    expect((await update(settingsOf())).value.saved).toBe(true)
    before.close()
    const w = world(dir, { origins: [site], masterKey: key(2) })
    expect(w.aina.settings.problems()).toEqual([text.settings.unreadableSecret('Client secret')])
    const page = browser(w)
    page.cookie = `aina_login=${w.login(ann.id)}`
    expect((await page.action('account.me')).status).toBe(200)
  })
})

test('the environment as it always was: what it says wrong stops the start, unless a page set that item', async () => {
  for (const env of [
    { AINA_TRUSTED_PROXIES: 'nginx' },
    { AINA_MAX_FILE_MB: '2GB' },
    { AINA_OIDC_ISSUER: 'id.example', AINA_OIDC_CLIENT_ID: 'x' },
    { AINA_OIDC_ISSUER: 'https://id.example' },
  ]) {
    expect(() => createWorld(undefined, { env })).toThrow(/AINA_/)
  }
  const dir = tempDir('aina-settings')
  const before = createWorld(dir)
  before.aina.settings.save(new Map([['files.max_mb', '5']]), null, new Date().toISOString())
  before.close()
  const w = world(dir, { env: { AINA_MAX_FILE_MB: '2GB' } })
  expect(w.aina.settings.value('files.max_mb')).toBe(5)
  const { update } = await admin(w)
  expect((await update({ 'files.max_mb': null })).error?.issues?.[0]?.message).toContain('AINA_MAX_FILE_MB')
})

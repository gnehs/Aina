import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { settingsCommand } from '../actions/settings-command'
import { settingIds, settingRow } from '../core/settings'
import { text } from '../core/text'
import { besideOf } from '../store/server-settings'
import { hour, setup, stopServices, webhook } from '../testing/automation'
import { type Browser, browser, site } from '../testing/browser'
import { fakeProgram } from '../testing/fake-terminal'
import { type Idp, startIdp } from '../testing/idp'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

type Row = {
  id: string
  value: string
  from: string
  /** The environment variable it comes from, or goes back to. */
  envName: string | null
  otherwise: string
  otherwiseFrom: string
  min: number | null
  max: number | null
}
type Listed = { problems: string[]; settings: Row[]; here: { origin: string; address: string | null; known: boolean } }
type Updated = { saved: boolean; warnings: { id: string; text: string }[]; now: Listed | null }
type Recorded = { changes: { label: string; what: string; by: string | null }[] }
type Reply<T> = {
  ok: boolean
  value: T
  error?: { code: string; message?: string; issues?: { path: string; message: string }[] }
}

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
  const recorded = async () =>
    (await call<Recorded>('admin.setting_changes')).value.changes.map((c) => [c.label, c.what])
  return { ann, page, call, update, listed, row, recorded }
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

  test('a stored value nobody can use can be taken away, on the page and by the command', async () => {
    const dir = tempDir('aina-settings')
    const before = createWorld(dir)
    for (const id of ['files.max_mb', 'files.project_mb', 'browser.max', 'terminal.commands'] as const)
      before.aina.aina.settings.save(id, 'garbage')
    before.close()
    const w = world(dir)
    const { row, update, listed, recorded } = await admin(w)
    expect(await row('files.max_mb')).toMatchObject({ value: '2048', from: 'stored', otherwise: '2048 MB' })
    const wrong = async () => (await listed()).problems.length
    expect(await wrong()).toBe(4)
    expect((await update({ 'files.max_mb': null })).value.saved).toBe(true)
    expect([await wrong(), (await row('files.max_mb'))?.from]).toEqual([3, 'default'])
    expect(await recorded()).toEqual([['單一檔案', text.settings.said.resetUnusable]])
    // Saying the very value it fell back to is a change too.
    expect((await update({ 'files.project_mb': '51200' })).value.saved).toBe(true)
    expect(await wrong()).toBe(2)
    const command = (...args: string[]) => settingsCommand(args, w.aina.aina, w.aina.settings, besideOf({}))
    expect(command('reset', 'browser.max').lines.join()).toContain('browser.max = 4')
    expect(await wrong()).toBe(1)
    command('reset', 'all')
    expect(await wrong()).toBe(0)
    expect(w.aina.aina.settings.stored().size).toBe(0)
  })

  test('the variable that is named is the one that was read', async () => {
    const file = join(tempDir('aina-secret'), 'secret')
    writeFileSync(file, 'test-only-from-a-file\n')
    const w = world(undefined, { env: { AINA_OIDC_CLIENT_SECRET_FILE: file, AINA_BROWSER_DNS: '1.1.1.1' } })
    const { row, update } = await admin(w)
    expect(await row('sso.client_secret')).toMatchObject({ from: 'env', envName: 'AINA_OIDC_CLIENT_SECRET_FILE' })
    expect(await row('network.dns')).toMatchObject({ from: 'env', envName: 'AINA_BROWSER_DNS' })
    expect(await row('files.max_mb')).toMatchObject({ from: 'default', envName: null })
    await update({ 'network.dns': '9.9.9.9' })
    expect(await row('network.dns')).toMatchObject({ from: 'stored', envName: 'AINA_BROWSER_DNS' })
  })

  describe('of a program with an environment of its own', () => {
    const withTerminal = async () => {
      const program = fakeProgram()
      const w = world(undefined, { terminalLink: program.connect, env: { AINA_TERMINAL_SOCKET: '/beside/s.sock' } })
      program.given = {
        values: { 'terminal.max_minutes': '20', 'terminal.commands': '9' },
        names: { 'terminal.max_minutes': 'AINA_TERMINAL_MAX_MINUTES', 'terminal.commands': 'AINA_TERMINAL_COMMANDS' },
      }
      return { w, program, ...(await admin(w)) }
    }

    test('what it says is checked against, gone back to and written down', async () => {
      const { update, row, recorded } = await withTerminal()
      // 60 minutes here, 20 where the commands run.
      expect((await update({ 'terminal.minutes': '30' })).error?.issues?.[0]?.message).toBe(
        text.settings.problems.longerThanMost(20),
      )
      expect((await update({ 'terminal.commands': '3' })).value.saved).toBe(true)
      expect(await row('terminal.commands')).toMatchObject({ from: 'stored', otherwise: '9 個', otherwiseFrom: 'env' })
      expect(await recorded()).toEqual([['同時執行的指令', '從「9 個」改成「3 個」']])
      await update({ 'terminal.commands': null })
      expect(await row('terminal.commands')).toMatchObject({ value: '9', from: 'env' })
    })

    test('while it does not answer, nobody claims to know', async () => {
      const { w, program, update, row, recorded } = await withTerminal()
      program.up = false
      expect(await row('terminal.commands')).toMatchObject({ value: '4', from: 'unknown' })
      expect((await update({ 'terminal.commands': '3' })).value.saved).toBe(true)
      expect(await recorded()).toEqual([['同時執行的指令', '改成「3 個」']])
      const command = (...args: string[]) =>
        settingsCommand(args, w.aina.aina, w.aina.settings, besideOf({ AINA_TERMINAL_SOCKET: 'x' })).lines.join('\n')
      expect(command()).toMatch(/terminal\.processes .*終端機服務/)
      expect(command('reset', 'terminal.commands')).toContain('終端機服務')
      expect(command()).toMatch(/files\.max_mb .*（預設）/)
    })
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

  test('automations reach no address Aina was just given, nor one it had, and their webhooks carry the new one', async () => {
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

    // Taken off the list, the name may go on leading to Aina.
    expect(
      await (await page.action('admin.update_server_settings', { changes: { origins: null } })).json(),
    ).toMatchObject({
      ok: true,
      value: { saved: true },
    })
    await x.pass(hour)
    for (const t of saved) {
      expect((await x.runs(t.id))[0]).toMatchObject({ state: 'failed', problem: { code: 'address_never' } })
    }
    expect(x.service.received).toHaveLength(2)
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

  describe('who still gets in when a group changes', () => {
    const setGroups = (over: Record<string, string>) => settingsOf({ 'sso.group': 'family', ...over })
    const come = async (w: World, username: string, groups: ReturnType<Idp['addGroup']>[]) => {
      const page = browser(w)
      const person = idp.addPerson(username, { groups })
      idp.signIn(person)
      const { url = '' } = await start(page, { purpose: 'login', timezone: 'UTC' })
      expect(await follow(page, url)).toBe('/')
      const change = async (changes: Record<string, string | null>, more: object = {}) =>
        (await (await page.action('admin.update_server_settings', { changes, ...more })).json()) as Reply<Updated>
      const id = w.aina.aina.userByUsername(username)?.id ?? ('' as never)
      return { page, person, id, change }
    }
    /** Tries the changes with a login of whoever `idp` has now. */
    const trying = async (page: Browser, changes: Record<string, string>) => {
      const r = (await (await page.action('admin.test_sso', { changes })).json()) as Reply<{ draft: string }>
      const { url = '' } = await start(page, { purpose: 'try', draft: r.value.draft })
      await follow(page, url)
      return r.value.draft
    }

    test('those who came in by it alone are named, and nobody else', async () => {
      const { w, update } = await setUp()
      await update(setGroups({}))
      const family = idp.addGroup('family')
      await come(w, 'mei', [family])
      const lee = await come(w, 'lee', [family])
      w.aina.aina.setPasswordHash(lee.id, 'not-a-hash')
      const asked = await update({ 'sso.group': 'friends' })
      expect(asked.value.warnings.map((x) => x.id)).toEqual(['withoutWayIn'])
      expect(asked.value.warnings[0]?.text).toContain('mei')
      expect(asked.value.warnings[0]?.text).not.toContain('lee')
      // Without a group to be in, whoever is in stays in.
      expect((await update({ 'sso.group': null })).value).toMatchObject({ saved: true })
    })

    test('an admin who came in by it shows first that they are in the new one', async () => {
      const { w, update } = await setUp()
      await update(setGroups({}))
      const [family, friends] = [idp.addGroup('family'), idp.addGroup('friends')]
      const mei = await come(w, 'mei', [family])
      w.aina.aina.setAdmin(mei.id, true)
      const changes = { 'sso.group': 'friends' }
      const accept = { accept: ['withoutWayIn'] }
      const problemOf = (r: Reply<Updated>) => r.error?.issues?.[0]
      const { tryGroupFirst, notInGroup } = text.settings.problems
      expect(problemOf(await mei.change(changes, accept))).toEqual({ path: 'sso.group', message: tryGroupFirst })

      const outside = await trying(mei.page, changes)
      expect(problemOf(await mei.change({}, { draft: outside, ...accept }))?.message).toBe(notInGroup)

      mei.person.groups.push(friends.id)
      const inside = await trying(mei.page, changes)
      // It was shown for this group, and not for another one.
      expect(problemOf(await mei.change({ 'sso.group': 'others' }, { draft: inside, ...accept }))?.message).toBe(
        tryGroupFirst,
      )
      expect((await mei.change({}, { draft: inside })).value).toMatchObject({ saved: true })
      expect(w.aina.settings.value('sso.group')).toBe('friends')
    })

    test('admins who log in by SSO are named when another group decides who is one', async () => {
      const { w, update } = await setUp()
      await update(setGroups({}))
      const family = idp.addGroup('family')
      const [mei, lee] = [await come(w, 'mei', [family]), await come(w, 'lee', [family])]
      w.aina.aina.setAdmin(mei.id, true)
      expect(lee.id).not.toBe(mei.id)
      const asked = await update({ 'sso.admin_group': 'keepers' })
      expect(asked.value.warnings.map((x) => x.id)).toEqual(['adminsFollow'])
      expect(asked.value.warnings[0]?.text).toContain('mei')
      expect(asked.value.warnings[0]?.text).not.toContain('lee')
      expect((await update({ 'sso.admin_group': 'keepers' }, { accept: ['adminsFollow'] })).value.saved).toBe(true)
      expect((await update({ 'sso.admin_group': null })).value.saved).toBe(true)
    })
  })

  test('two admins at once never leave one’s identity service with the other’s secret', async () => {
    const { w, update, call } = await setUp()
    const other = await startIdp()
    try {
      await update(settingsOf())
      const theirs = { 'sso.issuer': other.issuer, 'sso.client_id': other.config().clientId }
      idp.state.delayMs = 150
      for (const slow of [
        () => update({ 'sso.client_secret': idp.clientSecret }),
        () => call<Updated>('admin.test_sso', { changes: { 'sso.client_secret': idp.clientSecret } }),
      ]) {
        const waiting = slow()
        await Bun.sleep(30)
        const quick = await update({ ...theirs, 'sso.client_secret': other.clientSecret }, { accept: ['ssoOff'] })
        expect(quick.value.saved).toBe(true)
        expect((await waiting).error?.message).toBe(text.settings.problems.ssoChanged)
        expect(w.aina.settings.value('sso.issuer')).toBe(other.issuer)
        expect(w.aina.settings.value('sso.client_secret')).toBe(other.clientSecret)
        expect((await update(settingsOf())).value.saved).toBe(true)
      }
      // Nor is what was tried with one of them saved onto the other.
      const tested = await call<{ draft: string }>('admin.test_sso', {
        changes: { 'sso.client_secret': idp.clientSecret },
      })
      expect((await update({ ...theirs, 'sso.client_secret': other.clientSecret })).value.saved).toBe(true)
      const late = await update({}, { draft: tested.value.draft })
      expect(late.error?.message).toBe(text.settings.problems.ssoChanged)
      expect(w.aina.settings.value('sso.client_secret')).toBe(other.clientSecret)
    } finally {
      await other.stop()
    }
  })

  test('with another master key SSO alone closes nothing: every other way in is open, and the secret can be given again', async () => {
    const dir = tempDir('aina-settings')
    const key = (n: number) => ({ AINA_MASTER_KEY: String(n).repeat(64) })
    const before = createWorld(dir, { origins: [site], masterKey: key(1) })
    const { update, ann } = await admin(before)
    expect((await update(settingsOf())).value.saved).toBe(true)
    before.aina.aina.setSetting('sso_only', idp.issuer)
    const methods = async (w: World) => (await browser(w).open('/auth/methods')).json()
    expect(await methods(before)).toMatchObject({ ssoOnly: true, password: false })
    before.close()

    const w = world(dir, { origins: [site], masterKey: key(2) })
    expect(await methods(w)).toMatchObject({ ssoOnly: false, sso: null, password: true })
    const page = browser(w)
    page.cookie = `aina_login=${w.login(ann.id)}`
    const change = async (changes: object, more: object = {}) =>
      (await (await page.action('admin.update_server_settings', { changes, ...more })).json()) as Reply<Updated>
    // What cannot be opened is not used with other settings either.
    expect((await change({ 'sso.client_id': 'another' })).error?.issues?.[0]?.path).toBe('sso.client_secret')
    expect((await change({ 'sso.client_secret': idp.clientSecret })).value.saved).toBe(true)
    expect(await methods(w)).toMatchObject({ ssoOnly: false, sso: { name: 'Pocket ID' }, password: true })
  })

  test('with another master key SSO can be switched off without giving the secret again', async () => {
    const dir = tempDir('aina-settings')
    const before = createWorld(dir, { origins: [site], masterKey: { AINA_MASTER_KEY: '1'.repeat(64) } })
    const { update, ann } = await admin(before)
    expect((await update(settingsOf())).value.saved).toBe(true)
    before.close()
    const w = world(dir, { origins: [site], masterKey: { AINA_MASTER_KEY: '2'.repeat(64) } })
    const page = browser(w)
    page.cookie = `aina_login=${w.login(ann.id)}`
    const res = await page.action('admin.update_server_settings', { changes: { 'sso.issuer': null } })
    expect(((await res.json()) as Reply<Updated>).value?.saved).toBe(true)
    expect(w.aina.settings.value('sso.issuer')).toBeNull()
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

test('who an address inside the network is open to is in the record, and so is each change of it', async () => {
  const w = world(undefined, { origins: [site] })
  const { call, recorded } = await admin(w)
  const use = { browser: true, terminal: false, automation: false }
  const opened = await call<{ addresses: { id: string }[] }>('admin.open_address', {
    ...{ host: 'nas.lan', ports: [80, 443] },
    ...use,
  })
  const addressId = opened.value.addresses[0]?.id
  await call('admin.set_address_use', { addressId, ...use, terminal: true })
  // The same again is no change.
  await call('admin.set_address_use', { addressId, ...use, terminal: true })
  await call('admin.close_address', { addressId })
  expect(await recorded()).toEqual([
    ['開放的內網位址', '關閉 nas.lan:80,443（給瀏覽器、終端機）'],
    ['開放的內網位址', '從「nas.lan:80,443（給瀏覽器）」改成「nas.lan:80,443（給瀏覽器、終端機）」'],
    ['開放的內網位址', '開放 nas.lan:80,443（給瀏覽器）'],
  ])
})

test('whoever comes by an address Aina does not know reads the command, in Docker too', async () => {
  for (const w of [world(undefined, { origins: [site] }), world()]) {
    const res = await w.aina.http().request('http://192.168.1.10:3000/')
    expect(res.status).toBe(403)
    expect(await res.text()).toContain('docker compose exec aina bun server/src/cli.ts settings set origins')
  }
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

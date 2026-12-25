/** Who is told of what, what the message says, and what becomes of one that cannot be sent (docs/decisions/72). */
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Session } from '../core/actor'
import type { PushDeviceId } from '../core/ids'
import { inLanguage } from '../core/speaking'
import { text } from '../core/text'
import { hour, minute, often, setup, stopServices, webhook } from '../testing/automation'
import { type Answering, pushService } from '../testing/push'
import { createReceiver } from '../testing/receiver'
import { cleanupTempDirs } from '../testing/tmp'
import { createOutbound } from './outbound'
import { type PushTiming, pushPolicy } from './push'

setDefaultTimeout(60_000)
const worlds: { close(): void }[] = []
afterEach(() => {
  for (const w of worlds.splice(0)) w.close()
  stopServices()
  cleanupTempDirs()
})

const said = text.push
const until = async (true_: () => boolean) => {
  for (const end = Date.now() + 5_000; !true_(); await Bun.sleep(2)) if (Date.now() > end) throw new Error('never came')
}

async function world(timing: PushTiming = {}) {
  let clock = Date.now
  const push = pushService(() => clock())
  const x = await setup({
    push: { send: push.send, timing: { retryMs: [5, 5], ...timing } },
    // The first is where people open it at home. No push service is told of that one.
    origins: ['http://192.168.1.5:3000', 'https://aina.example.com'],
  })
  clock = x.now
  worlds.push(x.w)
  const bo = x.w.user('阿寶')
  x.w.grant(bo, x.projectId, 'develop', x.ann)
  // Only the project's owner may let it send there.
  await x.act(x.ann.session, 'set_site', { site: `svc.example.com:${x.service.port}`, allowed: true })
  const settle = () => x.w.aina.push.idle()
  /** A call that fails for good: the service says no, which is not worth another try for a POST. */
  const broken = { source: webhook, action: x.call() }
  const failing = async (name = '秘密的自動化', by = x.ann.session) => {
    x.service.answers(() => new Response('no', { status: 400 }))
    const t = await x.save(by, { name, ...broken })
    return {
      ...t,
      async fail() {
        expect((await x.post(t.url, '{}')).status).toBe(200)
        await x.round()
        await settle()
      },
      async work() {
        x.service.answers(() => new Response('ok'))
        await this.fail()
        x.service.answers(() => new Response('no', { status: 400 }))
      },
    }
  }
  const settings = (s: Session = x.ann.session) =>
    x.w.ok<{
      publicKey: string | null
      off: string[]
      devices: { id: PushDeviceId; name: string; current: boolean; sentAt: string | null; problem: string | null }[]
    }>(s, 'account.push_settings', {})
  return { ...x, push, bo, settle, failing, broken, settings }
}

describe('an automation that fails', () => {
  test('tells whom it runs as, in words that name nothing, and only the first time until it has worked', async () => {
    const x = await world()
    const mine = await x.push.subscribe(x.w, x.ann.session)
    const theirs = await x.push.subscribe(x.w, x.bo.session)
    const t = await x.failing()
    await t.fail()
    expect(x.push.messages(mine.endpoint)).toEqual([
      {
        title: 'Aina',
        body: said.automation,
        url: `/p/${x.projectId}/automation?show=${t.id}`,
        tag: `automation:automation:${x.projectId}`,
      },
    ])
    expect(x.push.messages(theirs.endpoint)).toEqual([])
    const [sent] = x.push.requests
    expect(sent?.follow).toBe(false)
    expect(sent?.headers).toMatchObject({ 'content-encoding': 'aes128gcm', urgency: 'high' })
    expect(Number(sent?.headers.ttl)).toBeGreaterThan(23 * 3600)
    // Nothing of what it was about is outside the seal, or inside it.
    for (const secret of ['秘密的自動化', '旅行安排', '小幫手']) {
      expect(JSON.stringify([sent?.url, sent?.headers, x.push.messages()])).not.toContain(secret)
    }

    x.skip(5 * minute)
    await t.fail()
    expect(x.push.messages()).toHaveLength(1)
    await t.work()
    x.skip(5 * minute)
    await t.fail()
    expect(x.push.messages()).toHaveLength(2)
  })

  test('tells again after a person changed it or turned it on again, not after an agent did', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    const t = await x.failing()
    await t.fail()
    const again = async () => {
      x.skip(5 * minute)
      await t.fail()
      return x.push.messages().length
    }
    await x.act(x.bot, 'set_paused', { triggerIds: [t.id], paused: true })
    await x.act(x.bot, 'set_paused', { triggerIds: [t.id], paused: false })
    expect(await again()).toBe(1)
    await x.act(x.ann.session, 'set_paused', { triggerIds: [t.id], paused: true })
    await x.act(x.ann.session, 'set_paused', { triggerIds: [t.id], paused: false })
    expect(await again()).toBe(2)
    await x.save(x.ann.session, { triggerId: t.id, name: '改過', source: webhook, action: x.call() })
    expect(await again()).toBe(3)
  })

  test('is told the next time when nobody could be told the first, whatever the reason', async () => {
    const x = await world()
    const t = await x.failing()
    const again = async () => {
      x.skip(5 * minute)
      await t.fail()
      return x.push.messages().length
    }
    await t.fail()
    await x.push.subscribe(x.w, x.ann.session)
    await x.w.ok(x.ann.session, 'account.push_set_kind', { kind: 'automation', on: false })
    expect(await again()).toBe(0)
    await x.w.ok(x.ann.session, 'account.push_set_kind', { kind: 'automation', on: true })
    x.push.answers(() => 503)
    expect(await again()).toBe(0)
    x.push.answers(() => 201)
    expect(await again()).toBe(1)
    expect(await again()).toBe(1)
  })

  test('tells again after all of a project were stopped and turned on again', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    const t = await x.failing()
    await t.fail()
    for (const paused of [true, false]) await x.act(x.ann.session, 'pause_all', { paused })
    x.skip(5 * minute)
    await t.fail()
    expect(x.push.messages()).toHaveLength(2)
  })

  test('says nothing while it is still being tried, or about a time it was skipped', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    x.service.answers(() => new Response('busy', { status: 503 }))
    const t = await x.save(x.ann.session, { name: '每分鐘', source: often, action: x.call() })
    await x.pass(minute)
    await x.settle()
    expect(await x.runs(t.id)).toMatchObject([{ state: 'waiting' }])
    expect(x.push.messages()).toEqual([])
    // The next time comes while this one still waits, and is skipped.
    x.skip(minute)
    x.w.aina.automation.tick()
    await x.w.aina.automation.idle()
    await x.settle()
    expect((await x.runs(t.id)).map((r) => r.state)).toContain('skipped')
    for (let i = 0; i < 4; i++) await x.pass(10 * minute)
    await x.settle()
    expect(x.push.messages()).toHaveLength(1)
  })

  test('is not told to someone who turned it off or has lost the project', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    const t = await x.failing()
    const after = async () => {
      await t.work()
      x.skip(5 * minute)
      await t.fail()
      return x.push.messages().length
    }
    await x.w.ok(x.ann.session, 'account.push_set_kind', { kind: 'automation', on: false })
    expect((await x.settings()).off).toEqual(['automation'])
    expect(await after()).toBe(0)
    await x.w.ok(x.ann.session, 'account.push_set_kind', { kind: 'automation', on: true })
    expect(await after()).toBe(1)

    await t.work()
    x.skip(5 * minute)
    await x.w.ok(x.ann.session, 'projects.retire', { projectId: x.projectId })
    expect((await x.post(t.url, '{}')).status).toBe(410)
    await x.settle()
    expect(x.push.messages()).toHaveLength(1)
  })

  test('that runs as someone who may no longer develop there is told to nobody', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.bo.session)
    const t = await x.failing()
    await x.act(x.bo.session, 'set_paused', { triggerIds: [t.id], paused: true })
    await x.act(x.bo.session, 'set_paused', { triggerIds: [t.id], paused: false })
    x.service.answers(async () => {
      x.w.grant(x.bo, x.projectId, 'view', x.ann)
      return new Response('no', { status: 400 })
    })
    await t.fail()
    expect(x.push.messages()).toEqual([])
  })

  test('a site an agent asks for is put to the project’s owner', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    const t = await x.save(x.bot, {
      name: '送出去',
      source: webhook,
      action: { kind: 'call', method: 'POST', url: 'https://new.example.com/in', body: '{}' },
    })
    await x.settle()
    expect(x.push.messages()).toMatchObject([{ body: said.approval, url: `/p/${x.projectId}/automation?show=${t.id}` }])
    const to = async (host: string) => {
      x.skip(5 * minute)
      const action = { kind: 'call', method: 'POST', url: `https://${host}/in`, body: '{}' }
      await x.save(x.bot, { triggerId: t.id, name: '送出去', source: webhook, action })
      await x.settle()
      return x.push.messages().length
    }
    // The same site is the same question. Another one is not, and nor is the first after it.
    expect(await to('new.example.com')).toBe(1)
    expect(await to('newer.example.com')).toBe(2)
    expect(await to('new.example.com')).toBe(3)
  })
})

describe('what waited for them is not told once', () => {
  /** What an agent asks for while its owner looks at the page, answered or not before they leave it. */
  async function asked(settle: (x: Awaited<ReturnType<typeof world>>, id: string) => Promise<unknown>) {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    const desktop = x.w.humanSession(x.ann.id)
    await x.w.ok(desktop, 'account.push_seen', { screen: { automation: x.projectId } })
    const action = { kind: 'call', method: 'POST', url: 'https://new.example.com/in', body: '{}' }
    const t = await x.save(x.bot, { name: '送出去', source: webhook, action })
    await settle(x, t.id)
    await x.w.ok(desktop, 'account.push_seen', { screen: null })
    await x.settle()
    return x.push.messages().length
  }

  test('a site was allowed, is not asked for any more, or is for someone else to allow', async () => {
    expect(await asked(async () => {})).toBe(1)
    const site = 'new.example.com'
    expect(await asked((x) => x.act(x.ann.session, 'set_site', { site, allowed: true }))).toBe(0)
    expect(
      await asked((x, triggerId) =>
        x.save(x.bot, { triggerId, name: '送出去', source: webhook, action: x.broken.action }),
      ),
    ).toBe(0)
    expect(
      await asked((x) => x.w.ok(x.ann.session, 'members.transfer', { projectId: x.projectId, userId: x.bo.id })),
    ).toBe(0)
  })

  test('the project was deleted', async () => {
    expect(
      await asked(async ({ w, ann, projectId }) => {
        await w.ok(ann.session, 'projects.retire', { projectId })
        const name = w.aina.aina.project(projectId)?.name
        await w.ok(ann.session, 'projects.delete', { projectId, name })
        await w.aina.deletion.settle()
        expect(w.aina.aina.project(projectId)).toBeNull()
      }),
    ).toBe(0)
  })
})

test('a message is in the language its person chose, or else in that of the browser', async () => {
  const x = await world()
  const { id } = await inLanguage('en', () => x.push.subscribe(x.w, x.ann.session))
  const t = await x.failing()
  const heard = async () => {
    x.skip(5 * minute)
    await t.fail()
    await t.work()
    return x.push.messages().at(-1)?.body
  }
  expect(await heard()).toBe(inLanguage('en', () => text.push.automation))
  const profile = { displayName: '小安', timezone: 'Asia/Taipei' }
  await x.w.ok(x.ann.session, 'account.update_profile', { ...profile, language: 'ja' })
  expect(await heard()).toBe(inLanguage('ja', () => text.push.automation))
  await x.w.ok(x.ann.session, 'account.push_test', { deviceId: id })
  expect(x.push.messages().at(-1)?.body).toBe(inLanguage('ja', () => text.push.test))
})

describe('several on one screen at once', () => {
  async function two() {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    return { ...x, a: await x.failing('甲'), b: await x.failing('乙') }
  }

  test('make one sound, and the next one is heard after two minutes, or once the first is settled', async () => {
    const { a, b, ...x } = await two()
    await a.fail()
    x.skip(pushPolicy.mergeMs - 1)
    await b.fail()
    expect(x.push.messages()).toHaveLength(1)
    await b.work()
    x.skip(1)
    await b.fail()
    expect(x.push.messages()).toHaveLength(2)
    await b.work()
    const c = await x.failing('丙')
    await c.fail()
    expect(x.push.messages()).toHaveLength(3)
  })

  /** Both happen while the first is still on its way, and `then` is what becomes of it. */
  async function together(then: (x: Awaited<ReturnType<typeof two>>) => Promise<Answering>) {
    const x = await two()
    let asked = 0
    let answer = (_: Answering) => {}
    x.push.answers(() => {
      if (asked++) return 201
      return new Promise((resolve) => {
        answer = resolve
      })
    })
    await x.post(x.a.url, '{}')
    await x.round()
    await until(() => asked === 1)
    await x.post(x.b.url, '{}')
    await x.round()
    // Long enough for the second to have gone, did it not wait for the first.
    await Bun.sleep(20)
    expect(asked).toBe(1)
    answer(await then(x))
    await x.settle()
    return { asked, urls: x.push.messages().map((m) => m.url.split('show=')[1]), a: x.a.id, b: x.b.id }
  }

  test('the second is dropped only when the first has arrived', async () => {
    const arrived = await together(async () => 201)
    expect([arrived.asked, arrived.urls]).toEqual([1, [arrived.a]])
  })

  test('the second goes when the first is refused, or was settled before it arrived', async () => {
    const refused = await together(async () => 403)
    expect(refused.urls).toEqual([refused.b])
    const settled = await together(async (x) => {
      x.service.answers(() => new Response('ok'))
      await x.post(x.a.url, '{}')
      await x.round()
      return 503
    })
    expect(settled.urls).toEqual([settled.b])
  })

  test('one that comes while a settled one waits for its next try does not wait for that', async () => {
    const x = await world({ retryMs: [60_000] })
    await x.push.subscribe(x.w, x.ann.session)
    const [a, b] = [await x.failing('甲'), await x.failing('乙')]
    x.push.answers(() => 503)
    await x.post(a.url, '{}')
    await x.round()
    await until(() => x.push.requests.length === 1)
    x.push.answers(() => 201)
    await x.post(b.url, '{}')
    await x.round()
    await Bun.sleep(20)
    expect(x.push.messages()).toEqual([])
    await x.act(x.ann.session, 'delete', { triggerId: a.id })
    const c = await x.failing('丙')
    await x.post(c.url, '{}')
    await x.round()
    await until(() => x.push.messages().length > 0)
    await x.settle()
    expect(x.push.messages()).toHaveLength(1)
  })
})

describe('while they are looking at its screen', () => {
  const viewing = 60
  /** A failure on the automation page, which is open on another device of theirs: a login of its own. */
  async function atTheDesk(timing: PushTiming = {}) {
    const x = await world({ viewingMs: viewing, ...timing })
    const phone = await x.push.subscribe(x.w, x.ann.session)
    const desktop = x.w.humanSession(x.ann.id)
    const sees = (screen: object | null) => x.w.ok(desktop, 'account.push_seen', { screen })
    const see = () => sees({ automation: x.projectId })
    const got = async () => {
      await x.settle()
      return x.push.messages(phone.endpoint).length
    }
    return { ...x, phone, desktop, sees, see, got, t: await x.failing() }
  }

  test('it waits, and goes at once when the page says they left', async () => {
    const x = await atTheDesk()
    await x.see()
    await x.t.fail()
    await x.see()
    expect(await x.got()).toBe(0)
    await x.sees(null)
    expect(await x.got()).toBe(1)
  })

  test('it goes when the page has said nothing for a while, at the end of that and not a round later', async () => {
    const round = 3_000
    const x = await atTheDesk({ viewingMs: round })
    await x.see()
    x.skip(round - 100)
    await x.t.fail()
    // Said again, so the first end is not the one that counts.
    await x.see()
    x.skip(round - 100)
    await Bun.sleep(200)
    expect(await x.got()).toBe(0)
    x.skip(100)
    const left = performance.now()
    await until(() => x.push.messages().length === 1)
    expect(performance.now() - left).toBeLessThan(round / 2)
  })

  test('it waits for the last device that shows it, and for no other screen', async () => {
    const x = await atTheDesk()
    const tablet = x.w.humanSession(x.ann.id)
    await x.see()
    await x.w.ok(tablet, 'account.push_seen', { screen: { automation: x.projectId } })
    await x.t.fail()
    await x.sees({ automation: await x.w.createProject(x.ann, '另一個') })
    expect(await x.got()).toBe(0)
    await x.w.ok(tablet, 'account.push_seen', { screen: null })
    expect(await x.got()).toBe(1)
  })

  test('nothing is said later of what was settled, or is of no use, by then', async () => {
    const x = await atTheDesk()
    await x.see()
    await x.t.fail()
    await x.t.work()
    await x.sees(null)
    expect(await x.got()).toBe(0)
    await x.see()
    await x.t.fail()
    x.skip(25 * hour)
    await x.sees(null)
    expect(await x.got()).toBe(0)
  })

  test('the wait is no try: it is tried as often after', async () => {
    const x = await atTheDesk()
    x.push.answers(() => 503)
    await x.see()
    await x.t.fail()
    for (let i = 0; i < 4; i++) {
      x.skip(viewing - 1)
      await x.see()
      await Bun.sleep(viewing)
    }
    await x.sees(null)
    await x.settle()
    expect(x.push.requests).toHaveLength(3)
  })

  test('what waits takes nobody’s place, theirs included', async () => {
    const x = await atTheDesk()
    await x.see()
    for (let i = 0; i < pushPolicy.sending + 1; i++) await (await x.failing(`${i}`)).fail()
    const other = await x.w.createProject(x.ann, '另一個')
    await x.post((await x.save(x.ann.session, { ...x.broken, name: '別的' }, other)).url, '{}')
    await x.round()
    expect(await x.got()).toBe(1)
  })
})

describe('a device', () => {
  test('gets nothing once its login has ended, however that came about', async () => {
    const x = await world()
    const count = async () => {
      const before = x.push.messages().length
      const t = await x.failing()
      await t.fail()
      x.skip(5 * minute)
      return x.push.messages().length - before
    }
    const devicesLeft = () => x.w.aina.aina.push.devicesOf(x.ann.id).length
    const phone = x.w.humanSession(x.ann.id)
    await x.push.subscribe(x.w, phone)
    expect(await count()).toBe(1)
    await x.w.ok(phone, 'account.logout', {})
    expect(devicesLeft()).toBe(0)

    const tablet = x.w.humanSession(x.ann.id)
    await x.push.subscribe(x.w, tablet)
    await x.w.ok(x.ann.session, 'account.logout_others', {})
    expect(devicesLeft()).toBe(0)

    // The other logins end when the password changes, and the one that changed it goes on.
    await x.push.subscribe(x.w, x.w.humanSession(x.ann.id))
    const kept = await x.push.subscribe(x.w, x.ann.session)
    await x.w.ok(x.ann.session, 'account.set_password', { newPassword: 'made-for-this-test-1' })
    expect((await x.settings()).devices.map((d) => d.id)).toEqual([kept.id])
    await x.w.ok(x.ann.session, 'account.push_remove', { deviceId: kept.id })

    await x.push.subscribe(x.w, x.w.humanSession(x.ann.id))
    x.skip(120 * 24 * hour)
    expect(await count()).toBe(0)
  })

  test('of someone who was disabled is gone', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.bo.session)
    await x.w.ok(x.ann.session, 'admin.set_disabled', { userId: x.bo.id, disabled: true })
    expect(x.w.aina.aina.push.devicesOf(x.bo.id)).toEqual([])
  })

  test('is its person’s alone to see, test and remove, and no agent has any of this', async () => {
    const x = await world()
    const mine = await x.push.subscribe(x.w, x.ann.session)
    expect((await x.settings()).devices).toMatchObject([{ id: mine.id, current: true, sentAt: null }])
    expect((await x.settings(x.bo.session)).devices).toEqual([])
    expect(JSON.stringify(await x.settings())).not.toContain(mine.endpoint)
    for (const action of ['account.push_remove', 'account.push_test']) {
      expect(await x.w.invoke(x.bo.session, action, { deviceId: mine.id })).toMatchObject({
        ok: false,
        error: { code: 'not_found' },
      })
    }
    for (const [action, input] of [
      ['account.push_settings', {}],
      ['account.push_subscribe', x.push.browser()],
      ['account.push_test', { deviceId: mine.id }],
      ['account.push_remove', { deviceId: mine.id }],
      ['account.push_set_kind', { kind: 'help', on: false }],
      ['account.push_seen', { screen: null }],
    ] as const) {
      expect([action, await x.w.invoke(x.bot, action, input)]).toMatchObject([action, { ok: false }])
    }
    await x.w.ok(x.ann.session, 'account.push_remove', { deviceId: mine.id })
    expect((await x.settings()).devices).toEqual([])
  })

  test('one browser has one, at most ten for a person, and only what a browser gives is taken', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    await x.push.subscribe(x.w, x.ann.session)
    expect((await x.settings()).devices).toHaveLength(1)
    for (let i = 1; i < pushPolicy.devicesEach; i++) await x.push.subscribe(x.w, x.w.humanSession(x.ann.id))
    const one = x.w.invoke(x.w.humanSession(x.ann.id), 'account.push_subscribe', x.push.browser())
    expect(await one).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
    const good = x.push.browser()
    for (const bad of [
      { endpoint: 'http://push.example.com/a' },
      { endpoint: 'https://u:p@push.example.com/a' },
      { endpoint: 'nowhere' },
      { p256dh: 'AAAA' },
      { p256dh: Buffer.alloc(65, 4).toString('base64url') },
      { auth: 'AAAA' },
    ]) {
      expect([bad, await x.w.invoke(x.bo.session, 'account.push_subscribe', { ...good, ...bad })]).toMatchObject([
        bad,
        { ok: false, error: { code: 'invalid' } },
      ])
    }
  })

  test('that got a new address from its browser keeps being told there, and one that is off stays off', async () => {
    const x = await world()
    const old = await x.push.subscribe(x.w, x.ann.session)
    const renew = (s: Session, to = x.push.browser()) => x.w.ok<{ on: boolean }>(s, 'account.push_renew', to)
    expect(await renew(x.bo.session)).toEqual({ on: false })
    expect((await x.settings(x.bo.session)).devices).toEqual([])
    // One that is waiting to be tried again goes to the new address too.
    const moved = x.push.browser()
    let renewed: Promise<unknown> | null = null
    x.push.answers(async (r) => {
      if (r.url !== old.endpoint) return 201
      renewed ??= renew(x.ann.session, moved)
      await renewed
      return 503
    })
    await (await x.failing()).fail()
    expect(x.push.messages(old.endpoint)).toEqual([])
    expect(x.push.messages(moved.endpoint)).toHaveLength(1)
    expect((await x.settings()).devices).toMatchObject([{ id: old.id, problem: null }])
    const [before] = (await x.settings()).devices
    expect(await renew(x.ann.session, moved)).toEqual({ on: true })
    expect((await x.settings()).devices).toEqual(before ? [before] : [])
  })
})

describe('who the push services are told it is from', () => {
  const subjectOf = (header = '') =>
    (JSON.parse(Buffer.from(header.split('.')[1] ?? '', 'base64url').toString()) as { sub: string }).sub

  test('is the first on HTTPS, not the first', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    await (await x.failing()).fail()
    expect(x.push.requests.map((r) => subjectOf(r.headers.authorization))).toEqual(['https://aina.example.com'])
  })

  test('says so with one token for many messages', async () => {
    const x = await world()
    const d = await x.push.subscribe(x.w, x.ann.session)
    for (let i = 0; i < 3; i++) {
      await x.w.ok(x.ann.session, 'account.push_test', { deviceId: d.id })
      x.skip(20 * minute)
    }
    expect(new Set(x.push.requests.map((r) => r.headers.authorization)).size).toBe(1)
  })

  test('without one nothing can be turned on, and what was on is told nothing', async () => {
    const x = await world()
    const d = await x.push.subscribe(x.w, x.ann.session)
    x.w.aina.settings.save(new Map([['origins', 'http://192.168.1.5:3000']]), null, new Date().toISOString())
    expect((await x.settings()).publicKey).toBeNull()
    const refused = { ok: false, error: { code: 'not_allowed', message: said.needsHttps } }
    expect(await x.w.invoke(x.bo.session, 'account.push_subscribe', x.push.browser())).toMatchObject(refused)
    expect(await x.w.invoke(x.ann.session, 'account.push_test', { deviceId: d.id })).toMatchObject(refused)
    await (await x.failing()).fail()
    expect(x.push.requests).toEqual([])
  })
})

describe('sending', () => {
  const test_ = async (x: Pick<Awaited<ReturnType<typeof world>>, 'w' | 'ann'>, id: PushDeviceId) =>
    (await x.w.ok<{ problem: string | null }>(x.ann.session, 'account.push_test', { deviceId: id })).problem

  test('a test goes now, whatever is off or looked at, and says what became of it', async () => {
    const x = await world()
    const d = await x.push.subscribe(x.w, x.ann.session)
    await x.w.ok(x.ann.session, 'account.push_set_kind', { kind: 'approval', on: false })
    expect(await test_(x, d.id)).toBeNull()
    expect(x.push.messages()).toMatchObject([{ body: said.test, url: '/settings/notifications' }])
    expect((await x.settings()).devices[0]?.sentAt).not.toBeNull()
    for (const [answer, problem] of [
      [403, 'refused'],
      [302, 'refused'],
      [503, 'unreachable'],
      [{ ok: false, problem: 'address_never', reached: false }, 'refused'],
      [{ ok: false, problem: 'timeout', reached: false }, 'unreachable'],
      [{ ok: false, problem: 'address_unknown', reached: false }, 'unreachable'],
    ] as const) {
      x.push.answers(() => answer)
      expect([answer, await test_(x, d.id), (await x.settings()).devices[0]?.problem]).toEqual([
        answer,
        problem,
        problem,
      ])
    }
  })

  test('a browser the service no longer knows is forgotten', async () => {
    const x = await world()
    for (const status of [404, 410]) {
      const d = await x.push.subscribe(x.w, x.ann.session)
      x.push.answers(() => status)
      expect(await test_(x, d.id)).toBe('gone')
      expect((await x.settings()).devices).toEqual([])
    }
  })

  test('is tried again after what may pass, and given up', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    for (const passing of [429, 500, { ok: false, problem: 'broken', reached: true }] as const) {
      const before = x.push.requests.length
      x.push.answers(() => passing)
      const t = await x.failing()
      await t.fail()
      // The first, and one for each wait.
      expect([passing, x.push.requests.length - before]).toEqual([passing, 3])
      x.skip(5 * minute)
    }
    const before = x.push.requests.length
    let answered = 0
    x.push.answers(() => (++answered === 1 ? 502 : 201))
    await (await x.failing()).fail()
    expect(x.push.requests.length - before).toBe(2)
    expect((await x.settings()).devices[0]?.problem).toBeNull()
  })

  test('waits as long as the service asks before the next try, when that is longer', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    const at: number[] = []
    x.push.answers(() => (at.push(performance.now()) === 1 ? { retryAfter: '1' } : 201))
    await (await x.failing()).fail()
    const [first = 0, second = 0] = at
    expect(second - first).toBeGreaterThan(950)
    expect(x.push.messages()).toHaveLength(1)
  })

  test('is given up once it is of no use any more', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    x.push.answers(() => {
      x.skip(25 * hour)
      return 503
    })
    await (await x.failing()).fail()
    expect(x.push.requests).toHaveLength(1)
  })

  test('that hangs holds nothing else up', async () => {
    const x = await world()
    await x.push.subscribe(x.w, x.ann.session)
    let answer = () => {}
    x.push.answers(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(201)
        }),
    )
    const t = await x.failing()
    const before = performance.now()
    expect((await x.post(t.url, '{}')).status).toBe(200)
    await x.round()
    expect(performance.now() - before).toBeLessThan(2_000)
    expect(await x.runs(t.id)).toMatchObject([{ state: 'failed' }])
    answer()
  })

  test('goes no further than the address the browser gave, wherever that sends it', async () => {
    const receiver = createReceiver()
    const host = `127.0.0.1:${receiver.port}`
    const open = createOutbound({
      ...{ own: [{ host: 'aina.example.com', port: 443 }], opened: () => [] },
      allowPrivate: [host],
    })
    receiver.answers(({ path }) =>
      path === '/send'
        ? new Response(null, { status: 307, headers: { location: `http://${host}/elsewhere` } })
        : new Response(),
    )
    // As Aina made it, but to a server of this machine that has no certificate.
    const x = await setup({
      push: { send: (r) => open.send({ ...r, url: `http://${host}/send` }) },
      origins: ['https://aina.example.com'],
    })
    worlds.push(x.w, { close: () => receiver.stop() })
    const d = await pushService().subscribe(x.w, x.ann.session)
    expect(await test_(x, d.id)).toBe('refused')
    expect(receiver.received.map((r) => r.path)).toEqual(['/send'])
  })

  test('goes to no address inside, and nothing that was opened for other things changes that', async () => {
    const x = await setup({
      push: { outbound: { resolve: async () => ['192.168.1.20'] } },
      outbound: { allowPrivate: ['push.example.com:443'] },
      origins: ['https://aina.example.com'],
    })
    worlds.push(x.w)
    const d = await pushService().subscribe(x.w, x.ann.session)
    await x.w.ok(x.ann.session, 'admin.open_address', {
      host: 'push.example.com',
      ports: [443],
      browser: true,
      automation: true,
      terminal: true,
    })
    expect(await x.w.ok(x.ann.session, 'account.push_test', { deviceId: d.id })).toEqual({ problem: 'refused' })
  })
})

describe('one person holds up nobody else', () => {
  test('two of their messages are sent at once, and a third waits while another person’s goes', async () => {
    const x = await world()
    const answers = new Map<string, () => void>()
    x.push.answers((r) => new Promise((resolve) => answers.set(r.url, () => resolve(201))))
    const anns = []
    for (let i = 0; i < 6; i++) anns.push(await x.push.subscribe(x.w, x.w.humanSession(x.ann.id)))
    const bos = await x.push.subscribe(x.w, x.bo.session)
    const [mine, theirs] = [await x.failing('甲'), await x.failing('乙', x.bo.session)]
    for (const t of [mine, theirs]) await x.post(t.url, '{}')
    await x.round()
    await until(() => answers.size === 3)
    // Long enough for a fourth to have gone, were it let.
    await Bun.sleep(30)
    expect(answers.has(bos.endpoint)).toBe(true)
    expect(anns.filter((d) => answers.has(d.endpoint))).toHaveLength(2)
    x.push.answers(() => 201)
    for (const finish of answers.values()) finish()
    await x.settle()
    expect(anns.filter((d) => x.push.messages(d.endpoint).length !== 1)).toEqual([])
  })

  test('someone with too much waiting loses only their own', async () => {
    const x = await world()
    let finish = () => {}
    const answered = new Promise<number>((resolve) => {
      finish = () => resolve(201)
    })
    x.push.answers(() => answered)
    for (let i = 0; i < pushPolicy.devicesEach; i++) await x.push.subscribe(x.w, x.w.humanSession(x.ann.id))
    const bos = await x.push.subscribe(x.w, x.bo.session)
    x.service.answers(() => new Response('no', { status: 400 }))
    // Projects of her own, so that none is merged with another.
    const many = pushPolicy.waitingEach / pushPolicy.devicesEach + 3
    for (let i = 0; i < many; i++) {
      const projectId = await x.w.createProject(x.ann, `專案 ${i}`)
      await x.post((await x.save(x.ann.session, { ...x.broken, name: `${i}` }, projectId)).url, '{}')
    }
    await x.round()
    await x.post((await x.failing('乙', x.bo.session)).url, '{}')
    await x.round()
    finish()
    await x.settle()
    expect(x.push.messages(bos.endpoint)).toHaveLength(1)
    expect(x.push.messages()).toHaveLength(pushPolicy.waitingEach + 1)
  })
})

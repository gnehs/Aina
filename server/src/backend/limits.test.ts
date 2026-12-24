/**
 * What one person, one app or one process may take of the backend program, which serves everyone: places,
 * its memory, and the program itself. For real, like host.test.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { backendWords } from '../core/text-programs'
import { able, act, actor, asked, eventually, held, mac, noEnv, startedBackend, unit, why } from '../testing/backend'
import type { Env, Unit } from './contract'
import type { Sandbox } from './sandbox'

type Started = Awaited<ReturnType<typeof startedBackend>>

const forever = `return env({ kind: 'action', name: 'wait', input: null })`
/** In a program made of `actor`: `s`, the socket boot.ts speaks over. */
const ownSocket = `
const write = net.Socket.prototype.write
const s = await new Promise((done) => {
  net.Socket.prototype.write = function (...a) { done(this); return write.apply(this, a) }
  console.log('x')
})
net.Socket.prototype.write = write
`
const fine: Env = async () => ({ kind: 'value', value: 'fine' })

describe.skipIf(!able)('what everyone shares', () => {
  const running: Started[] = []
  const start = async (...a: Parameters<typeof startedBackend>) => {
    const b = await startedBackend(...a)
    running.push(b)
    expect(await b.runner.problem()).toBeNull()
    return b
  }
  afterEach(async () => {
    for (const b of running.splice(0)) await b.stop()
  })
  const one = (b: Started, who: string, app: string) => act<number>(b.runner, unit(actor, who, app), 'return 1')

  // ——— Places ———

  test('one person’s slow requests in many apps leave places for another, and the rest of them are told it is busy', async () => {
    const b = await start({ total: 4, perApp: 8, queueMs: 1_500 })
    const gate = held()
    const theirs = Array.from({ length: 4 }, (_, i) =>
      why(act(b.runner, unit(actor, 'usr_greedy', `nod_${i}`), forever, gate.env)),
    )
    await eventually(() => gate.calls.length >= 2)
    expect(await one(b, 'usr_good', 'nod_good')).toBe(1)
    expect(gate.calls).toHaveLength(2)
    await eventually(() => b.records.filter((r) => r.failure?.code === 'busy').length === 2)
    gate.release()
    expect((await Promise.all(theirs)).sort()).toEqual(['busy', 'busy', 'ok', 'ok'])
  }, 20_000)

  test('an AI partner’s requests take from its owner’s share, in a process of their own', async () => {
    const b = await start({ total: 4, perApp: 8, queueMs: 1_500 })
    const gate = held()
    const ask = (who: string, app: string) =>
      why(act(b.runner, { ...unit(actor, who, app), share: 'usr_greedy' }, forever, gate.env))
    // The same app for both, which are two processes and all the owner may have.
    const theirs = [ask('usr_greedy', 'nod_a'), ask('agent:one', 'nod_a')]
    await eventually(() => gate.calls.length === 2)
    theirs.push(ask('agent:two', 'nod_b'))
    expect(await one(b, 'usr_good', 'nod_good')).toBe(1)
    expect(await theirs[2]).toBe('busy')
    gate.release()
    expect(await Promise.all(theirs)).toEqual(['ok', 'ok', 'busy'])
  }, 20_000)

  test('an app many people use leaves a place for another app', async () => {
    const b = await start({ total: 3, perApp: 8, queueMs: 1_500 })
    const gate = held()
    const theirs = ['usr_a', 'usr_b', 'usr_c'].map((who) =>
      why(act(b.runner, unit(actor, who, 'nod_loved'), forever, gate.env)),
    )
    await eventually(() => gate.calls.length >= 2)
    expect(await one(b, 'usr_a', 'nod_other')).toBe(1)
    gate.release()
    await Promise.all(theirs)
  }, 20_000)

  test('someone whose turn it is gets a place, though the first in line waits for a full process of their own', async () => {
    const b = await start({ total: 4, perApp: 8, perProcess: 3, queueMs: 8_000 })
    const slow = held()
    const holding = Array.from({ length: 3 }, () =>
      why(act(b.runner, unit(actor, 'usr_greedy', 'nod_slow'), forever, slow.env)),
    )
    await eventually(() => slow.calls.length === 3)
    // Every other place always has a quick request, of the same person or of another who is no better.
    let stop = false
    const quick = async (who: string, app: string) => {
      while (!stop) await why(act(b.runner, unit(actor, who, app), 'await new Promise((r) => setTimeout(r, 300))'))
    }
    const loops: Promise<void>[] = []
    for (const [who, app] of [
      ['usr_greedy', 'nod_quick'],
      ['usr_other', 'nod_quick'],
      ['usr_other', 'nod_second'],
    ] as const) {
      loops.push(quick(who, app))
      await Bun.sleep(100)
      loops.push(quick(who, app))
    }
    await Bun.sleep(800)
    const more = Array.from({ length: 5 }, () =>
      why(act(b.runner, unit(actor, 'usr_greedy', 'nod_slow'), forever, slow.env)),
    )
    await Bun.sleep(100)
    const got = await why(one(b, 'usr_good', 'nod_good'))
    stop = true
    slow.release()
    await Promise.all([...holding, ...more, ...loops])
    expect(got).toBe('ok')
  }, 30_000)

  test('one who has all the places a person may have gives up one of them for the next', async () => {
    const b = await start({ total: 4, perApp: 8, queueMs: 6_000 })
    let stop = false
    const quick = async (app: string) => {
      while (!stop)
        await why(act(b.runner, unit(actor, 'usr_one', app), 'await new Promise((r) => setTimeout(r, 200))'))
    }
    const loops: Promise<void>[] = []
    for (const app of ['nod_a', 'nod_b']) {
      loops.push(quick(app))
      await Bun.sleep(80)
      loops.push(quick(app))
    }
    await Bun.sleep(500)
    const got = await why(one(b, 'usr_one', 'nod_c'))
    stop = true
    await Promise.all(loops)
    expect(got).toBe('ok')
  }, 20_000)

  // ——— Memory ———

  test('a process that asks and does not read is not listened to until it does, and then is answered all of it', async () => {
    const b = await start()
    // Frames as boot.ts sends them, on its own socket, which is not read meanwhile.
    const flood = `
      ${ownSocket}
      s.pause()
      const frame = (call) => {
        const head = Buffer.from(JSON.stringify({ t: 'env', run: 'none', call, asked: { kind: 'action', name: 'x', input: null } }))
        const lengths = Buffer.alloc(8)
        lengths.writeUInt32BE(head.length, 0)
        return Buffer.concat([lengths, head])
      }
      let sent = 0
      const until = Date.now() + 3000
      while (Date.now() < until) {
        const some = Buffer.concat(Array.from({ length: 500 }, () => frame(1000000 + sent++)))
        if (s.write(some)) continue
        await Promise.race([new Promise((r) => s.once('drain', r)), new Promise((r) => setTimeout(r, until - Date.now()))])
      }
      let answers = 0
      s.on('data', (d) => { answers += d.toString('latin1').split('"over"').length - 1 })
      s.resume()
      const end = Date.now() + 10000
      while (answers < sent * 0.99 && Date.now() < end) await new Promise((r) => setTimeout(r, 50))
      return { sent, answers }`
    const before = process.memoryUsage.rss()
    let peak = before
    const looking = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage.rss())
    }, 20)
    const got = await Promise.all(
      ['usr_a', 'usr_b'].map((who) => act<{ sent: number; answers: number }>(b.runner, unit(actor, who), flood)),
    )
    clearInterval(looking)
    for (const { sent, answers } of got) {
      expect(sent).toBeLessThan(60_000)
      // One that is cut in two pieces is not counted.
      expect(answers).toBeGreaterThanOrEqual(sent * 0.99)
    }
    expect((peak - before) / 1024 / 1024).toBeLessThan(150)
  }, 40_000)

  test('what is kept for one person has an end, and others are served', async () => {
    // Little, since it has to arrive before anything gives up waiting: a socket of a busy Mac takes 8 MB in a second.
    const b = await start({ perProcess: 40, keptEach: 4 << 20 })
    const upload = (u: Unit) =>
      why(b.runner.fetch(u, asked('/', { method: 'POST', body: new Uint8Array(256 << 10) }), noEnv))
    const never = unit('await new Promise(() => {})\nexport default { fetch() {} }', 'usr_greedy')
    const theirs = Array.from({ length: 20 }, () => upload(never))
    await eventually(() => b.records.length === 4)
    expect(b.records.map((r) => r.failure?.code)).toEqual(['busy', 'busy', 'busy', 'busy'])
    expect(await upload(unit('export default { fetch: () => new Response() }', 'usr_good'))).toBe('ok')
    await b.runner.end((k) => k.who === 'usr_greedy', 0)
    await Promise.all(theirs)
  }, 40_000)

  // Through the sockets of a Mac so much takes too long to pile up.
  test.skipIf(mac)(
    'nor is more kept of answers a process does not read',
    async () => {
      // The request lasts until all ten are decided, however long 100 MB takes here.
      const b = await start({ answerMs: 110_000 })
      const last = Promise.withResolvers<number>()
      let calls = 0
      const big: Env = async (call) => {
        if (++calls === 10 && call.kind === 'action') last.resolve(Number(call.input))
        return { kind: 'value', value: 'x'.repeat(10 << 20) }
      }
      const answers = act<string[]>(
        b.runner,
        unit(actor, 'usr_greedy'),
        `${ownSocket}
       const mayRead = new Promise((r) => process.once('SIGUSR2', r))
       const awake = setInterval(() => {}, 1000)
       s.pause()
       const calls = Array.from({ length: 10 }, () => env({ kind: 'action', name: 'big', input: process.pid }))
       await mayRead
       clearInterval(awake)
       s.resume()
       return (await Promise.all(calls)).map((a) => a.code ?? a.kind)`,
        big,
      )
      const pid = await last.promise
      await Bun.sleep(0)
      // What aina sends arrives in its order: with this answered, the program has decided about all ten.
      expect(await b.runner.problem()).toBeNull()
      process.kill(pid, 'SIGUSR2')
      const kinds = await answers
      expect(kinds.filter((k) => k === 'busy').length).toBeGreaterThanOrEqual(2)
      expect(kinds.filter((k) => k === 'value').length).toBeGreaterThanOrEqual(6)
    },
    120_000,
  )

  test('answers with a waitUntil that does not end are not piled up without end', async () => {
    const b = await start({ perProcess: 1, queueMs: 1_000 })
    const gate = held()
    const u = unit(actor, 'usr_greedy')
    const after = `context.waitUntil(env({ kind: 'action', name: 'wait', input: null })); return 1`
    for (let i = 0; i < 5; i++) expect(await act<number>(b.runner, u, after, gate.env)).toBe(1)
    expect(await why(act(b.runner, u, after, gate.env))).toBe('busy')
    expect(await one(b, 'usr_good', 'nod_good')).toBe(1)
    gate.release()
    await eventually(() => b.records.length === 7)
    expect(await act<number>(b.runner, u, 'return 1')).toBe(1)
  }, 20_000)

  // ——— One mistake, one failure ———

  test('what is too large to be sent fails alone and says why', async () => {
    const b = await start()
    const u = unit(`
      export default {
        async fetch(request, env) {
          const { pathname } = new URL(request.url)
          if (pathname === '/wait') return Response.json(await env({ kind: 'action', name: 'wait', input: null }))
          if (pathname === '/error') return Response.error()
          if (pathname === '/headers') return new Response('', { headers: { 'x-long': 'x'.repeat(40000) } })
          const connect = { kind: 'connect', connection: 'c', method: 'POST', path: '/', headers: [], body: null }
          const call = {
            '/input': { kind: 'action', name: 'save', input: 'x'.repeat(6 << 20) },
            '/body': { ...connect, body: new Uint8Array(6 << 20) },
            '/path': { ...connect, path: '/' + 'x'.repeat(9000) },
            '/deep': { kind: 'action', name: 'save', input: JSON.parse('['.repeat(2000) + ']'.repeat(2000)) },
            '/fits': { ...connect, body: new Uint8Array(4 << 20) },
          }[pathname]
          return Response.json(await env(call))
        },
      }`)
    const gate = held()
    const beside = b.runner.fetch(u, asked('/wait'), gate.env)
    await eventually(() => gate.calls.length === 1)
    const says = async (path: string) => new Response((await b.runner.fetch(u, asked(path), fine)).body).json()
    const tooLarge = { kind: 'failed', code: 'too_large', message: backendWords.callTooLarge(5) }
    expect(await says('/input')).toEqual(tooLarge)
    expect(await says('/body')).toEqual(tooLarge)
    const badCall = { kind: 'failed', code: 'invalid', message: backendWords.badCall(8192, 32, 1000) }
    expect(await says('/path')).toEqual(badCall)
    expect(await says('/deep')).toEqual(badCall)
    expect(await says('/fits')).toEqual({ kind: 'value', value: 'fine' })
    for (const path of ['/error', '/headers']) {
      const said = b.runner.fetch(u, asked(path), noEnv).then(String, String)
      expect(await said).toContain(`threw: Error: ${backendWords.badResponse(32)}`)
    }
    gate.release()
    expect((await beside).status).toBe(200)
  }, 30_000)

  test('an answer of aina that is too large to be sent fails the call, and not without a word', async () => {
    const b = await start()
    const big: Env = async () => ({ kind: 'value', value: 'x'.repeat(65 << 20) })
    const got = act(b.runner, unit(actor), `return env({ kind: 'action', name: 'big', input: null })`, big)
    expect(await got).toEqual({ kind: 'failed', code: 'too_large', message: backendWords.answerTooLarge(64) })
  }, 30_000)

  test('data nested without end ends the process that sends it, and keeps no one waiting', async () => {
    const b = await start()
    const other = unit(actor, 'usr_other')
    await act(b.runner, other, 'return 1')
    const calls: string[] = []
    const env: Env = async (call) => {
      calls.push(call.kind)
      return { kind: 'value', value: 'fine' }
    }
    // Written past what boot.ts checks.
    const nested = `
      const write = net.Socket.prototype.write
      net.Socket.prototype.write = function (x, ...more) {
        const said = JSON.parse(x.toString('utf8', 8, 8 + x.readUInt32BE(0)))
        if (said.t !== 'env') return write.call(this, x, ...more)
        const input = '['.repeat(300000) + ']'.repeat(300000)
        const deep = JSON.stringify({ ...said, asked: { ...said.asked, input: 0 } }).replace('"input":0', '"input":' + input)
        const lengths = Buffer.alloc(8)
        lengths.writeUInt32BE(deep.length, 0)
        return write.call(this, Buffer.concat([lengths, Buffer.from(deep)]))
      }
      return Promise.all(Array.from({ length: 10 }, () => env({ kind: 'action', name: 'deep', input: null })))`
    const ended = why(act(b.runner, unit(actor), nested, env))
    let longest = 0
    let over = false
    void ended.then(() => {
      over = true
    })
    while (!over) {
      const from = Date.now()
      await act(b.runner, other, 'return 1')
      longest = Math.max(longest, Date.now() - from)
    }
    expect(await ended).toBe('crashed')
    expect(calls).toEqual([])
    expect(longest).toBeLessThan(1_000)
  }, 60_000)

  // ——— The program goes on ———

  test('when a limit is changed and trying it goes wrong, it says so, runs on, and tries again', async () => {
    let full = false
    const over: { process?: { cpuSeconds: number } } = {}
    const sandboxed = (s: Sandbox): Sandbox => ({
      ...s,
      trial() {
        if (full) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
        return s.trial()
      },
    })
    const b = await start(over, { sandboxed })
    const gate = held()
    const beside = act(b.runner, unit(actor), forever, gate.env)
    await eventually(() => gate.calls.length === 1)
    full = true
    over.process = { cpuSeconds: 50 }
    b.runner.settingsChanged()
    expect(await b.runner.problem()).toBe(backendWords.cannot_start)
    expect(b.logged.some((m) => m.includes('ENOSPC'))).toBe(true)
    gate.release()
    expect(await beside).toEqual({ kind: 'value', value: 'let go' })
    full = false
    expect(await b.runner.problem()).toBeNull()
    expect(await one(b, 'usr_good', 'nod_good')).toBe(1)
  }, 30_000)

  test('a process whose folder cannot be looked through does not end the program', async () => {
    const b = await start()
    const gate = held()
    const hidden = why(
      act(
        b.runner,
        unit(actor, 'usr_bad'),
        `process.chdir(os.tmpdir())
         // Until the system itself says that the path is too long.
         try {
           for (let i = 0; i < 25; i++) { const d = 'd'.repeat(250); fs.mkdirSync(d); process.chdir(d) }
         } catch {}
         ${forever}`,
        gate.env,
      ),
    )
    await eventually(() => gate.calls.length === 1)
    await Bun.sleep(1_500)
    expect(await one(b, 'usr_good', 'nod_good')).toBe(1)
    gate.release()
    await hidden
    await b.runner.end(() => true, 0)
    // Its folder is gone, however deep it went.
    expect(b.logged.filter((m) => m.includes('ENAMETOOLONG'))).toEqual([])
    expect(readdirSync(mac ? b.dir : b.runtime).filter((n) => /^\d+$/.test(n))).toEqual([])
    expect(await b.runner.problem()).toBeNull()
  }, 30_000)
})

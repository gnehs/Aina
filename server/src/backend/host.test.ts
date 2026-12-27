/**
 * The backend program for real: requests, answers, `env`, `waitUntil`, limits and taking turns, on whatever
 * this machine offers. A Mac uses `sandbox-exec`. Linux needs root and the capabilities in compose.yaml, so
 * there these tests are skipped unless `bun run --cwd server test:terminal` runs them.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { backendWords } from '../core/text-programs'
import {
  able,
  act,
  actor,
  asked,
  bytes,
  codeOf,
  eventually,
  held,
  mac,
  noEnv,
  startedBackend,
  textOf,
  unit,
  why,
} from '../testing/backend'
import type { Env, EnvCall, RunFailure, Unit } from './contract'
import { createBackendRunner } from './runner'
import type { Sandbox } from './sandbox'

type Started = Awaited<ReturnType<typeof startedBackend>>

test.skipIf(!able)('once it has stopped nothing runs, also when it was still trying the limits', async () => {
  let there = 0
  const sandboxed = (s: Sandbox): Sandbox => ({
    ...s,
    async start(...of) {
      there++
      const box = await s.start(...of)
      return { ...box, end: () => box.end().finally(() => there--) }
    },
  })
  const b = await startedBackend({}, { sandboxed })
  expect(there).toBe(1)
  await b.host.stop()
  expect(there).toBe(0)
  await b.stop()
})

describe.skipIf(!able)('the backend program', () => {
  let b: Started
  beforeAll(async () => {
    // Enough for one person, who gets half of the places, to have a process of each kind.
    b = await startedBackend({}, { folders: 12 })
  })
  afterAll(async () => {
    await b?.stop()
  })
  afterEach(async () => {
    await b.runner.end(() => true, 0)
  })

  test('passes its own check here', async () => {
    expect(await b.runner.problem()).toBeNull()
  })

  test('gets the request as it was sent, and its answer comes back with what happened kept', async () => {
    const source = `export default {
      async fetch(request) {
        console.log('seen', request.method)
        console.error('and this')
        const headers = [['content-type', 'text/plain'], ['x-twice', 'a'], ['set-cookie', 'a=1'], ['set-cookie', 'b=2']]
        const said = [request.method, request.url, request.headers.get('x-mine'), await request.text()]
        return new Response(said.join(' '), { status: 201, headers })
      },
    }`
    const u = unit(source)
    const a = await b.runner.fetch(
      u,
      asked('/api/albums?page=2&q=%E4%B8%AD', { method: 'PUT', headers: [['X-Mine', 'yes']], body: bytes('你好') }),
      noEnv,
    )
    expect(a.status).toBe(201)
    // Cookies stay apart from one another: aina takes them out one by one.
    expect(a.headers.map(([name, value]) => `${name}: ${value}`).sort()).toEqual([
      'content-type: text/plain',
      'set-cookie: a=1',
      'set-cookie: b=2',
      'x-twice: a',
    ])
    expect(await textOf(a)).toBe('PUT http://app.invalid/api/albums?page=2&q=%E4%B8%AD yes 你好')
    const record = await eventually(() => b.records.at(-1))
    expect(record).toMatchObject({
      unit: { app: u.app, build: u.build, who: u.who, mode: 'live' },
      what: { kind: 'fetch', method: 'PUT', path: '/api/albums' },
      status: 201,
      failure: null,
      finished: true,
      output: 'seen PUT\nand this\n',
    })
    // A Mac does not say at every request.
    if (!mac) expect(record.memoryMb).toBeGreaterThan(1)
  })

  test('large bodies go both ways in pieces', async () => {
    const u = unit(`export default {
      async fetch(request) {
        const got = new Uint8Array(await request.arrayBuffer())
        let n = 0
        return new Response(new ReadableStream({
          pull(c) {
            c.enqueue(new Uint8Array(1024 * 1024).fill(n))
            if (++n === 20) c.close()
          },
        }), { headers: { 'x-got': String(got.length) + ' ' + got.at(-1) } })
      },
    }`)
    const a = await b.runner.fetch(
      u,
      asked('/', { method: 'POST', body: new Uint8Array(4 * 1024 * 1024).fill(7) }),
      noEnv,
    )
    expect(new Map(a.headers).get('x-got')).toBe(`${4 * 1024 * 1024} 7`)
    const got = new Uint8Array(await new Response(a.body).arrayBuffer())
    expect([got.length, got[0], got.at(-1)]).toEqual([20 * 1024 * 1024, 0, 19])
  })

  test('an answer is pulled as it is read, and stops when nobody reads it any more', async () => {
    const u = unit(actor)
    const endless = unit(
      `
      let made = 0, stopped = false
      export default {
        fetch(request) {
          if (request.url.endsWith('/state')) return Response.json({ made, stopped, gone: globalThis.gone === true })
          request.signal.addEventListener('abort', () => (globalThis.gone = true))
          return new Response(new ReadableStream({
            pull(c) { made++; c.enqueue(new Uint8Array(1000)) },
            cancel() { stopped = true },
          }))
        },
      }`,
      u.who,
      'nod_endless',
    )
    const a = await b.runner.fetch(endless, asked(), noEnv)
    const reader = a.body.getReader()
    await reader.read()
    await Bun.sleep(100)
    const state = async () => JSON.parse(await textOf(await b.runner.fetch(endless, asked('/state'), noEnv)))
    const made = (await state()).made
    expect(made).toBeLessThan(10)
    await reader.cancel()
    await eventually(async () => {
      const s = await state()
      return s.stopped && s.gone
    })
  })

  test('the browser going away tells the program, and waitUntil still gets its time', async () => {
    const u = unit(`export default {
      async fetch(request, env, context) {
        const gone = new Promise((done) => request.signal.addEventListener('abort', done))
        context.waitUntil(gone.then(() => env({ kind: 'action', name: 'after', input: 1 })))
        await env({ kind: 'action', name: 'begun', input: 1 })
        await gone
        return new Response('nobody reads this')
      },
    }`)
    const calls: EnvCall[] = []
    const stop = new AbortController()
    const answer = why(
      b.runner.fetch(u, asked('/', { signal: stop.signal }), async (call) => {
        calls.push(call)
        return { kind: 'value', value: null }
      }),
    )
    await eventually(() => calls.length === 1)
    stop.abort()
    expect(await answer).toBe('timeout')
    await eventually(() => calls.length === 2)
  })

  test('env reaches aina: actions and connections, with bodies both ways, and what failed', async () => {
    const calls: EnvCall[] = []
    const env: Env = async (call) => {
      calls.push(call)
      if (call.kind === 'action') {
        if (call.name === 'no') return { kind: 'failed', code: 'not_found', message: '找不到' }
        if (call.name === 'breaks') throw new Error('inside aina')
        return { kind: 'value', value: { rows: [call.input, '中'] } }
      }
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(bytes('photo '))
          c.enqueue(new Uint8Array(600 * 1024).fill(65))
          c.close()
        },
      })
      return { kind: 'response', status: 206, headers: [['content-type', 'image/jpeg']], body }
    }
    const got = await act(
      b.runner,
      unit(actor),
      `const value = await env({ kind: 'action', name: 'query', input: { sql: 'select 1' } })
       const no = await env({ kind: 'action', name: 'no', input: null })
       const broke = await env({ kind: 'action', name: 'breaks', input: null })
       const a = await env({ kind: 'connect', connection: 'immich', method: 'POST', path: '/search?x=1',
         headers: [['accept', 'image/*']], body: new TextEncoder().encode('{}'),
         standIns: { username: '${'0a'.repeat(16)}', '身分證字號': '${'0b'.repeat(16)}', ['__proto__']: '${'0c'.repeat(16)}' } })
       const signs = (standIns) => env({ kind: 'connect', connection: 'bank', method: 'POST', path: '/', headers: [],
         body: null, standIns })
       const eleven = Object.fromEntries(Array.from({ length: 11 }, (_, i) => ['f' + i, i.toString(16).repeat(32)]))
       const refused = [await signs(eleven), await signs({ ['x'.repeat(65)]: '${'0d'.repeat(16)}' })]
       const text = await new Response(a.body).text()
       return { value: value.value, no, broke, status: a.status, headers: a.headers, start: text.slice(0, 8), size: text.length,
         refused: refused.map((r) => r.code) }`,
      env,
    )
    expect(got).toEqual({
      value: { rows: [{ sql: 'select 1' }, '中'] },
      no: { kind: 'failed', code: 'not_found', message: '找不到' },
      broke: { kind: 'failed', code: 'internal', message: '' },
      status: 206,
      headers: [['content-type', 'image/jpeg']],
      start: 'photo AA',
      size: 6 + 600 * 1024,
      // By the process itself: said to the program, and the process and its other requests go on.
      refused: ['invalid', 'invalid'],
    })
    expect(calls).toHaveLength(4)
    const signed = calls[3]?.kind === 'connect' ? (calls[3].standIns ?? {}) : {}
    expect(Object.entries(signed)).toEqual([
      ['username', '0a'.repeat(16)],
      ['身分證字號', '0b'.repeat(16)],
      ['__proto__', '0c'.repeat(16)],
    ])
    expect(calls[3]).toEqual({
      kind: 'connect',
      connection: 'immich',
      method: 'POST',
      path: '/search?x=1',
      headers: [['accept', 'image/*']],
      body: bytes('{}'),
      standIns: signed,
    })
  })

  test('a file comes to the program whole, and one it does not read out is let go with the run', async () => {
    const content = new Uint8Array(1024 * 1024 + 7).map((_, n) => n % 251)
    const wanted: unknown[] = []
    let letGo = 0
    const env: Env = async (call) => {
      wanted.push(call)
      let at = 0
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          if (at >= content.length) return c.close()
          c.enqueue(content.slice(at, at + 400_000))
          at += 400_000
        },
        cancel() {
          letGo++
        },
      })
      return { kind: 'response', status: 200, headers: [['content-type', 'application/wasm']], body }
    }
    const got = await act(
      b.runner,
      unit(actor),
      `const whole = await env({ kind: 'file', id: 'fil_one', version: 2 })
       const all = new Uint8Array(await new Response(whole.body).arrayBuffer())
       const half = await env({ kind: 'file', id: 'fil_two', version: null })
       await half.body.getReader().read()
       const bad = await env({ kind: 'file', id: 'x'.repeat(101), version: null })
       return { length: all.length, same: all.every((v, n) => v === n % 251), bad: bad.code }`,
      env,
    )
    expect(got).toEqual({ length: content.length, same: true, bad: 'invalid' })
    expect(wanted).toEqual([
      { kind: 'file', id: 'fil_one', version: 2 },
      { kind: 'file', id: 'fil_two', version: null },
    ])
    await eventually(() => letGo === 1)
  })

  test('a call of env that is given up is given up in aina too', async () => {
    let given: AbortSignal | null = null
    const env: Env = (_call, signal) => {
      given = signal
      return new Promise(() => undefined)
    }
    const got = await act(
      b.runner,
      unit(actor),
      `const stop = new AbortController()
       setTimeout(() => stop.abort(), 200)
       return env({ kind: 'action', name: 'slow', input: null }, stop.signal).then(() => 'answered', (e) => e.name)`,
      env,
    )
    expect(got).toBe('AbortError')
    await eventually(() => (given as AbortSignal | null)?.aborted)
  })

  test('once a run is over nothing it kept can ask aina for anything', async () => {
    const u = unit(actor)
    const calls: string[] = []
    const env: Env = async (call) => {
      calls.push(call.kind === 'action' ? call.name : call.kind)
      return { kind: 'value', value: 'ok' }
    }
    const first = await act(
      b.runner,
      u,
      `keep.env = env
       keep.late = []
       setTimeout(async () => keep.late.push(await env({ kind: 'action', name: 'from a timer', input: null })), 300)
       return (await env({ kind: 'action', name: 'in time', input: null })).value`,
      env,
    )
    expect(first).toBe('ok')
    await Bun.sleep(500)
    const later = await act(
      b.runner,
      u,
      `return [...keep.late, await keep.env({ kind: 'action', name: 'with the env of the run before', input: null })]`,
    )
    expect(later).toEqual([
      { kind: 'failed', code: 'over', message: '' },
      { kind: 'failed', code: 'over', message: '' },
    ])
    expect(calls).toEqual(['in time'])
  })

  test('waitUntil runs on after the answer, can still use env, and holds up nobody', async () => {
    const u = unit(actor)
    const calls: string[] = []
    const env: Env = async (call) => {
      if (call.kind === 'action') calls.push(call.name)
      return { kind: 'value', value: null }
    }
    const before = b.records.length
    await act(
      b.runner,
      u,
      `context.waitUntil((async () => {
         await new Promise((r) => setTimeout(r, 300))
         context.waitUntil(env({ kind: 'action', name: 'added while waiting', input: null }))
         await env({ kind: 'action', name: 'after the answer', input: null })
       })())`,
      env,
    )
    expect(calls).toEqual([])
    expect(await act(b.runner, u, 'return 1')).toBe(1)
    await eventually(() => b.records.length === before + 2)
    expect(calls.sort()).toEqual(['added while waiting', 'after the answer'])
    expect(b.records.at(-1)).toMatchObject({ finished: true, failure: null })
    expect(b.records.at(-1)?.ms).toBeGreaterThanOrEqual(300)
  })

  test('scheduled is called with its time, and resolves when all of it is done', async () => {
    const calls: EnvCall[] = []
    const env: Env = async (call) => {
      calls.push(call)
      return { kind: 'value', value: null }
    }
    const u = unit(`export default {
      async scheduled(controller, env, context) {
        console.log('tick', controller.cron, controller.scheduledTime)
        context.waitUntil(new Promise((r) => setTimeout(r, 200)).then(() =>
          env({ kind: 'action', name: 'later', input: controller.cron })))
        if (controller.cron === 'bad') throw new Error('not today')
      },
    }`)
    await b.runner.scheduled(u, { cron: '*/5 * * * *', scheduledTime: 1234 }, env)
    expect(calls).toEqual([{ kind: 'action', name: 'later', input: '*/5 * * * *' }])
    expect(b.records.at(-1)).toMatchObject({
      what: { kind: 'scheduled' },
      status: null,
      failure: null,
      output: 'tick */5 * * * * 1234\n',
    })
    const bad = await b.runner.scheduled(u, { cron: 'bad', scheduledTime: 1 }, env).then(
      () => null,
      (e: unknown) => e as RunFailure,
    )
    expect([bad?.code, bad?.detail.includes('not today')]).toEqual(['threw', true])
  })

  test('what a program throws is told with its line in the program', async () => {
    const u = unit(
      `export default {
  fetch(request) {
    if (request.url.endsWith('/late')) {
      return new Response(new ReadableStream({
        pull(c) { c.enqueue(new Uint8Array(1)); throw new Error('half way') },
      }))
    }
    throw new TypeError('no albums')
  },
}`,
    )
    const thrown = await b.runner.fetch(u, asked(), noEnv).then(
      () => null,
      (e: unknown) => e as RunFailure,
    )
    expect(thrown?.code).toBe('threw')
    expect(thrown?.detail).toContain('TypeError: no albums')
    expect(thrown?.detail).toContain('server.js:8:')
    expect(await why(b.runner.scheduled(u, { cron: '* * * * *', scheduledTime: 0 }, noEnv))).toBe('threw')
    const late = await b.runner.fetch(u, asked('/late'), noEnv)
    expect(await why(textOf(late))).toBe('threw')
    // The process lives on: one request's mistake is not the next one's.
    expect(await why(b.runner.fetch(u, asked(), noEnv))).toBe('threw')
  })

  test('a mistake nobody waits for is printed and takes no other request with it', async () => {
    const u = unit(actor)
    const got = await act(
      b.runner,
      u,
      `Promise.reject(new Error('forgotten'))
       setTimeout(() => { throw new Error('from a timer') }, 10)
       await new Promise((r) => setTimeout(r, 100))
       return 'alive'`,
    )
    expect(got).toBe('alive')
    await eventually(() => b.records.at(-1)?.output.includes('from a timer'))
    expect(b.records.at(-1)?.output).toContain('Unhandled rejection: Error: forgotten')
  })

  test('trying a program out loads it in isolation and calls no handler', async () => {
    const tried = async (source: string) => {
      const program = bytes(source)
      return b.runner.tryOut(codeOf(program), program)
    }
    expect(await tried(`export default { fetch() { throw new Error('called') } }`)).toEqual({ ok: true })
    expect(await tried(`export default { scheduled() {} }`)).toEqual({ ok: true })
    for (const [source, said] of [
      ['export default {', 'Expected identifier'],
      [`throw new Error('at load'); export default { fetch() {} }`, 'at load'],
      ['export default {}', 'neither fetch nor scheduled'],
      [`import 'left-pad'; export default { fetch() {} }`, 'left-pad'],
    ] as const) {
      const result = await tried(source)
      expect([source, result.ok || result.detail]).toEqual([source, expect.stringContaining(said)])
    }
  })

  test('one who asked for the program and left does not take the others with them', async () => {
    const u = unit(actor)
    const slow: Unit = { ...u, source: () => Bun.sleep(300).then(u.source) }
    const stop = new AbortController()
    const first = why(
      b.runner.fetch(slow, asked('/', { method: 'POST', body: bytes('return 1'), signal: stop.signal }), noEnv),
    )
    const second = act<number>(b.runner, slow, 'return 2')
    await Bun.sleep(50)
    stop.abort()
    expect(await first).toBe('timeout')
    // Another process ends while the program is still on its way.
    await act(b.runner, unit(actor, 'usr_two'), 'return 3')
    await b.runner.end((k) => k.who === 'usr_two', 0)
    expect(await second).toBe(2)
  })

  test('another person, version or mode never shares a process', async () => {
    const count = 'return (keep.n = (keep.n ?? 0) + 1)'
    const u = unit(actor)
    const others = [
      u,
      unit(actor, 'usr_two'),
      unit(actor, 'usr_one', 'nod_other'),
      unit(`${actor}\n// next version`),
      unit(actor, 'usr_one', 'nod_app', 'preview'),
      unit(actor, 'usr_one', 'nod_app', 'dev'),
    ]
    // Each has more to do until the end, so that none rests so long that its process is gone.
    const gate = held()
    const busy = `context.waitUntil(env({ kind: 'action', name: 'wait', input: null })); ${count}`
    for (const x of others) expect(await act<number>(b.runner, x, busy, gate.env)).toBe(1)
    for (const x of others) expect(await act<number>(b.runner, x, count)).toBe(2)
    gate.release()
  })

  test('ending at once cuts what runs; with grace it finishes first and what is new gets another process', async () => {
    const u = unit(actor)
    const gate = held()
    const cut = why(act(b.runner, u, `return env({ kind: 'action', name: 'wait', input: null })`, gate.env))
    await eventually(() => gate.calls.length === 1)
    await b.runner.end((k) => k.app === u.app, 0)
    expect(await cut).toBe('crashed')

    const next = held()
    const kept = act(b.runner, u, `return (await env({ kind: 'action', name: 'wait', input: null })).value`, next.env)
    await eventually(() => next.calls.length === 1)
    let ended = false
    const ending = b.runner
      .end((k) => k.app === u.app, 20_000)
      .then(() => {
        ended = true
      })
    expect(await act<number>(b.runner, u, 'return (keep.n = (keep.n ?? 0) + 1)')).toBe(1)
    expect(await act<number>(b.runner, unit(actor, 'usr_one', 'nod_other'), 'return 1')).toBe(1)
    await Bun.sleep(300)
    expect(ended).toBe(false)
    next.release()
    expect(await kept).toBe('let go')
    await ending
    expect(await act<number>(b.runner, u, 'return 1')).toBe(1)

    const stuck = held()
    const slow = why(act(b.runner, u, `return env({ kind: 'action', name: 'wait', input: null })`, stuck.env))
    await eventually(() => stuck.calls.length === 1)
    const from = Date.now()
    await b.runner.end(() => true, 500)
    expect(Date.now() - from).toBeGreaterThanOrEqual(450)
    expect(await slow).toBe('crashed')
  })
})

describe.skipIf(!able)('its limits', () => {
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

  const loop = 'for (;;) {}'
  const forever = `return env({ kind: 'action', name: 'wait', input: null })`
  const other = unit(actor, 'usr_one', 'nod_other')

  test('a request that has not begun to answer in time takes its process with it, and no one else’s', async () => {
    // Longer than this machine takes to start one and have its answer, as the last two have to.
    const { runner } = await start()
    const from = performance.now()
    await act(runner, other, 'return 1')
    const b = await start({ answerMs: Math.max(700, 4 * (performance.now() - from)) })
    const u = unit(actor)
    const gate = held()
    const beside = why(act(b.runner, u, forever, gate.env))
    await eventually(() => gate.calls.length === 1)
    expect(await why(act(b.runner, u, loop))).toBe('crashed')
    expect(await beside).toBe('timeout')
    expect(await act<number>(b.runner, other, 'return 1')).toBe(1)
    expect(await act<number>(b.runner, u, 'return 2')).toBe(2)
  })

  test('one person’s requests share a process, which is gone some time after the last', async () => {
    const b = await start({ idleMs: 800 })
    const u = unit(actor)
    let read = 0
    const counted: Unit = {
      ...u,
      source: () => {
        read++
        return u.source()
      },
    }
    const count = 'return (keep.n = (keep.n ?? 0) + 1)'
    expect(await act<number>(b.runner, counted, count)).toBe(1)
    expect(await act<number>(b.runner, counted, count)).toBe(2)
    await Bun.sleep(400)
    expect(await act<number>(b.runner, counted, count)).toBe(3)
    expect(read).toBe(1)
    await Bun.sleep(1_200)
    expect(await act<number>(b.runner, counted, count)).toBe(1)
    expect(read).toBe(2)
  }, 15_000)

  test('an answer that does not end in time is cut off', async () => {
    const b = await start({ streamMs: 800 })
    const u = unit(`export default {
      fetch: () => new Response(new ReadableStream({
        async pull(c) { await new Promise((r) => setTimeout(r, 100)); c.enqueue(new Uint8Array(1)) },
      })),
    }`)
    const a = await b.runner.fetch(u, asked(), noEnv)
    expect(await why(textOf(a))).toBe('timeout')
  })

  test('waitUntil has its time and no more', async () => {
    const b = await start({ afterMs: 500 })
    const gate = held()
    await act(b.runner, unit(actor), `context.waitUntil(env({ kind: 'action', name: 'never', input: null }))`, gate.env)
    const record = await eventually(() => b.records.at(-1))
    expect(record).toMatchObject({ status: 200, failure: null, finished: false })
    expect(record.ms).toBeGreaterThanOrEqual(450)
  })

  test('scheduled has its own time', async () => {
    const b = await start({ scheduledMs: 500 })
    const u = unit('export default { scheduled: () => new Promise(() => {}) }')
    expect(await why(b.runner.scheduled(u, { cron: '* * * * *', scheduledTime: 0 }, noEnv))).toBe('timeout')
  })

  test('a process that uses up its CPU time is ended, and replaced when half of it is used', async () => {
    // Starting takes some too, and on a slow machine as much as two seconds: enough is left after it.
    const spent = `const used = process.cpuUsage(); return (used.user + used.system) / 1_000_000`
    const cpuSeconds = Math.max(1, Math.ceil(4 * (await act<number>((await start()).runner, other, spent))))
    const b = await start({ process: { cpuSeconds } })
    const u = unit(actor)
    // By the CPU time it has really had, however busy the machine is. Asked seldom: asking costs some itself.
    const first = await act<number>(
      b.runner,
      u,
      `let n = 0
       for (;;) {
         for (let i = 0; i < 3_000_000; i++) n += i
         const used = process.cpuUsage()
         if (used.user + used.system > ${0.6 * cpuSeconds * 1_000_000}) return n && process.pid
       }`,
    )
    await eventually(async () => (await act<number>(b.runner, u, 'return process.pid')) !== first)
    expect(await why(act(b.runner, u, loop))).toBe('crashed')
    expect(await act<number>(b.runner, other, 'return 1')).toBe(1)
  }, 30_000)

  test('memory: a program that takes too much fails alone', async () => {
    const b = await start({ process: { memoryMb: 320 } })
    const u = unit(actor)
    const hog = `const all = []
      for (;;) all.push(new Uint8Array(16 * 1024 * 1024).fill(1))`
    expect(['threw', 'crashed']).toContain(await why(act(b.runner, u, hog)))
    // The record comes when all of the run is done, which may be after its answer.
    expect((await eventually(() => b.records.at(-1)))?.failure?.detail).toMatch(/memory|SIG/i)
    expect(await act<number>(b.runner, other, 'return 1')).toBe(1)
  }, 30_000)

  // On Linux its folder is no larger than it may fill: backend/shared.test.ts.
  test.if(mac)('on a Mac a process that fills its folder for temporary files is ended', async () => {
    const b = await start()
    const gate = held()
    const full = why(
      act(
        b.runner,
        unit(actor),
        `const piece = new Uint8Array(30 * 1024 * 1024)
         for (let i = 0; i < 4; i++) fs.writeFileSync(os.tmpdir() + '/' + i, piece)
         ${forever}`,
        gate.env,
      ),
    )
    expect(await full).toBe('crashed')
    expect(b.records.at(-1)?.failure?.detail).toContain('temporary files')
  })

  test('places: so many requests at once in a process, processes for an app and in all, then a wait, then busy', async () => {
    const b = await start({ perProcess: 2, perApp: 2, total: 3, queueMs: 600 })
    const gate = held()
    const hold = (who: string, app = 'nod_app') => act(b.runner, unit(actor, who, app), forever, gate.env)
    const running = [hold('usr_one'), hold('usr_one'), hold('usr_two')]
    await eventually(() => gate.calls.length === 3)
    // Its own process is full; the app has its two processes.
    expect(await Promise.all([why(hold('usr_one')), why(hold('usr_three'))])).toEqual(['busy', 'busy'])
    // Another app still has a place, and then all are taken.
    running.push(hold('usr_one', 'nod_second'))
    await eventually(() => gate.calls.length === 4)
    expect(await why(hold('usr_one', 'nod_third'))).toBe('busy')
    expect(b.records.filter((r) => r.failure?.code === 'busy')).toHaveLength(3)
    gate.release()
    expect(await Promise.all(running)).toEqual(Array(4).fill({ kind: 'value', value: 'let go' }))
    // An idle process gives its place to one who needs it, without waiting out its two seconds.
    const from = Date.now()
    expect(await act<number>(b.runner, unit(actor, 'usr_four', 'nod_fourth'), 'return 4')).toBe(4)
    expect(Date.now() - from).toBeLessThan(1_000)
  }, 20_000)

  test('one person asking for everything does not keep another waiting', async () => {
    const b = await start({ perProcess: 1, perApp: 1, total: 1, queueMs: 30_000 })
    const order: string[] = []
    const slow = `await new Promise((r) => setTimeout(r, 30)); return 1`
    const one = unit(actor, 'usr_one')
    const flood = Array.from({ length: 200 }, () =>
      act(b.runner, one, slow).then(
        () => order.push('one'),
        () => order.push('refused'),
      ),
    )
    await Bun.sleep(100)
    await act(b.runner, unit(actor, 'usr_two'), 'return 2')
    const before = order.length
    await b.runner.end((k) => k.who === 'usr_one', 0)
    await Promise.all(flood)
    // Far fewer than the two hundred that were asked for before it.
    expect(before).toBeLessThan(60)
  }, 30_000)

  test('switched off, it says so and runs nothing', async () => {
    const b = await startedBackend({ on: false })
    running.push(b)
    expect(await b.runner.problem()).toBe(backendWords.off)
    let read = 0
    const u = unit(actor)
    const counted = {
      ...u,
      source: () => {
        read++
        return u.source()
      },
    }
    expect(await why(act(b.runner, counted, 'return 1'))).toBe('unavailable')
    expect(await why(b.runner.tryOut(codeOf(await u.source()), await u.source()))).toBe('unavailable')
    expect(read).toBe(0)
  })

  test('without the locks it says why and runs nothing', async () => {
    let started = 0
    const sandboxed = (s: Sandbox): Sandbox => ({
      ...s,
      check: async () => ({ problem: 'no_network', detail: 'as the test says' }),
      start: (...a) => {
        started++
        return s.start(...a)
      },
    })
    const b = await startedBackend({}, { sandboxed })
    running.push(b)
    expect(await b.runner.problem()).toBe(backendWords.no_network)
    expect(await why(act(b.runner, unit(actor), 'return 1'))).toBe('unavailable')
    expect(started).toBe(0)
  })

  test('when aina goes, so does everything it had started; when the program goes, its runs fail', async () => {
    const b = await start()
    const gate = held()
    const cut = why(act(b.runner, unit(actor), forever, gate.env))
    await eventually(() => gate.calls.length === 1)
    await b.host.stop()
    expect(await cut).toBe('crashed')
    // Once aina has noticed. What it hands over before that counts as begun.
    await eventually(() => b.runner.problem())
    // Each waits a while for a program that may only be starting again.
    const asked = [why(act(b.runner, unit(actor), 'return 1')), b.runner.problem()]
    expect(await Promise.all(asked)).toEqual(['unavailable', backendWords.no_program])
  }, 20_000)
})

test.skipIf(!mac)(
  'on a Mac aina starts the program itself, when it is agreed to',
  async () => {
    const told = () => ({ set: {}, origins: '' })
    const without = createBackendRunner({ PATH: process.env.PATH }, { told })
    expect(await without.problem()).toBe(backendWords.mac)
    const runner = createBackendRunner({ PATH: process.env.PATH, AINA_TERMINAL: 'macos' }, { told })
    try {
      expect(await runner.problem()).toBeNull()
      expect(await act<number>(runner, unit(actor), 'return 6 * 7')).toBe(42)
    } finally {
      await runner.stop()
    }
  },
  30_000,
)

/** Printing with a real Chromium: what the page may reach, what is left behind, and who waits. */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connectCdp } from './cdp'
import { hostConfig } from './config'
import { startHost } from './host'
import { findChromium } from './launch'
import { createLink } from './link'
import { answerer, createPrinter, type PrintLimits, printFlags } from './print'

const exe = findChromium(process.env.AINA_CHROMIUM ?? null)
const root = mkdtempSync(join(tmpdir(), 'aina-print-test-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const hits: string[] = []
const spy = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(request) {
    hits.push(new URL(request.url).pathname)
    return new Response('reached')
  },
})
afterAll(() => spy.stop(true))
/** Two ways of writing this machine, which the flags and the answers must both hold against. */
const outside = (path: string) => [`http://127.0.0.1:${spy.port}/${path}`, `http://localhost:${spy.port}/${path}`]

const temp = () => mkdtempSync(join(root, 't-'))
const running = (dir: string) =>
  Bun.spawnSync(['ps', '-axo', 'command='])
    .stdout.toString()
    .split('\n')
    .filter((line) => line.includes(`--user-data-dir=${dir}`))

/** The helpers of a Chromium that was ended notice a moment after it. One that stays is a failure. */
async function nothingLeft(dir: string) {
  for (let i = 0; i < 60 && running(dir).length; i++) await Bun.sleep(50)
  expect(running(dir)).toEqual([])
  expect(readdirSync(dir)).toEqual([])
}

const printer = (dir: string, limits: Partial<PrintLimits> = {}) =>
  createPrinter({ exe, temp: dir, limits, log: () => {} })
type Printer = ReturnType<typeof printer>

function job(p: Printer, html: string): string {
  const id = p.start()
  p.put(id, null, 'text/html', Buffer.from(html))
  return id
}

function pdfOf(p: Printer, id: string): Buffer {
  const parts: Buffer[] = []
  for (let offset = 0; ; ) {
    const part = Buffer.from(p.take(id, offset))
    if (!part.length) return Buffer.concat(parts)
    parts.push(part)
    offset += part.length
  }
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'none',
    (e) => (e as { code?: string }).code ?? String(e),
  )

/** Long enough that it is still being laid out when something happens to it. */
const long = `<table>${'<tr><td>京都車站</td><td>一二三四五六七八九十</td></tr>'.repeat(5_000)}</table>`

const dot = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/** A Chromium driven by hand, to try one fence without the other. */
async function byHand(flags: (all: string[]) => string[], fenced: boolean) {
  const dir = temp()
  // Chromium's own check on who may ask this machine is off, so what holds a request back is ours.
  const given = [...flags(printFlags(dir)), '--disable-features=LocalNetworkAccessChecks']
  const child = spawn(exe as string, given, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const exited = new Promise((resolve) => child.once('exit', resolve))
  const content = { html: '/dev/null', files: new Map() }
  const answer = answerer(() => cdp, content)
  const cdp = connectCdp(child.stdio[3] as never, child.stdio[4] as never, (e) => fenced && answer(e))
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string }
  if (fenced) await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId)
  const [address, name] = outside('navigated')
  for (const url of [address, name]) await cdp.send('Page.navigate', { url }, sessionId)
  await cdp.send('Page.navigate', { url: 'about:blank' }, sessionId)
  await cdp.send(
    'Runtime.evaluate',
    {
      // What a page could ask for without a script: a picture.
      expression: `Promise.all(${JSON.stringify(outside('asked'))}.map((u) => new Promise((done) => { const i = new Image(); i.onload = i.onerror = done; i.src = u })))`,
      awaitPromise: true,
    },
    sessionId,
  )
  child.kill('SIGKILL')
  await exited
  rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
}

const fences = ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND']

describe.skipIf(!exe)('printing', () => {
  test('the flags alone reach nothing, and the same run without them does', async () => {
    hits.length = 0
    await byHand((all) => all, false)
    expect(hits).toEqual([])
    await byHand((all) => all.filter((f) => !fences.includes(f)), false)
    expect(hits).toContain('/navigated')
    expect(hits).toContain('/asked')
  }, 60_000)

  test('the answers alone reach nothing', async () => {
    hits.length = 0
    expect(printFlags('x')).toEqual(expect.arrayContaining(fences))
    await byHand((all) => all.filter((f) => !fences.includes(f)), true)
    expect(hits).toEqual([])
  }, 60_000)

  test('a page is printed with its pictures, its script does not run, and nothing is left', async () => {
    hits.length = 0
    const dir = temp()
    const p = printer(dir)
    const [address] = outside('in-page')
    const id = job(
      p,
      `<!doctype html><title>before</title><h1>京都</h1><img src="/p/0"><img src="${address}">
      <meta http-equiv="refresh" content="30;url=${address}">
      <script>document.title = 'after'; fetch('${address}')</script>`,
    )
    p.put(id, 'p/0', 'image/png', dot)
    const size = await p.run(id)
    const pdf = pdfOf(p, id)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(pdf.length).toBe(size)
    expect(pdf.toString('latin1')).toContain('/Title (before)')
    expect(pdf.toString('latin1')).toContain('/Subtype /Image')
    expect(hits).toEqual([])
    await p.drop(id)
    await nothingLeft(dir)
  }, 60_000)

  test('a font that was not brought, or does not load, fails the print, and only what was brought is named', async () => {
    const dir = temp()
    const p = printer(dir)
    const page = '<style>@font-face{font-family:a;src:url(/f/7)}body{font-family:a}</style>京都'
    const without = job(p, page)
    expect(await code(p.run(without))).toBe('internal')
    await p.drop(without)
    const broken = job(p, page)
    p.put(broken, 'f/7', 'font/woff2', Buffer.from('not a font'))
    expect(await code(p.run(broken))).toBe('internal')
    await p.drop(broken)
    const named = p.start()
    for (const at of ['../x', 'p/../0', 'x/0']) expect(() => p.put(named, at, 'font/woff2', dot)).toThrow('internal')
    await p.drop(named)
    await nothingLeft(dir)
  }, 60_000)

  test('a print that takes too much memory is ended', async () => {
    const dir = temp()
    const p = printer(dir, { maxMemoryMb: 1 })
    const id = job(p, long)
    expect(await code(p.run(id))).toBe('too_large')
    await p.drop(id)
    await nothingLeft(dir)
  }, 60_000)

  test('a print that runs too long, or is given up while it runs, leaves nothing behind', async () => {
    const dir = temp()
    const slow = printer(dir, { printMs: 300 })
    const id = job(slow, long)
    expect(await code(slow.run(id))).toBe('timeout')
    await slow.drop(id)
    await nothingLeft(dir)

    const p = printer(dir)
    const given = job(p, long)
    const over = code(p.run(given))
    while (!running(dir).length) await Bun.sleep(20)
    await p.reset()
    expect(await over).toBe('interrupted')
    await nothingLeft(dir)
  }, 60_000)

  // The folders Chromium makes for itself are looked for where it would make them if it were not told otherwise.
  test.skipIf(process.platform !== 'linux')(
    'a print leaves nothing in the temporary or home folder',
    async () => {
      const [dir, tmp, home] = [temp(), temp(), temp()]
      const before = { TMPDIR: process.env.TMPDIR, HOME: process.env.HOME }
      Object.assign(process.env, { TMPDIR: tmp, HOME: home })
      try {
        const p = printer(dir)
        const id = job(p, '<p>京都')
        expect(await p.run(id)).toBeGreaterThan(0)
        await p.drop(id)
        await nothingLeft(dir)
        // The font cache is meant to stay: it is made once, and holds nothing of what was printed.
        expect([...readdirSync(tmp), ...readdirSync(home).filter((f) => f !== '.cache')]).toEqual([])
      } finally {
        for (const [name, value] of Object.entries(before)) {
          if (value === undefined) delete process.env[name]
          else process.env[name] = value
        }
      }
    },
    60_000,
  )

  test('one is printed at a time, and past the limit or the wait the answer is busy', async () => {
    const dir = temp()
    const p = printer(dir, { jobs: 2, waitMs: 100 })
    const first = job(p, long)
    const second = job(p, '<p>second')
    expect(() => p.start()).toThrow('busy')
    const printing = p.run(first)
    expect(await code(p.run(second))).toBe('busy')
    expect(await printing).toBeGreaterThan(0)
    expect(running(dir)).toEqual([])
    // Its turn comes once the one before is over.
    await p.drop(second)
    const third = job(p, '<p>third')
    expect(await p.run(third)).toBeGreaterThan(0)
    await p.reset()
    await nothingLeft(dir)
  }, 60_000)

  test('when aina goes away in the middle of a print, its browser and folder go too', async () => {
    const dir = temp()
    const users = temp()
    const socket = join(mkdtempSync(join(tmpdir(), 'ap-')), 'b.sock')
    const host = await startHost({ ...hostConfig(process.env, { users, socket }), temp: dir }, () => {})
    const link = createLink(
      { socket, ownSocket: socket, users, told: () => ({ set: {}, origins: '' }), env: {} },
      () => {},
    )
    try {
      const { id } = (await link.ask('print_start', {})).value
      await link.ask('print_put', { id, at: null, type: 'text/html' }, Buffer.from(long))
      const over = code(link.ask('print_run', { id }))
      while (!running(dir).length) await Bun.sleep(20)
      await link.stop()
      await over
      await nothingLeft(dir)
    } finally {
      await host.stop()
      rmSync(join(socket, '..'), { recursive: true, force: true })
    }
  }, 60_000)
})

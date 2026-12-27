/**
 * The browser that takes the picture of an app for a card (docs/decisions/52), with a real Chromium: what a
 * page written by an AI may try to do to it, and that nothing of it is left behind.
 */
import { describe, expect } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sideBySide } from '../testing/side-by-side'
import { findChromium } from './launch'
import { createShooter } from './shooter'

const exe = findChromium(process.env.AINA_CHROMIUM ?? null)
const app = { base: 'http://aina.test/app/a/', ticket: 't', readOnly: true }

/** One that takes pictures, in a folder of its own. */
function setUp(totalMs?: number) {
  const users = mkdtempSync(join(tmpdir(), 'aina-shot-test-'))
  const dir = join(tmpdir(), `aina-shot-${Bun.hash(users).toString(36)}`)
  let outside = 0
  const site = Bun.serve({ port: 0, fetch: () => new Response(`${++outside}`) })
  let html = ''
  /** What it may hold, in megabytes. */
  const memory = { most: 2048 }
  const asked: string[] = []
  const logged: string[] = []
  const shooter = createShooter({
    users,
    exe: exe ?? '',
    graphics: () => ['--disable-gpu'],
    timeZone: () => null,
    maxMemoryMb: () => memory.most,
    totalMs,
    log: (message) => logged.push(message),
    asks: (ask, _ticket, request) => {
      asked.push(request.path)
      // Never answered: a page that is forever loading.
      if (request.path.endsWith('/never')) return
      const page = request.path.endsWith('/a/')
      shooter.answer(
        ask,
        { status: page ? 200 : 404, headers: [['content-type', 'text/html; charset=utf-8']] },
        Buffer.from(page ? html : ''),
      )
    },
  })
  const end = async () => {
    await shooter.cancel()
    site.stop(true)
    rmSync(users, { recursive: true, force: true })
  }

  const left = () =>
    Bun.spawnSync(['ps', '-axo', 'command='])
      .stdout.toString()
      .split('\n')
      .filter((l) => l.includes(`--user-data-dir=${dir}`))
  const show = (page: string) => {
    html = `<!doctype html>${page}`
  }
  /** How it ended, and that no process or folder of it stayed. */
  const shoot = async (page: string) => {
    show(page)
    const how = await shooter.shoot({ app, url: app.base, dark: false }).then(
      (jpeg) => (jpeg.subarray(0, 2).toString('hex') === 'ffd8' ? 'picture' : 'not a jpeg'),
      (e: { code?: string }) => e.code ?? String(e),
    )
    // The helpers of one that was ended notice a moment after it.
    for (let i = 0; i < 40 && left().length; i++) await Bun.sleep(50)
    expect(left()).toEqual([])
    expect(existsSync(dir)).toBe(false)
    return how
  }

  const outsideHits = () => outside
  return { dir, site, outsideHits, memory, logged, shooter, left, show, shoot, tidy: async () => undefined, end }
}

describe.skipIf(!exe)('the browser that takes an app’s picture', () => {
  const { test } = sideBySide(setUp, 60_000)

  test('takes a picture, and nothing the page asks for goes anywhere else', async ({ site, outsideHits, shoot }) => {
    const at = `127.0.0.1:${site.port}`
    const how = await shoot(`<h1>好</h1><img src="http://${at}/a"><img src="/elsewhere.png">
      <script>
        fetch('http://${at}/b').catch(() => 0); navigator.sendBeacon('http://localhost:${site.port}/c')
        new WebSocket('ws://${at}/d'); new Worker(URL.createObjectURL(new Blob(["fetch('http://${at}/e')"])))
      </script>`)
    expect(how).toBe('picture')
    expect(outsideHits()).toBe(0)
  })

  test('a question does not hold it', async ({ shoot }) => {
    expect(await shoot('<script>alert(1); confirm(2); prompt(3)</script>好')).toBe('picture')
  })

  for (const page of ['<script>for (;;) {}</script>', '<img src="never">', '<script>for (;;) alert(1)</script>']) {
    test(`a page that never finishes is given up in time: ${page}`, async () => {
      const impatient = setUp(3_000)
      const from = Date.now()
      try {
        expect(await impatient.shoot(page)).toBe('timeout')
        expect(Date.now() - from).toBeWithin(3_000, 8_000)
      } finally {
        await impatient.end()
      }
    })
  }

  test('a page that eats memory is ended', async ({ memory, shoot }) => {
    memory.most = 300
    const how = await shoot('<script>const a = []; setInterval(() => a.push(new Uint8Array(5e7).fill(1)), 10)</script>')
    memory.most = 2048
    expect(how).toBe('crashed')
  })

  test('leaves nothing in the temporary folder', async ({ shoot }) => {
    const chromiums = () => readdirSync(tmpdir()).filter((n) => n.includes('org.chromium.'))
    const before = new Set(chromiums())
    expect(await shoot('好')).toBe('picture')
    expect(chromiums().filter((n) => !before.has(n))).toEqual([])
  })

  test('a folder that cannot be removed holds up no one', async ({ dir, logged, shooter, show, shoot }) => {
    // Root removes it all the same.
    if (process.getuid?.() === 0) return
    show('好')
    const first = shooter.shoot({ app, url: app.base, dark: false }).catch(() => undefined)
    await Bun.sleep(300)
    mkdirSync(join(dir, 'stuck/x'), { recursive: true })
    chmodSync(join(dir, 'stuck'), 0o555)
    try {
      await first
      expect(shooter.busy).toBe(false)
      expect(logged.join()).toContain('ending a picture')
      await shooter.cancel()
    } finally {
      chmodSync(join(dir, 'stuck'), 0o755)
      rmSync(dir, { recursive: true, force: true })
    }
    expect(await shoot('好')).toBe('picture')
  })

  test('only one at a time, and it stops when someone needs a browser', async ({ shooter, left, show }) => {
    show('<img src="never">')
    const first = shooter.shoot({ app, url: app.base, dark: false }).catch((e: { code?: string }) => e.code)
    expect(await shooter.shoot({ app, url: app.base, dark: false }).catch((e: { code?: string }) => e.code)).toBe(
      'busy',
    )
    await Bun.sleep(1_000)
    expect(left().length).toBeGreaterThan(0)
    await shooter.cancel()
    expect(left()).toEqual([])
    expect(await first).toBe('busy')
  })
})

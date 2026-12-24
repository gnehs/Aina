/**
 * How old the pictures of a page are by the time they are on a screen, and how many a second, over links
 * and screens of different speeds. A real server and browser; between them and the person's screen a proxy
 * that slows the wire. The page writes the time into its own pixels, so the number is the whole way.
 * See docs/decisions/48-browser-pace.md. Not a check: it prints a table.
 *
 *   VERIFY_PORT=9200 bun scripts/measure-pictures.ts
 *   REPS=5 CHOICES=sharp,light,auto LINKS=local,8mbit SECONDS=60 GPU=off …
 *   READ=40 SCROLL=6 …   the page stands still for 40 seconds before each 6 it moves
 *
 * `switches`: how often the size changed in the whole run of one row. `back_s`: after `auto`, how long
 * until the pictures are full again once the link is as fast as the machine.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { call, removeSamples, setupLink, startServer, stopServer } from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 9200)
const BACK = PORT + 1
const BASE = `http://localhost:${PORT}`

/** `mbit` 0: as fast as the machine. `ms`: one way. `cpu`: how many times slower the screen's own page runs. */
const links = {
  local: { mbit: 0, ms: 0, cpu: 1 },
  '100mbit': { mbit: 100, ms: 5, cpu: 1 },
  '20mbit': { mbit: 20, ms: 20, cpu: 1 },
  '8mbit': { mbit: 8, ms: 40, cpu: 1 },
  '3mbit': { mbit: 3, ms: 60, cpu: 1 },
  cpu6x: { mbit: 0, ms: 0, cpu: 6 },
  cpu12x: { mbit: 0, ms: 0, cpu: 12 },
} as const
type LinkName = keyof typeof links

let link: { mbit: number; ms: number } = links.local
let bytes = 0

/** A queue per direction, held back to the link's rate, with little room so that a full link pushes back. */
function pipe(from: Socket, to: Socket, down: boolean) {
  let free = 0
  let held = 0
  from.on('data', (chunk) => {
    if (down) bytes += chunk.length
    const now = performance.now()
    free = Math.max(free, now) + (link.mbit ? (chunk.length * 8) / (link.mbit * 1000) : 0)
    held += chunk.length
    if (held > 256_000) from.pause()
    const send = () => {
      held -= chunk.length
      if (held <= 256_000) from.resume()
      if (!to.destroyed) to.write(chunk)
    }
    const wait = free + link.ms - now
    if (wait < 1) send()
    else setTimeout(send, wait)
  })
  from.on('close', () => to.destroy())
  from.on('error', () => to.destroy())
}
const proxy = createServer((screen) => {
  const server = connect(BACK, '127.0.0.1')
  pipe(screen, server, false)
  pipe(server, screen, true)
})
proxy.listen(PORT, '127.0.0.1')

/** Text and blocks that scroll without end, and the time of each frame as 42 black or white squares. */
const moving = `<!doctype html><meta charset="utf-8"><title>動的頁面</title>
<style>body{margin:0;font:16px/1.7 system-ui;overflow:hidden}#t{position:fixed;left:0;top:0;width:100vw;height:${100 / 64}vw;display:flex;background:#000;z-index:2}
#t i{width:${100 / 64}vw;height:100%;background:#000}main{padding:40px 32px;columns:3}p{margin:0 0 12px}b{display:block;height:90px;border-radius:8px}</style>
<div id="t"></div><main id="m"></main><script>
const words='慢慢旅行木與光燈具島上郵局巷口書店週末市集山屋預約'
let h='';for(let i=0;i<240;i++){h+='<p>'+i+' '+words.repeat(2).slice(i%9)+'</p>';if(i%7===0)h+='<b style="background:linear-gradient(90deg,hsl('+i*11+' 60% 60%),hsl('+i*23+' 60% 40%))"></b>'}
m.innerHTML=h;const s=[];for(let i=0;i<42;i++)s.push(t.appendChild(document.createElement('i')))
const read=${Number(process.env.READ ?? 0)},scroll=${Number(process.env.SCROLL ?? 1)}
let y=0;const step=()=>{if(performance.now()/1000%(read+scroll)<read)return void setTimeout(step,50);y=(y+3)%1200;m.style.transform='translateY('+-y+'px)';const now=Date.now();s.forEach((el,i)=>el.style.background=Math.floor(now/2**i)%2?'#fff':'#000');requestAnimationFrame(step)};step()
</script>`
const site = Bun.serve({ port: 0, fetch: () => new Response(moving, { headers: { 'content-type': 'text/html' } }) })

/** In the person's page: reads the time out of every picture as it is painted. */
const probe = () => {
  const seen: { at: number; age: number; width: number }[] = []
  Object.assign(window, { seen })
  const small = document.createElement('canvas')
  small.width = 64
  small.height = 1
  const ctx = small.getContext('2d', { willReadFrequently: true })
  const draw = CanvasRenderingContext2D.prototype.drawImage
  CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: never[]) {
    Reflect.apply(draw, this, args)
    if (!ctx || !(this.canvas.closest('.browser-screen') && this.canvas.isConnected)) return
    const { width } = this.canvas
    Reflect.apply(draw, ctx, [this.canvas, 0, width / 128, width, 1, 0, 0, 64, 1])
    const row = ctx.getImageData(0, 0, 64, 1).data
    let t = 0
    for (let i = 0; i < 42; i++) if ((row[i * 4] ?? 0) > 127) t += 2 ** i
    const age = Date.now() - t
    if (age >= 0 && age < 60_000) seen.push({ at: performance.now(), age, width })
  } as typeof draw
}

const work = mkdtempSync(join(tmpdir(), 'aina-measure-pictures-'))
const server = startServer(join(work, 'data'), BACK, {
  AINA_ORIGIN: BASE,
  AINA_BROWSER_ALLOW_PRIVATE: `localhost:${site.port}`,
  ...(process.env.GPU ? { AINA_BROWSER_GPU: process.env.GPU } : {}),
})

const pick = (a: number[], q: number) =>
  Math.round(a.toSorted((x, y) => x - y)[Math.floor((a.length - 1) * q)] ?? Number.NaN)

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    locale: 'zh-TW',
  })
  await context.addInitScript(probe)
  const p: Page = await context.newPage()
  p.setDefaultTimeout(60_000)
  const cdp = await context.newCDPSession(p)
  await p.goto(setup.replace(`localhost:${BACK}`, `localhost:${PORT}`))
  await p.locator('input[name="username"]').fill('ann')
  await p.locator('input[name="displayName"]').fill('小安')
  await p.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(p)
  await p.getByRole('navigation', { name: '側邊欄' }).waitFor()
  const projectId = (await call<{ id: string }>(p, 'projects.create', { name: '量測' })).id
  await p.goto(`${BASE}/p/${projectId}`)
  await p
    .getByRole('main')
    .getByRole('button', { name: /^在「.*」裡面新增$/ })
    .click()
  await p.getByRole('menuitem', { name: '瀏覽器', exact: true }).click()
  await p.locator('.browser-new input').fill(`localhost:${site.port}`)
  await p.keyboard.press('Enter')
  await p.locator('.browser-screen[data-ready]').waitFor()
  const pane = p.url()

  const choices = (process.env.CHOICES ?? 'sharp,light,auto').split(',')
  const names = (process.env.LINKS?.split(',') ?? Object.keys(links)) as LinkName[]
  console.log('rep link choice fps age_p50 age_p95 MB/s width lightened_after_s switches back_s')
  const window_s = Number(process.env.SECONDS ?? 8)
  const widths = () =>
    p.evaluate(() => (window as unknown as { seen: { at: number; width: number }[] }).seen.map((s) => [s.at, s.width]))
  for (let rep = 1; rep <= Number(process.env.REPS ?? 1); rep++) {
    for (const name of names) {
      for (const choice of choices) {
        const l = links[name]
        link = links.local
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
        await p.evaluate((c) => localStorage.setItem('aina.browser.pictures', c), choice)
        await p.goto(pane)
        await p.locator('.browser-screen[data-ready]').waitFor()
        link = l
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: l.cpu })
        const began = await p.evaluate(() => performance.now())
        await p.waitForTimeout(choice === 'auto' ? 12_000 : 4_000)
        const from = await p.evaluate(() => performance.now())
        bytes = 0
        await p.waitForTimeout(window_s * 1000)
        const sent = bytes
        const all = await p.evaluate(
          () => (window as unknown as { seen: { at: number; age: number; width: number }[] }).seen,
        )
        const seen = all.filter((s) => s.at >= from)
        const span = window_s
        const first = all.find((s) => s.at > began)?.width ?? 0
        const lighter = all.find((s) => s.at > began && s.width < first * 0.75)
        const switches = (await widths()).filter((w, i, a) => i > 0 && w[1] !== a[i - 1]?.[1]).length
        let back = '-'
        if (choice === 'auto' && lighter) {
          link = links.local
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
          const freed = await p.evaluate(() => performance.now())
          for (let i = 0; i < 120 && back === '-'; i++) {
            await p.waitForTimeout(500)
            const full = (await widths()).find(([at, width]) => (at ?? 0) > freed && width === first)
            if (full) back = (((full[0] ?? 0) - freed) / 1000).toFixed(1)
          }
        }
        console.log(
          [
            rep,
            name,
            choice,
            (seen.length / span).toFixed(1),
            pick(
              seen.map((s) => s.age),
              0.5,
            ),
            pick(
              seen.map((s) => s.age),
              0.95,
            ),
            (sent / span / 1e6).toFixed(2),
            seen.at(-1)?.width ?? 0,
            choice === 'auto' && lighter ? ((lighter.at - began) / 1000).toFixed(1) : '-',
            switches,
            back,
          ].join(' '),
        )
      }
    }
  }
  await browser.close()
} finally {
  link = links.local
  await stopServer(server)
  site.stop(true)
  proxy.close()
  rmSync(work, { recursive: true, force: true })
}
process.exit(0)

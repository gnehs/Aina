/**
 * How old the pictures of a page are by the time they are on a screen, and how many a second, over links
 * and screens of different speeds. A real server and browser; between them and the person's screen a proxy
 * that slows the wire. The page writes the time into its own pixels, so the number is the whole way.
 * See docs/decisions/48-browser-pace.md. Not a check: it prints a table.
 *
 *   VERIFY_PORT=9200 bun scripts/measure-pictures.ts
 *   REPS=5 CHOICES=sharp,light,auto LINKS=local,8mbit SECONDS=60 GPU=off …
 *   READ=40 SCROLL=6 …   the page stands still for 40 seconds before each 6 it moves
 *   HAND=wheel …         the page stands still, and a hand on the wheel scrolls it: how far behind the hand it is
 *   HAND=notch EVERY=300 …   the same for a mouse, a notch of 120 pixels every so many ms: when the page first moves,
 *                        in how many places it is seen on the way, and when it stands where it should
 *   HAND=move …          the same for a pointer that moves over a page that follows it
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

const HAND = (['wheel', 'notch', 'move'] as const).find((h) => h === process.env.HAND) ?? null
const EVERY = HAND === 'notch' ? Number(process.env.EVERY ?? 300) : 0
const WHEEL = HAND === 'wheel' || HAND === 'notch'
const PORT = Number(process.env.VERIFY_PORT ?? 9200)
const BACK = PORT + 1
const BASE = `http://localhost:${PORT}`

/** `mbit` 0: as fast as the machine. `ms`: one way. `cpu`: how many times slower the screen's own page runs. */
const links = {
  local: { mbit: 0, ms: 0, cpu: 1 },
  wifi: { mbit: 300, ms: 3, cpu: 1 },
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
let h='';for(let i=0;i<${WHEEL ? 2400 : 240};i++){h+='<p>'+i+' '+words.repeat(2).slice(i%9)+'</p>';if(i%7===0)h+='<b style="background:linear-gradient(90deg,hsl('+i*11+' 60% 60%),hsl('+i*23+' 60% 40%))"></b>'}
m.innerHTML=h;const s=[];for(let i=0;i<42;i++)s.push(t.appendChild(document.createElement('i')))
const hand=${WHEEL},point=${HAND === 'move'}
const mark=()=>{const now=Date.now();s.forEach((el,i)=>el.style.background=Math.floor(now/2**i)%2?'#fff':'#000')}
if(hand){document.body.style.overflow='auto';t.style.position='absolute';t.style.height=document.documentElement.scrollHeight+'px';t.style.background='none';t.style.width='25vw';s.forEach((el,i)=>{if(i>15)el.remove();else el.style.background='repeating-linear-gradient(#000 0 '+4*2**i+'px,#fff 0 '+8*2**i+'px)'})}
if(point)addEventListener('pointermove',(e)=>s.forEach((el,i)=>{el.style.background=(e.clientX/4>>i)&1?'#fff':'#000'}))
const read=${Number(process.env.READ ?? 0)},scroll=${Number(process.env.SCROLL ?? 1)}
let y=0;const step=()=>{if(performance.now()/1000%(read+scroll)<read)return void setTimeout(step,50);y=(y+3)%1200;m.style.transform='translateY('+-y+'px)';mark();requestAnimationFrame(step)};if(!hand&&!point)step()
</script>`
const site = Bun.serve({ port: 0, fetch: () => new Response(moving, { headers: { 'content-type': 'text/html' } }) })

/** In the person's page: reads the time out of every picture as it is painted. */
const probe = (hand: boolean) => {
  const seen: { at: number; age: number; width: number; y: number }[] = []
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
    // Under a hand the squares are part of what scrolls, and say how far down it is, in steps of 4 pixels.
    const y = hand ? (t % 2 ** 16) * 4 : 0
    const age = hand ? 0 : Date.now() - t
    if (age >= 0 && age < 60_000) seen.push({ at: performance.now(), age, width, y })
  } as typeof draw
}

/** A hand for `ms`, that turns the wheel or moves the pointer to the right. What it asked for, as it asked. */
const act = ([ms, hand, wide, every]: [number, string, number, number]) =>
  new Promise<{ at: number; y: number }[]>((done) => {
    const canvas = document.querySelector('.browser-screen canvas')
    const box = canvas?.getBoundingClientRect()
    if (!canvas || !box) return done([])
    const asked: { at: number; y: number }[] = []
    const began = performance.now()
    let y = 0
    // Just before a frame, as a browser hands on what the wheel did: one that comes right after waits for the next.
    const step = () => void setTimeout(turn, 11)
    const turn = () => {
      const at = performance.now()
      if (at - began > ms) return done(asked)
      const deltaY = hand === 'notch' ? 120 : 14
      y += hand === 'move' ? 4 : deltaY
      asked.push({ at, y })
      const [clientX, clientY] = [box.left + box.width / 2, box.top + box.height / 2]
      if (hand !== 'move')
        canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX, clientY, bubbles: true, cancelable: true }))
      else
        canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + (y / wide) * box.width, clientY }))
      if (every) setTimeout(turn, every)
      else requestAnimationFrame(step)
    }
    step()
  })

/** How far the pictures are behind the hand, and how evenly they come. */
function followed(asked: { at: number; y: number }[], seen: { at: number; y: number }[], from: number) {
  // A picture that shows no other place is not the scrolling: a scrollbar that fades, for one.
  const moved = seen.filter((s, i) => s.y > from && s.y !== seen[i - 1]?.y)
  const lags = moved.flatMap((s) => {
    const by = asked.find((a) => a.y + from >= s.y - 3)
    return by ? [s.at - by.at] : []
  })
  const gaps = moved.slice(1).map((s, i) => s.at - (moved[i]?.at ?? s.at))
  const steps = moved.slice(1).map((s, i) => s.y - (moved[i]?.y ?? s.y))
  return { lags, gaps, steps }
}

/** Of each notch: when the first picture shows it, the last, how many there were and the largest step. */
function notchesSeen(asked: { at: number; y: number }[], seen: { at: number; y: number }[], from: number) {
  return asked.flatMap((a, i) => {
    const [start, end] = [from + a.y - 120, from + a.y]
    const own = seen.filter((s, n) => s.at > a.at && s.at < (asked[i + 1]?.at ?? Infinity) && s.y !== seen[n - 1]?.y)
    const on = own.filter((s) => s.y > start + 3)
    const there = on.find((s) => s.y >= end - 3)
    const jumps = on.map((s, n) => s.y - (on[n - 1]?.y ?? start))
    if (!on[0] || !there) return []
    return [{ first: on[0].at - a.at, there: there.at - a.at, places: on.length, jump: Math.max(...jumps) }]
  })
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
  await context.addInitScript(probe, HAND !== null)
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
  if (HAND) {
    console.log(
      'rep link first fps lag_p50 lag_p95 gap_p50 gap_p95 gap_max step_p5 step_p50 step_p95 MB/s asked reached',
    )
    for (let rep = 1; rep <= Number(process.env.REPS ?? 1); rep++) {
      for (const name of names) {
        link = links.local
        await p.goto(pane)
        await p.locator('.browser-screen[data-ready]').waitFor()
        link = links[name]
        await p.waitForTimeout(1_500)
        const ms = Number(process.env.SECONDS ?? 4) * 1000
        const at = () => p.evaluate(() => (window as unknown as { seen: { at: number; y: number }[] }).seen)
        if (HAND === 'move') {
          // Back to the left, where the time before may not have left it.
          await p.locator('.browser-screen canvas').evaluate((canvas) => {
            const { left: clientX, top: clientY } = canvas.getBoundingClientRect()
            canvas.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY: clientY + 200 }))
          })
          await p.waitForTimeout(500)
        }
        const from = (await at()).at(-1)?.y ?? 0
        const began = await p.evaluate(() => performance.now())
        bytes = 0
        const asked = await p.evaluate(act, [
          ms,
          HAND,
          (await p.evaluate(() =>
            Number(getComputedStyle(document.querySelector('.browser-screen') as Element).getPropertyValue('--page-w')),
          )) || 1,
          EVERY,
        ] as [number, string, number, number])
        const sent = bytes
        await p.waitForTimeout(800)
        const seen = (await at()).filter((s) => s.at >= began)
        const { lags, gaps, steps } = followed(asked, seen, from)
        if (process.env.TRACE) {
          const o = await p.evaluate(() => performance.timeOrigin)
          const f = seen.filter((s, i) => s.y > from && s.y !== seen[i - 1]?.y)
          f.slice(1).forEach((s, i) => {
            const g = s.at - (f[i]?.at ?? 0)
            if (g > 90)
              console.log(
                `gap ${Math.round(g)} at ${Math.round(s.at - began)}ms wall ${Math.round(o + (f[i]?.at ?? 0))}`,
              )
          })
          console.log('first moved', Math.round((f[0]?.at ?? 0) - began), 'began wall', Math.round(o + began))
        }
        if (EVERY >= 250) {
          const by = notchesSeen(asked, seen, from)
          const of = (key: 'first' | 'there' | 'places' | 'jump', q: number) =>
            pick(
              by.map((n) => n[key]),
              q,
            )
          console.log(
            [
              ...[rep, name, 'notches', `${by.length}/${asked.length}`, 'first', of('first', 0.5), of('first', 0.95)],
              ...['there', of('there', 0.5), of('there', 0.95), 'places', of('places', 0.5), 'jump', of('jump', 0.5)],
              ...['asked', asked.at(-1)?.y ?? 0, 'reached', (seen.at(-1)?.y ?? 0) - from],
            ].join(' '),
          )
          continue
        }
        const during = seen.filter((s) => s.at < began + ms).length
        console.log(
          [
            ...[
              rep,
              name,
              pick(lags.slice(0, 1), 0.5),
              ((during * 1000) / ms).toFixed(1),
              pick(lags, 0.5),
              pick(lags, 0.95),
            ],
            ...[
              pick(gaps, 0.5),
              pick(gaps, 0.95),
              pick(gaps, 1),
              pick(steps, 0.05),
              pick(steps, 0.5),
              pick(steps, 0.95),
            ],
            ...[(sent / ms / 1e3).toFixed(2), asked.at(-1)?.y ?? 0, (seen.at(-1)?.y ?? 0) - from],
          ].join(' '),
        )
      }
    }
  }
  const window_s = Number(process.env.SECONDS ?? 8)
  const widths = () =>
    p.evaluate(() => (window as unknown as { seen: { at: number; width: number }[] }).seen.map((s) => [s.at, s.width]))
  for (let rep = 1; !HAND && rep <= Number(process.env.REPS ?? 1); rep++) {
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

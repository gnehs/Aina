/** A real Aina for one trial, in a folder outside the repo, with 小安, what she already has, and an agent's token. */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, chromium, type Page } from 'playwright'
import { assert, call, removeSamples, setupLink } from '../harness'
import type { Picture, Seed } from './seeds'
import { type Spoken, words } from './words'

const REPO = new URL('../../..', import.meta.url).pathname
/** The server's data and the model's folder: gone after a restart of the machine. */
const TRIALS = join(tmpdir(), 'aina-ui-trials')
/** What is kept of each: web/out is not in git. */
export const KEPT = join(REPO, 'web/out/ui-trials')

export type Trial = { name: string; task: string; projectId: string; port: number; pid: number; commit: string }
export const placeOf = (name: string) => {
  const dir = join(TRIALS, name)
  return {
    dir,
    home: join(dir, 'home'),
    state: join(dir, 'ann.json'),
    info: join(dir, 'trial.json'),
    out: join(KEPT, name),
  }
}
export const base = (t: Trial) => `http://localhost:${t.port}`
export function trialNamed(name: string): Trial {
  const { info } = placeOf(name)
  assert(existsSync(info), `there is no trial ${name}`)
  return JSON.parse(readFileSync(info, 'utf8'))
}
const save = (t: Trial) => writeFileSync(placeOf(t.name).info, JSON.stringify(t, null, 2))

/** One that no other trial has: a stopped one wakes at the address its app was made at. */
async function freePort(): Promise<number> {
  const taken = (existsSync(TRIALS) ? readdirSync(TRIALS) : []).flatMap((n) =>
    existsSync(placeOf(n).info) ? [trialNamed(n).port] : [],
  )
  const first = Number(process.env.VERIFY_PORT ?? 9400)
  for (let port = first; port < first + 100; port++) {
    if (taken.includes(port)) continue
    const free = await new Promise<boolean>((resolve) => {
      const s = createServer()
      s.once('error', () => resolve(false))
      s.listen(port, () => s.close(() => resolve(true)))
    })
    if (free) return port
  }
  throw new Error(`no free port between ${first} and ${first + 100}`)
}

/** Goes on after this script ends, until `stop`. */
async function boot(dir: string, port: number): Promise<{ proc: ChildProcess; log: () => string }> {
  const file = join(dir, 'server.log')
  writeFileSync(file, '')
  const out = openSync(file, 'a')
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    detached: true,
    env: {
      ...process.env,
      AINA_DATA: join(dir, 'data'),
      PORT: String(port),
      AINA_ORIGIN: `http://localhost:${port}`,
      AINA_TERMINAL: 'macos',
    },
    stdio: ['ignore', out, out],
  })
  proc.unref()
  const log = () => readFileSync(file, 'utf8')
  for (let i = 0; !log().includes('listening on'); i++) {
    assert(i < 150 && proc.exitCode === null, `the server did not start:\n${log()}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  return { proc, log }
}
const running = (t: Trial) =>
  spawnSync('ps', ['-o', 'command=', '-p', String(t.pid)])
    .stdout.toString()
    .includes('server/src/main.ts')
export async function wake(t: Trial): Promise<void> {
  if (running(t)) return
  t.pid = (await boot(placeOf(t.name).dir, t.port)).proc.pid ?? 0
  save(t)
}
export async function stop(t: Trial): Promise<void> {
  if (!running(t)) return
  process.kill(t.pid)
  for (let i = 0; i < 100 && running(t); i++) await new Promise((r) => setTimeout(r, 100))
}

/** A made-up photo: hills under a sky, each in its own color. */
const paint = (page: Page, p: Picture) =>
  page.evaluate(({ hue, width, height }) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    const c = canvas.getContext('2d')
    if (!c) throw new Error('no canvas')
    const sky = c.createLinearGradient(0, 0, 0, height)
    sky.addColorStop(0, `hsl(${hue} 60% 72%)`)
    sky.addColorStop(1, `hsl(${(hue + 40) % 360} 70% 90%)`)
    c.fillStyle = sky
    c.fillRect(0, 0, width, height)
    for (const [i, light] of [58, 42, 28].entries()) {
      c.fillStyle = `hsl(${(hue + 100) % 360} 30% ${light}%)`
      c.beginPath()
      c.moveTo(0, height)
      for (let x = 0; x <= width; x += 10)
        c.lineTo(x, height * (0.5 + i * 0.15) + Math.sin(x / (90 + i * 40) + hue + i) * height * 0.07)
      c.lineTo(width, height)
      c.fill()
    }
    return canvas.toDataURL('image/jpeg', 0.8).split(',')[1] ?? ''
  }, p)

async function fill(page: Page, projectId: string, seed: Seed): Promise<void> {
  const act = async <T>(name: string, input: object) => {
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    return call<T>(page, name, { projectId, basis, ...input })
  }
  const fileIds = new Map<string, string>()
  for (const p of seed.pictures?.files ?? []) {
    const folder = seed.pictures?.folder
    const base64 = await paint(page, p)
    const size = Buffer.from(base64, 'base64').length
    const { uploadId } = await call<{ uploadId: string }>(page, 'files.start_upload', {
      projectId,
      folder,
      name: p.name,
      size,
    })
    const sent = await page.evaluate(
      async ([url, data]) => {
        const body = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
        return (await fetch(url, { method: 'PUT', body })).json() as Promise<{ value: { id: string } }>
      },
      [`/api/files/uploads/${projectId}/${uploadId}?offset=0`, base64] as const,
    )
    fileIds.set(p.name, sent.value.id)
  }
  const nodeId = (
    await act<{ id: string }>('tree.create_node', { parentId: null, kind: 'database', title: seed.database })
  ).id
  await act('database.change_tables', {
    nodeId,
    ops: [
      ...seed.tables.map(({ name, columns }) => ({ op: 'add', name, columns })),
      { op: 'delete', table: '資料表 1' },
    ],
  })
  const writes = seed.tables.map(({ name, columns, rows }) => {
    const file = columns.find((c) => c.type === 'file')?.name
    const cells = rows.map((r) => (file ? { ...r, [file]: [r[file]].flat().map((n) => fileIds.get(String(n))) } : r))
    return { table: name, rows: cells.map((c) => ({ cells: c })) }
  })
  await act('database.write_tables', { nodeId, writes })
  if (!seed.doc) return
  const doc = await act<{ id: string }>('tree.create_node', { parentId: null, kind: 'doc', title: seed.doc.title })
  await act('doc.insert_blocks', { nodeId: doc.id, afterBlockId: null, markdown: seed.doc.markdown })
}

/** Leaves a server running, and ./aina in the model's folder. A trial of the same name is thrown away. */
export async function start(name: string, task: string, project: string, seed: Seed, language: Spoken): Promise<Trial> {
  const { dir, home, state, info } = placeOf(name)
  if (existsSync(info)) await stop(trialNamed(name))
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'data'), { recursive: true })
  mkdirSync(home)
  const port = await freePort()
  const { proc, log } = await boot(dir, port)
  const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO }).stdout.toString().trim()
  const trial: Trial = { name, task, projectId: '', port, pid: proc.pid ?? 0, commit }
  save(trial)
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ locale: 'zh-TW', timezoneId: 'Asia/Taipei' })
    const page = await context.newPage()
    await page.goto(await setupLink({ proc, log, ready: Promise.resolve() }))
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill(words[language].person)
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    trial.projectId = (await call<{ id: string }>(page, 'projects.create', { name: project })).id
    await fill(page, trial.projectId, seed)
    // Her agent's skills, tools and errors go by this.
    const profile = { displayName: words[language].person, timezone: 'Asia/Taipei', language }
    await call(page, 'account.update_profile', profile)
    const { id: agentId } = await call<{ id: string }>(page, 'agents.create', { name: 'Momo' })
    const issue = { agentId, name: null, expiresAt: null }
    const { token, mcpUrl } = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', issue)
    await context.storageState({ path: state })
    writeFileSync(join(home, '.connection.json'), JSON.stringify({ url: mcpUrl, token, language }))
  } finally {
    await browser.close()
  }
  save(trial)
  const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'aina.ts')], target: 'bun' })
  await Bun.write(join(home, '.aina.js'), built.outputs[0] ?? '')
  writeFileSync(join(home, 'aina'), `#!/bin/sh\nexec bun "$(dirname "$0")/.aina.js" "$@"\n`)
  chmodSync(join(home, 'aina'), 0o755)
  return trial
}

/** 小安's browser, on a phone or on a desktop. */
export async function visit(browser: Browser, t: Trial, phone: boolean): Promise<Page> {
  const context = await browser.newContext({
    storageState: placeOf(t.name).state,
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 860 },
    isMobile: phone,
    hasTouch: phone,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  return page
}

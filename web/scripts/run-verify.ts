/**
 * Builds web/ and runs the browser checks (verify*.ts), several at once. Each writes to a folder of its own
 * and takes its ports from VERIFY_PORT, so all they share is the machine. One that fails stops no other.
 *
 *   bun run --cwd web verify                       all of them, before a release
 *   bun run --cwd web verify sidebar members       verify-sidebar.ts and verify-members.ts
 *   bun run --cwd web verify --list                what each of them looks at
 *   bun run --cwd web verify --pictures sidebar    and put its chosen pictures into docs/decisions/assets/
 */
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'

const WEB = join(import.meta.dir, '..')
/** No check looks further than this past its VERIFY_PORT. The last one is held while the others are in use. */
const PORTS = 100
/** A check is up to six servers, each with a browser, at the same time. On a full machine they fail for no reason. */
const atOnce = Math.max(1, Math.min(6, Math.floor(availableParallelism() / 6)))

/** This takes minutes. Started last, everything else would be done long before it. */
const slowest = ['verify-languages-layout']
const source = (name: string) => readFileSync(join(import.meta.dir, `${name}.ts`), 'utf8')
const all = readdirSync(import.meta.dir)
  .filter((file) => /^verify.*\.ts$/.test(file))
  .map((file) => file.slice(0, -'.ts'.length))
  // After those, the longest files take about the longest.
  .sort((a, b) => slowest.indexOf(b) - slowest.indexOf(a) || source(b).length - source(a).length)

const asked = process.argv.slice(2)
/** Without it the pictures chosen for the docs stay in web/out/for-docs/. */
const pictures = asked.includes('--pictures')
const args = asked.filter((a) => a !== '--pictures')
if (args.includes('--list')) {
  for (const name of all.toSorted()) {
    const about =
      source(name)
        .match(/^\/\*\*([\s\S]*?)\*\//)?.[1]
        ?.replace(/\s*\n \* ?/g, ' ') ?? ''
    console.log(`${name.replace(/^verify-/, '')}: ${about.trim().split(/(?<=\.) /)[0]}`)
  }
  process.exit(0)
}

const unknown = args.filter((a) => !all.includes(a) && !all.includes(`verify-${a}`))
if (unknown.length) {
  console.error(`no such check: ${unknown.join(', ')}. \`bun run --cwd web verify --list\` says what there is.`)
  process.exit(2)
}
const waiting = args.length ? all.filter((n) => args.some((a) => n === a || n === `verify-${a}`)) : all

const built = Bun.spawnSync(['bun', 'run', 'build'], { cwd: WEB, stdout: 'inherit', stderr: 'inherit' })
if (built.exitCode !== 0) process.exit(built.exitCode)

/** Takes ports nobody else has, also not the checks of another checkout, for as long as this program runs. */
let next = Number(process.env.VERIFY_PORT ?? 20_000)
async function takePorts(): Promise<number> {
  for (;;) {
    const first = next
    next += PORTS
    const held = await new Promise<boolean>((resolve) => {
      const guard = createServer()
      guard.once('error', () => resolve(false))
      guard.listen({ port: first + PORTS - 1, host: '127.0.0.1', exclusive: true }, () => resolve(true))
    })
    if (held) return first
  }
}

const began = Date.now()
const total = waiting.length
const failed: string[] = []
let done = 0
async function work() {
  const port = await takePorts()
  for (let name = waiting.shift(); name; name = waiting.shift()) {
    const start = Date.now()
    const run = Bun.spawn(['bun', `scripts/${name}.ts`], {
      cwd: WEB,
      env: { ...process.env, VERIFY_PORT: String(port), ...(pictures ? { VERIFY_PICTURES: '1' } : {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const [out, err, code] = await Promise.all([
      new Response(run.stdout).text(),
      new Response(run.stderr).text(),
      run.exited,
    ])
    done += 1
    const took = `${Math.round((Date.now() - start) / 1000)}s`
    console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${done}/${total} ${name} ${took}`)
    if (code === 0) continue
    failed.push(name)
    console.log(`${out}${err}`.trim().replace(/^/gm, '     '))
  }
}
await Promise.all(Array.from({ length: Math.min(atOnce, total) }, work))

console.log(`\n${total - failed.length} of ${total} passed in ${Math.round((Date.now() - began) / 1000)}s`)
if (failed.length) {
  console.error(`failed: ${failed.join(', ')}`)
  console.error(`again: bun run --cwd web verify ${failed.join(' ')}`)
}
process.exit(failed.length ? 1 : 0)

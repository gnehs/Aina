/**
 * `bun run --cwd server test:isolation`: everything that keeps agents, their code and the web away from what
 * is not theirs, in containers with the rights of compose.yaml, and then what docs/architecture/isolation.md
 * says of each boundary beside what happened. A test that was skipped or not found fails the whole run.
 *
 *   --platform linux/amd64   build and run for that kind of processor
 *   terminal browser ...     only these places. The rest counts as not run, so this is never the full check
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allTests } from './before-release'
import { repoRoot } from './compose'
import { docker } from './docker'
import { boundariesOf, judge, readReport, type Seen, skippedEverywhere } from './isolation'
import { asIfNoLandlock, buildPlace, buildReal, diskOf, inPlace, type PlaceName, real } from './places'

const asked = process.argv.slice(2)
const at = asked.indexOf('--platform')
const platform = at === -1 ? null : (asked[at + 1] ?? null)
const only = asked.filter((_, i) => at === -1 || (i !== at && i !== at + 1))
const images = { name: process.env.AINA_TEST_IMAGES || 'aina-isolation', platform }
const mark = '===== report ====='

type Where = PlaceName | 'containers' | 'web'
const whereOf = (file: string): Where => {
  if (file.startsWith('web/')) return 'web'
  if (file === 'testing/containers.test.ts') return 'containers'
  // What needs a terminal or a Chromium says so in its source, and skips itself where there is none.
  const path = join(repoRoot, 'server/src', file)
  const source = existsSync(path) ? readFileSync(path, 'utf8') : ''
  if (/^(terminal|programs|backend)\//.test(file) || source.includes('AINA_TERMINAL_TEST')) return 'terminal'
  if (source.includes('findChromium')) return 'browser'
  return 'aina'
}

const boundaries = boundariesOf(readFileSync(join(repoRoot, 'docs/architecture/isolation.md'), 'utf8'))
const files = new Map<Where, Set<string>>()
for (const { file, branch } of boundaries.flatMap((b) => b.tests)) {
  if (branch) continue
  const where = whereOf(file)
  files.set(where, (files.get(where) ?? new Set()).add(file))
}

const sources = (names: Iterable<string>) => [...names].map((f) => `src/${f}`).sort()
const testCommand = (names: Iterable<string>, report: string) => [
  ...['bun', 'test', '--timeout', '60000', '--reporter=junit', `--reporter-outfile=${report}`],
  ...sources(names),
]
async function shown(argv: readonly string[], env: Readonly<Record<string, string>> = {}, cwd = repoRoot) {
  const p = Bun.spawn([...argv], {
    cwd,
    env: { ...process.env, ...env },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'inherit',
  })
  let all = ''
  let quiet = false
  const text = new TextDecoder()
  for await (const piece of p.stdout) {
    const said = text.decode(piece, { stream: true })
    all += said
    quiet ||= all.includes(mark)
    if (!quiet) process.stderr.write(said)
  }
  return { code: await p.exited, out: all }
}

/** `bun test` also ends badly for what is in no test: an error between two of them, or a file that does not load. */
type Ran = { readonly code: number; readonly seen: Seen[] }
/** Runs the files there and answers with what became of each test, or throws when they could not be run at all. */
const run: Readonly<Record<Where, (names: ReadonlySet<string>) => Promise<Ran>>> = {
  aina: (names) => inContainer('aina', names),
  browser: (names) => inContainer('browser', names),
  async terminal(names) {
    const first = await inContainer('terminal', names)
    const backends = new Set([...names].filter((name) => name.startsWith('backend/')))
    if (!backends.size) return first
    const second = await inContainer('terminal', backends, [asIfNoLandlock])
    return { code: first.code || second.code, seen: [...first.seen, ...second.seen] }
  },
  async containers(names) {
    const dir = mkdtempSync(join(tmpdir(), 'aina-isolation-'))
    const report = join(dir, 'report.xml')
    const env = { AINA_TEST_CONTAINERS: images.name, AINA_TEST_PLATFORM: platform ?? '', [allTests]: '1' }
    const { code } = await shown(testCommand(names, report), env, join(repoRoot, 'server'))
    if (!existsSync(report)) throw new Error('bun test left no report')
    const seen = readReport(readFileSync(report, 'utf8'))
    rmSync(dir, { recursive: true, force: true })
    return { code, seen }
  },
  async web(names) {
    const built = await shown(['bun', 'run', 'build:web'])
    if (built.code !== 0) throw new Error('the web app was not built')
    const seen: Seen[] = []
    let worst = 0
    for (const file of names) {
      // Without this it leaves WebKit out when it does not find it.
      const { code, out } = await shown(['bun', file], { VERIFY_ENGINES: 'webkit' })
      const steps = [...out.matchAll(/^\s*(PASS|FAIL) (.*)$/gm)]
      worst ||= code
      if (!steps.length) throw new Error(`${file} reported no steps`)
      seen.push(
        ...steps.map(([, how, name = '']) => ({ file, name, state: how === 'PASS' ? 'passed' : 'failed' }) as const),
      )
    }
    return { code: worst, seen }
  },
}
async function inContainer(place: PlaceName, names: ReadonlySet<string>, env: readonly string[] = []): Promise<Ran> {
  await buildPlace(images, place)
  const [report, code] = [`${diskOf(place)}/report.xml`, `${diskOf(place)}/code`]
  // The tests get a pipe of their own: bun leaves the one it writes to in a state in which `cat` gives up
  // halfway when nobody reads fast enough, and half a report looks like tests that were never run.
  const tests = `{ ${testCommand(names, report).join(' ')}; echo $? > ${code}; } 2>&1 | cat`
  const script = `${tests}; echo '${mark}'; cat ${report}; exit "$(cat ${code})"`
  const ran = await shown(['docker', ...inPlace(images, place, ['sh', '-c', script], [...env, `${allTests}=1`])])
  const [, xml = ''] = ran.out.split(mark)
  return { code: ran.code, seen: readReport(xml) }
}

/** The images each place needs. The terminal's tests bring their own. */
const needs: Readonly<Record<Where, readonly (typeof real)[number][]>> = {
  aina: ['aina'],
  terminal: [],
  browser: ['single'],
  containers: ['aina', 'browser', 'terminal'],
  web: [],
}
const order = (['aina', 'terminal', 'browser', 'containers', 'web'] as const).filter(
  (where) => files.has(where) && (!only.length || only.includes(where)),
)
const drop = (names: readonly string[]) => docker(['rmi', '-f', ...names.map((n) => `${images.name}:${n}`)])
const seen: Seen[] = []
const troubles: string[] = []
const built = new Set<string>()
for (const [i, where] of order.entries()) {
  const names = files.get(where) ?? new Set()
  console.error(`\n── ${where}：${[...names].join('、')}`)
  try {
    for (const target of needs[where]) {
      if (built.has(target)) continue
      await buildReal(images, target)
      built.add(target)
    }
    const ran = await run[where](names)
    seen.push(...ran.seen)
    if (ran.code !== 0) troubles.push(`${where} 的測試程序結束代碼是 ${ran.code}`)
  } catch (e) {
    troubles.push(`${where} 沒有跑起來：${e instanceof Error ? e.message : String(e)}`)
  }
  // They are large, so none stays longer than something still needs it.
  const later = new Set(order.slice(i + 1).flatMap((w) => needs[w]))
  const done = [...built].filter((t) => !real.some((r) => r === t && later.has(r)))
  for (const t of done) built.delete(t)
  await drop([...done, `in-${where}`])
}

const verdicts = judge(boundaries, seen)
const words = { held: '守住', open: '擋不住', broken: '沒過', later: '未併入', untested: '沒有測試' } as const
console.log(`\ndocs/architecture/isolation.md 的邊界，在 ${platform ?? '這台 Docker 的處理器'} 上\n`)
for (const v of verdicts)
  console.log(`${v.id.padEnd(4)}${words[v.state]}  ${v.what}${v.why.map((w) => `\n      ${w}`).join('')}`)

const failed = seen.filter((s) => s.state === 'failed')
const skipped = skippedEverywhere(seen)
for (const [title, list] of [
  ['沒過的測試', failed.map((s) => `${s.file}「${s.name}」`)],
  ['被跳過的測試', skipped.map((s) => `${s.file}「${s.name}」`)],
  ['沒有跑起來', troubles],
] as const) {
  if (list.length) console.log(`\n${title}：\n${list.map((l) => `  ${l}`).join('\n')}`)
}
const count = (state: keyof typeof words) => verdicts.filter((v) => v.state === state).length
const ok = !failed.length && !skipped.length && !troubles.length && !count('broken')
console.log(
  `\n${ok ? '通過' : '沒通過'}：守住 ${count('held')}、擋不住 ${count('open')}、沒過 ${count('broken')}、未併入 ${count('later')}、沒有測試 ${count('untested')}。跑了 ${seen.filter((s) => s.state !== 'skipped').length} 個測試。`,
)
process.exit(ok ? 0 : 1)

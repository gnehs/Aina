/**
 * `bun server/src/testing/ci-times.ts <run id>`: how long each test file took in a run of publish.yml, read from
 * its logs and written to server/ci-times/. CI shares the files out by these, so that its machines finish at
 * about the same time. A file that is not in there still runs. Do it again when one machine is much slower
 * than the others.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { repoRoot } from './compose'

export type Suite = 'server' | 'web' | 'confined' | 'terminal'
type Times = Readonly<Record<string, number>>
/** Under server/, so that the containers have them too. */
const kept = (suite: Suite) => `ci-times/${suite}.json`
const read = (path: string): Times => JSON.parse(readFileSync(path, 'utf8')).files

/** For `bun test --shard` in server/. It must not write to them: the next shard would share out another way. */
export const sharedOutBy = (suite: Suite) => `--timings=${kept(suite)}`

/** The same for files that run side by side, which only Bun can time. It writes to a copy, and `said` is for the log. */
export function sharedOutAndTimed(suite: Suite, folder: string) {
  const from = join(repoRoot, 'server', kept(suite))
  const copy = join(folder, `shard-${suite}.json`)
  copyFileSync(from, copy)
  return {
    args: [`--timings=${copy}`, '--update-timings'],
    said: () => {
      const before = read(from)
      const measured = Object.entries(read(copy)).filter(([name, ms]) => before[name] !== ms)
      return `times ${suite} ${JSON.stringify(Object.fromEntries(measured))}`
    },
  }
}

/** Of the jobs of publish.yml, those whose files run one after another, by their names. */
const inTurn = (job: string): Suite | null =>
  /^containers \((aina|single)/.test(job)
    ? 'confined'
    : /^containers \((terminal|backend)/.test(job)
      ? 'terminal'
      : null

/** Each line of the log starts with when it was written. */
const line = /^\uFEFF?(\d{4}-\S+Z) (.*)$/
const file = /^(?:##\[group\])?(src\/\S+\.test\.ts):$/
const measured = /^times (server|web) (\{.*\})$/

/** What a log says files took, in milliseconds. One that ran twice is there twice. */
export function* timesIn(job: string, log: string): Generator<[Suite, string, number]> {
  const suite = inTurn(job)
  let now: string | null = null
  let since = 0
  for (const raw of log.split('\n')) {
    const [, at, colored] = raw.match(line) ?? []
    if (!at || colored === undefined) continue
    const text = Bun.stripANSI(colored).trimEnd()
    const [, whose, json] = text.match(measured) ?? []
    if (json) for (const [name, ms] of Object.entries<number>(JSON.parse(json))) yield [whose as Suite, name, ms]
    const next = text.match(file)?.[1]
    if (!suite || !(next || /^Ran \d+ tests/.test(text))) continue
    // A file lasts until the next begins, the time to load it included.
    const when = Date.parse(at)
    if (now) yield [suite, now, when - since]
    now = next ?? null
    since = when
  }
}

async function gh(...args: string[]): Promise<string> {
  const run = Bun.spawn(['gh', 'api', ...args], { cwd: repoRoot, stdout: 'pipe', stderr: 'inherit' })
  const said = await new Response(run.stdout).text()
  if ((await run.exited) !== 0) throw new Error(`gh api ${args.join(' ')} failed`)
  return said
}

if (import.meta.main) {
  const id = process.argv[2]
  if (!id || !/^\d+$/.test(id)) throw new Error('which run? gh run list --workflow publish.yml')
  const listed: { jobs: { id: number; name: string }[] } = JSON.parse(
    await gh(`repos/{owner}/{repo}/actions/runs/${id}/jobs?per_page=100`),
  )
  const all: Record<Suite, Map<string, number>> = {
    server: new Map(),
    web: new Map(),
    confined: new Map(),
    terminal: new Map(),
  }
  await Promise.all(
    listed.jobs.map(async ({ id, name: job }) => {
      if (!/^(check \/ test|containers) /.test(job)) return
      const log = await gh('--allow-escape-sequences', `repos/{owner}/{repo}/actions/jobs/${id}/logs`)
      // Twice, or in two images: the slower one.
      for (const [suite, name, ms] of timesIn(job, log))
        all[suite].set(name, Math.max(all[suite].get(name) ?? 0, Math.round(ms)))
    }),
  )
  mkdirSync(join(repoRoot, 'server/ci-times'), { recursive: true })
  for (const suite of ['server', 'web', 'confined', 'terminal'] as const) {
    const times = all[suite]
    if (times.size === 0) {
      console.log(`${suite}: nothing in these logs, left as it was`)
      continue
    }
    const files = Object.fromEntries([...times].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
    writeFileSync(join(repoRoot, 'server', kept(suite)), `${JSON.stringify({ version: 1, files }, null, 2)}\n`)
    const total = [...times.values()].reduce((a, b) => a + b, 0)
    console.log(`${suite}: ${times.size} files, ${Math.round(total / 1000)} s`)
  }
}

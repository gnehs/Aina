/**
 * The limits of a process hold for all it takes, also for what shows on none of its processes: memory held in
 * odd places (testing/hoarding.py), files that were deleted and are still open, and CPU time of processes that
 * are gone before anyone looks. Only in the container: `bun run --cwd server test:terminal`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, actor, canDo, eventually, held, startedBackend, unit, why } from '../testing/backend'
import { contained } from '../testing/beside'

const hoarding = readFileSync(join(import.meta.dir, '..', 'testing', 'hoarding.py'), 'utf8')
const mb = 1024 * 1024
/** Of everything in this container, wherever it is held. */
const taken = () => {
  const stat = readFileSync('/sys/fs/cgroup/memory.stat', 'utf8')
  const of = (name: string) => Number(stat.match(new RegExp(`^${name} (\\d+)`, 'm'))?.[1] ?? 0)
  return (of('anon') + of('shmem') + of('kernel') + of('sock')) / mb
}
/** All CPU time of this container, in seconds, and so with some of the test's own. */
const cpu = () => Number(readFileSync('/sys/fs/cgroup/cpu.stat', 'utf8').match(/^usage_usec (\d+)/)?.[1]) / 1_000_000

describe.skipIf(!contained)('what a process takes', () => {
  const [memoryMb, cpuSeconds] = [320, 3]
  let b: Awaited<ReturnType<typeof startedBackend>>
  beforeAll(async () => {
    b = await startedBackend({ answerMs: 25_000, process: { memoryMb, cpuSeconds } })
    expect(await b.runner.problem()).toBeNull()
  })
  afterAll(async () => {
    await b?.stop()
  })
  afterEach(async () => {
    await b.runner.end(() => true, 0)
  })

  test('no more memory than it may, also where it shows on none of its processes', async () => {
    const over: string[] = []
    for (const way of ['memfd', 'shared', 'zero', 'system v', 'sockets', 'pipes']) {
      const before = taken()
      let most = 0
      const watch = setInterval(() => {
        most = Math.max(most, taken() - before)
      }, 20)
      const how = await why(
        act(
          b.runner,
          unit(actor),
          `const run = cp.spawn('python3', ['-c', ${JSON.stringify(hoarding)}, ${JSON.stringify(way)}], { stdio: ['ignore', 'pipe', 'inherit'] })
           await new Promise((r) => run.stdout.once('data', r))
           await new Promise((r) => setTimeout(r, 2500))`,
        ),
      )
      clearInterval(watch)
      const said = `${way}: ${how}, at most ${Math.round(most)} MB`
      console.log(said)
      // What is taken until the next look is taken. Sockets fill by gigabytes a second, up to what 16
      // processes can have open.
      if (most > (way === 'sockets' ? 1_100 : memoryMb + 200)) over.push(said)
      await b.runner.end(() => true, 0)
      await eventually(() => taken() - before < 50)
    }
    expect(over).toEqual([])
  }, 120_000)

  test('no more memory than it may in many processes, long before a second has passed', async () => {
    // With time to spare: on a slow machine filling it takes more than the few seconds the others may have.
    const roomy = await startedBackend({ answerMs: 25_000, process: { memoryMb, cpuSeconds: 60 } })
    expect(await roomy.runner.problem()).toBeNull()
    const most: number[] = []
    try {
      for (let i = 0; i < 4; i++) {
        const before = taken()
        let high = 0
        const watch = setInterval(() => {
          high = Math.max(high, taken() - before)
        }, 20)
        const how = why(
          act(
            roomy.runner,
            unit(actor),
            `cp.spawn('python3', ['-c', ${JSON.stringify(hoarding)}, 'ordinary'], { stdio: 'inherit' })
             await new Promise((r) => setTimeout(r, 10_000))`,
          ),
        )
        expect(await how).toBe('crashed')
        clearInterval(watch)
        expect(roomy.records.at(-1)?.failure?.detail).toContain('memory')
        most.push(Math.round(high))
        await roomy.runner.end(() => true, 0)
        await eventually(() => taken() - before < 50)
      }
    } finally {
      await roomy.stop()
    }
    console.log(`in many processes: at most ${most.join(', ')} MB`)
    expect(Math.max(...most)).toBeLessThan(memoryMb * 2.5)
  }, 60_000)

  test('no more room than it has, by files that are deleted and still open', async () => {
    const gate = held()
    const full = act<{ said: string; mb: number }>(
      b.runner,
      unit(actor, 'usr_one'),
      `const piece = new Uint8Array(1024 * 1024)
       let said = 'never full', mb = 0
       keep.open = []
       try {
         for (let i = 0; i < 400; i++) {
           const path = os.tmpdir() + '/' + i
           const fd = fs.openSync(path, 'w')
           fs.unlinkSync(path)
           keep.open.push(fd)
           for (let n = 0; n < 8; n++) mb += fs.writeSync(fd, piece) / piece.length
         }
       } catch (e) { said = e.code }
       await env({ kind: 'action', name: 'full', input: fs.readdirSync(os.tmpdir()) })
       return { said, mb }`,
      gate.env,
    )
    const call = await eventually(() => gate.calls[0], 30_000)
    expect(call.kind === 'action' && call.input).toEqual([])
    const write = `${canDo}\n return can(() => fs.writeFileSync(os.tmpdir() + '/mine', new Uint8Array(50 * 1024 * 1024)))`
    expect(await act<string>(b.runner, unit(actor, 'usr_two'), write)).toBe('yes')
    gate.release()
    const { said, mb } = await full
    expect(said).toBe('ENOSPC')
    expect(mb).toBeLessThanOrEqual(64)
    // The next one gets all of it.
    await b.runner.end(() => true, 0)
    for (const who of ['usr_a', 'usr_b', 'usr_c'])
      expect(await act<string>(b.runner, unit(actor, who), write)).toBe('yes')
  }, 60_000)

  test('no more CPU time than it may, also by processes that are gone when it is looked at', async () => {
    const busy = 'for ((i = 0; i < 40000; i++)); do :; done'
    const late: string[] = []
    for (const [name, ...argv] of [
      ['waited for', 'bash', '-c', `while :; do bash -c '${busy}'; done`],
      ['left to themselves', 'bash', '-c', `while :; do (bash -c '${busy}' &); sleep 0.1; done`],
      [
        ...['nobody is told of', 'perl', '-e'],
        `$SIG{CHLD} = 'IGNORE';
         while (1) { my $p = fork; if (!$p) { my $t = times; 1 while times - $t < 0.2; exit } waitpid $p, 0 }`,
      ],
      [
        ...['too short to be counted', 'perl', '-e'],
        `$SIG{CHLD} = 'IGNORE';
         while (1) { my $p = fork; if (!$p) { my $i = 0; $i++ while $i < 100000; exit } waitpid $p, 0 }`,
      ],
    ]) {
      const before = cpu()
      const how = await why(
        act(
          b.runner,
          unit(actor),
          `const [program, ...rest] = ${JSON.stringify(argv)}
           for (let i = 0; i < 3; i++) cp.spawn(program, rest, { stdio: 'ignore' })
           await new Promise((r) => setTimeout(r, 15_000))`,
        ),
      )
      const said = `${name}: ${how} after ${Math.round(cpu() - before)} s of CPU time`
      console.log(said)
      // 3 seconds, and what goes by until the next look.
      if (cpu() - before > 15 || how !== 'crashed' || !b.records.at(-1)?.failure?.detail?.includes('CPU'))
        late.push(said)
    }
    expect(late).toEqual([])
  }, 90_000)
})

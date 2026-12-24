/** What aina makes of a backend program that is not there yet, or that goes away while it is at it. */
import { afterEach, expect, test } from 'bun:test'
import { ownSocketPath, serveProgram } from '../programs/serve'
import { ProgramFailure } from '../programs/wire'
import { asked, eventually, noEnv, unit } from '../testing/backend'
import { RunFailure } from './contract'
import type { Events, Requests } from './protocol'
import { createBackendRunner } from './runner'

const stops: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop()
})
const at = { cron: '* * * * *', scheduledTime: 0 }
const why = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => (e instanceof RunFailure ? e.code : e),
  )

/** A program that is given every run and never says so: aina cannot know whether it had begun. */
async function program(socket: string, hello: () => Promise<void> = async () => undefined) {
  const begun: string[] = []
  const none = () => ({ kind: 'value', value: null })
  const no = () => {
    throw new ProgramFailure('internal', 'not in this test')
  }
  const server = await serveProgram<Requests, Events>({
    socket,
    handlers: {
      ...{ configure: none, give: none, take: none, drop: none, env_answer: none, env_piece: none, end: none },
      ...{ try_out: no, units: () => ({ units: [] }) },
      hello: async () => {
        await hello()
        return { problem: null }
      },
      fetch: ({ run }) => {
        begun.push(run)
        return new Promise(() => undefined)
      },
      scheduled: ({ run }) => {
        begun.push(run)
        return new Promise(() => undefined)
      },
    },
    onGone: async () => undefined,
    log: () => undefined,
  })
  let open = true
  const close = async () => {
    if (open) await server.close()
    open = false
  }
  stops.push(close)
  return { begun, close }
}
function runnerFor(socket: string) {
  const runner = createBackendRunner({ AINA_BACKEND_SOCKET: socket }, { told: () => ({ set: {}, origins: '' }) })
  stops.push(() => runner.stop())
  return runner
}

test('a program that is not there began nothing; one that goes away may have', async () => {
  const socket = ownSocketPath('runner-test')
  const runner = runnerFor(socket)
  const u = unit('export default {}')
  expect(await why(runner.scheduled(u, at, noEnv))).toBe('unavailable')
  const first = await program(socket)
  const runs = [why(runner.scheduled(u, at, noEnv)), why(runner.fetch(u, asked(), noEnv))]
  await eventually(() => first.begun.length === 2)
  await first.close()
  expect(await Promise.all(runs)).toEqual(['crashed', 'crashed'])
  expect(await why(runner.fetch(u, asked(), noEnv))).toBe('unavailable')
})

test('nothing starts for what was ended, or for whoever left, while the program was still being reached', async () => {
  const socket = ownSocketPath('runner-test')
  const go = Promise.withResolvers<void>()
  let greeted = false
  const { begun } = await program(socket, () => {
    greeted = true
    return go.promise
  })
  const runner = runnerFor(socket)
  const u = unit('export default {}')
  const left = new AbortController()
  const runs = [why(runner.scheduled(u, at, noEnv)), why(runner.fetch(u, asked('/', { signal: left.signal }), noEnv))]
  await eventually(() => greeted)
  await runner.end(() => true, 0)
  left.abort()
  go.resolve()
  expect(await Promise.all(runs)).toEqual(['busy', 'busy'])
  expect(begun).toEqual([])
})

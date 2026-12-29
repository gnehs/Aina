/** Terminal programs beside each other in one test file, each test with one to itself. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { turns } from '../core/flow'
import type { HostConfig } from '../terminal/host'
import type { Limits } from '../terminal/protocol'
import { sideBySide } from './side-by-side'

export type ProgramOptions = {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly places: { readonly workspaces: string; readonly socket: string; readonly runtime: string }
  readonly limits?: Partial<Limits>
  readonly changed?: Partial<Pick<HostConfig, 'kept' | 'lookMs' | 'dev' | 'clearing'>>
  /** Any name but those under `.nowhere` leads to this machine, and may. */
  readonly everyNameIsHere?: boolean
  /** `impatient`: pnpm does not wait between its tries. `firstLookFails`: pnpm does not start for the first look through packages. */
  readonly sandbox?: { readonly impatient?: boolean; readonly firstLookFails?: boolean } | undefined
}
export type Said = { readonly log: string } | { readonly look: true } | { readonly ready: true }

/** The users a program tries its locks with on Linux are the same for all of them. */
const inTurn = turns(process.platform === 'linux' ? 1 : Number.POSITIVE_INFINITY)

export const startProgram = (options: ProgramOptions, onLog: (message: string) => void = console.error) =>
  inTurn(() => started(options, onLog))

async function started(options: ProgramOptions, onLog: (message: string) => void) {
  const program = Bun.spawn([process.execPath, join(import.meta.dir, 'terminal-program.ts'), JSON.stringify(options)], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const ready = Promise.withResolvers<void>()
  const seen = { looks: 0 }
  async function listen() {
    let rest = ''
    for await (const piece of program.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + piece).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        const said = JSON.parse(line) as Said
        if ('log' in said) onLog(said.log)
        else if ('look' in said) seen.looks++
        else ready.resolve()
      }
    }
    ready.reject(new Error('the terminal program ended before it was ready'))
  }
  const heard = listen()
  await ready.promise
  return {
    pid: program.pid,
    /** How often it looked through the packages of a project, to clear them or to say how much there is. */
    seen,
    async stop() {
      await program.stdin.end()
      await program.exited
      await heard
    },
  }
}

/**
 * On Linux a project is a user of the machine, and every program gives out the same numbers from the first on.
 * Ending a project would end that of the program beside it too, so each gets some that no other test uses.
 */
export function numbersOfItsOwn(workspaces: string) {
  if (process.platform !== 'linux') return
  mkdirSync(workspaces, { recursive: true })
  writeFileSync(join(workspaces, '.last-uid'), String(given))
  given += 20
}
let given = 30_000

type Program = {
  /** As if it had just been started: no projects, and nothing noted of what was asked of it. */
  readonly fresh: () => Promise<unknown>
  readonly stop: () => Promise<unknown>
}

/** Started for the first test that asks and handed on, since each start tries all its locks first. */
export function programsBeside<P extends Program>(start: () => Promise<P>, usualMs?: number) {
  const beside = sideBySide(() => {
    let running: Promise<P> | null = null
    return {
      program() {
        running ??= start()
        return running
      },
      tidy: async () => (await running)?.fresh(),
      end: async () => (await running?.catch(() => null))?.stop(),
    }
  }, usualMs)
  const adds = (to: typeof beside.test) => (name: string, work: (program: P) => unknown, ms?: number) =>
    to(name, async (made) => work(await made.program()), ms)
  return {
    test: adds(beside.test),
    /** For one that starts a program itself, with other limits say. */
    testOfItsOwn: (name: string, work: () => unknown, ms?: number) => beside.test(name, work, ms),
    beforeReleaseOfItsOwn: (name: string, work: () => unknown, ms?: number) => beside.beforeRelease(name, work, ms),
    beforeRelease: adds(beside.beforeRelease),
  }
}

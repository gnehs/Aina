/**
 * Which Aina this is, for the About page and for bug reports (docs/decisions/75-about.md). Nothing here names
 * the machine, its address, its data folder, a person or a project.
 */
import { readFileSync } from 'node:fs'
import { release } from 'node:os'
import { assertSession, type Session } from '../core/actor'
import { fail } from '../core/errors'
import type { AinaDb } from '../store/aina-db'

export type ProgramState = 'ready' | 'off' | 'not_working'

/** The commit an image was built of, from the file the Dockerfile writes. null: run from source, or built by hand. */
export function readCommit(file: string): string | null {
  try {
    const said = readFileSync(file, 'utf8').trim()
    return /^[0-9a-f]{7,64}$/.test(said) ? said : null
  } catch {
    return null
  }
}

/** Read and not imported: it is outside server/src, where no import goes (layers.ts). */
export function readVersion(packageJson: string): string {
  const { version }: { version: string } = JSON.parse(readFileSync(packageJson, 'utf8'))
  return version
}

/** Why a program cannot be used, as its service says it, or null when it can. */
type NotReady = () => Promise<string | null>

export type AboutDeps = {
  readonly aina: AinaDb
  readonly version: string
  readonly commit: string | null
  readonly browser: NotReady
  readonly terminal: NotReady
  /** How long a program may take to say how it is. */
  readonly patienceMs?: number
}

export function createAbout(deps: AboutDeps) {
  const { aina, version, commit, patienceMs = 2000 } = deps

  /** The page does not wait for a program that is slow to answer. */
  const stateOf = (ask: NotReady): Promise<ProgramState> =>
    Promise.race([
      ask().then(
        (why): ProgramState => (why === null ? 'ready' : why === 'off' || why === 'absent' ? 'off' : 'not_working'),
        (): ProgramState => 'not_working',
      ),
      Bun.sleep(patienceMs).then((): ProgramState => 'not_working'),
    ])

  return {
    async read(session: Session) {
      assertSession(session)
      if (session.actor.kind !== 'human') return fail.notFound()
      const user = aina.user(session.actor.userId)
      if (!user?.isAdmin || user.disabled) return { version, commit, server: null }
      const [browser, terminal] = await Promise.all([stateOf(deps.browser), stateOf(deps.terminal)])
      const server = {
        bun: Bun.version,
        os: process.platform,
        arch: process.arch,
        kernel: release(),
        browser,
        terminal,
      }
      return { version, commit, server }
    },
  }
}
export type About = ReturnType<typeof createAbout>

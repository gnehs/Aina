/**
 * The server of an app while it is being written (docs/decisions/28): its source is what the project's
 * terminal has now, built by the same builder as a version and run by the same runner, never in the terminal.
 */
import { createHash } from 'node:crypto'
import type { BuildIssue } from '../core/apps'
import { devLimits } from '../core/dev-limits'
import type { BuildId, NodeId, ProjectId } from '../core/ids'
import { z } from '../core/schema'
import { text } from '../core/text'
import { build, planOf } from './build'
import { type SourceFile, serverEntry } from './bundle'
import { lockfileName } from './packages/lockfile'
import type { PackageStore } from './packages/store'

/** What `aina-dev` says of the source (app-kit/bin/aina-dev). `files` null: it is what we have. */
const said = z.object({
  hash: z.string().max(100),
  files: z
    .array(z.object({ path: z.string().max(1000), encoding: z.enum(['utf8', 'base64']), content: z.string() }))
    .max(2000)
    .nullable(),
})

/** The server in the project's terminal (actions/terminal-dev.ts), as far as this asks it. */
export type DevSource = {
  get(
    project: ProjectId,
    path: string,
    accept: string,
    quit: AbortSignal,
  ): Promise<{ readonly status: number; readonly body: Buffer } | 'too_large' | 'busy' | null>
}

export type DevProgram = {
  readonly id: BuildId
  /** null: there is no `server/index.ts`, or it cannot be built. */
  readonly program: { readonly source: Uint8Array; readonly map: string } | null
  /** Why it cannot be built, in words for whoever writes it. */
  readonly problem: string | null
}

/** Programs of apps in development that are kept, the least lately asked for going first. */
const kept = 16

export function createDevPrograms(deps: { dev: () => DevSource; packagesFor: (project: ProjectId) => PackageStore }) {
  const programs = new Map<NodeId, DevProgram & { readonly hash: string }>()
  const asking = new Map<NodeId, Promise<DevProgram | null>>()

  async function make(source: { root: string; files: SourceFile[] }, owner: string, project: ProjectId) {
    if (!source.files.some((f) => f.path === serverEntry(source.root))) return { program: null, problem: null }
    const only = { ...source, only: 'server' as const }
    const locked = source.files.some((f) => f.path === lockfileName)
    const planned = locked ? await planOf(owner, only) : ({ ok: true, plan: null } as const)
    const built = planned.ok ? await build(owner, only, planned.plan, deps.packagesFor(project)) : planned
    if (built.ok) {
      const program = built.server && { source: Buffer.from(built.server.source), map: built.server.map }
      return { program, problem: null }
    }
    // Nothing wrong with the source: it is not kept, so the next request tries again.
    return { program: null, problem: built.issues.map(line).join('\n'), again: built.again === true }
  }
  const line = (i: BuildIssue) =>
    `${i.file ?? ''}${i.line === null ? '' : `:${i.line}:${i.column}`} ${i.message}`.trim()

  async function ask(at: Ask): Promise<DevProgram | null> {
    const had = programs.get(at.nodeId)
    const path = `${at.base}@aina/server?have=${had?.hash ?? ''}`
    const answer = await deps
      .dev()
      // Its own time limit: requests that come together wait for one, and any of them may go away.
      .get(at.projectId, path, 'application/json', AbortSignal.timeout(devLimits.answerMs))
    if (answer === 'too_large') return { id: 'dev-' as BuildId, program: null, problem: text.apps.build.tooLarge }
    if (!answer || answer === 'busy' || answer.status !== 200) return null
    let json: unknown
    try {
      json = JSON.parse(answer.body.toString('utf8'))
    } catch {
      return null
    }
    const parsed = said.safeParse(json)
    if (!parsed.success) return null
    const { hash, files } = parsed.data
    if (had?.hash === hash) return keep(at.nodeId, had)
    if (!files) return null
    const made = await make({ root: at.root, files }, at.owner, at.projectId)
    const id = `dev-${made.program ? createHash('sha256').update(made.program.source).digest('hex') : hash}` as BuildId
    const found = { id, program: made.program, problem: made.problem }
    return 'again' in made && made.again ? found : keep(at.nodeId, { ...found, hash })
  }
  function keep(node: NodeId, found: DevProgram & { readonly hash: string }) {
    programs.delete(node)
    programs.set(node, found)
    for (const old of [...programs.keys()].slice(0, Math.max(0, programs.size - kept))) programs.delete(old)
    return found
  }

  type Ask = {
    projectId: ProjectId
    nodeId: NodeId
    /** The app's folder, `apps/<name>`. */
    root: string
    /** The app's address in development. */
    base: string
    owner: string
  }

  return {
    /** null: nothing answers in the terminal. Requests that come together ask once. */
    current(at: Ask): Promise<DevProgram | null> {
      const under = asking.get(at.nodeId)
      if (under) return under
      const made = ask(at).finally(() => asking.delete(at.nodeId))
      asking.set(at.nodeId, made)
      return made
    },
    /** What was found last, for the requests that are under way. */
    last: (node: NodeId): DevProgram | null => programs.get(node) ?? null,
    forget: (node: NodeId) => void programs.delete(node),
  }
}

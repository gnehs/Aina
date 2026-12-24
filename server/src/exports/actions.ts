/**
 * A node as a file people can open (decision 12). The file is built from what the caller can see, in
 * a child process, and either handed out as a short-lived download address or listed in the library.
 */
import { join } from 'node:path'
import { defineAction, type Handle, type ReadView } from '../actions/define'
import type { Scratch } from '../actions/exports'
import type { ProjectServices } from '../actions/services'
import { principalOf, type Session } from '../core/actor'
import { fail } from '../core/errors'
import { createNamer } from '../core/filename'
import { idPrefix, newId } from '../core/ids'
import { BasisSchema, NodeIdSchema, ProjectIdSchema, z } from '../core/schema'
import { text } from '../core/text'
import { type Lost, losses } from '../imports/shape'
import { isolate } from '../isolate/pool'
import { limits } from '../kinds/database/model'
import { addressed, addVersion, CurlSchema, downloadCommand } from '../kinds/files/actions'
import { folderOfNoApp, liveIn } from '../kinds/files/library'
import type { ExportJobs } from './child'
import { collect, spool, type Wanted } from './collect'
import { exportName } from './filename'
import { exportFormats } from './shape'

const t = text.exports
const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`

/** The largest sheet and database take well under this; see the measurements in decision 12. */
const child = isolate<ExportJobs>({
  entry: join(import.meta.dir, 'child.ts'),
  timeoutMs: 120_000,
  maxMemoryMb: 2048,
})

const what = {
  projectId: ProjectIdSchema,
  nodeId: NodeIdSchema,
  format: z.enum(exportFormats),
  tab: z.string().min(1).max(200).optional(),
  table: z.string().trim().min(1).max(limits.name).optional(),
  currentView: z.boolean().optional(),
  viewId: z.string().max(100).optional(),
}

type Source = {
  readonly view: ReadView
  readonly handle: Handle
  readonly services: Pick<ProjectServices, 'files' | 'exports'>
  readonly session: Session
}

type Built = { readonly path: string; readonly name: string; readonly mime: string; readonly lost: readonly Lost[] }

async function build({ view, handle, services, session }: Source, wanted: Wanted, at: Scratch): Promise<Built> {
  const owner = principalOf(session.actor)
  const lost = losses()
  const collected = await collect({ view, handle, files: services.files, owner, lost }, wanted)
  await spool(at.input, collected)
  const { head } = collected
  const pictures = head.kind === 'doc' ? Object.values(head.images).map((i) => i.path) : []
  const job = { spool: at.input, format: wanted.format, siteUrl: services.exports.siteUrl }
  const r = await child.run('run', owner, job, { read: [at.input, ...pictures], write: at.output })
  if (!r.ok) {
    if (r.why === 'unconfined') return fail.notAllowed(text.isolate.off)
    return fail.notAllowed(r.why === 'busy' ? t.issues.busy : t.issues.tooLarge)
  }
  for (const l of r.value.lost) lost.add(l.what, undefined, l.count)
  const where = new Map(r.value.lost.map((l) => [l.what, l.where]))
  return {
    path: at.output,
    name: exportName(collected.name, r.value.extension),
    mime: r.value.mime,
    lost: lost.list().map((l) => ({ ...l, where: [...l.where, ...(where.get(l.what) ?? [])] })),
  }
}

export const runExport = defineAction({
  name: 'export.run',
  summary: t.actions.run,
  mcp: { tool: 'export_node' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: false,
  input: z.object({ ...what, curl: CurlSchema }),
  example: { projectId: exampleProject, nodeId: exampleNode, format: 'xlsx' },
  run({ handle, view, services }, input) {
    return services.exports.scratch(handle, async (at) => {
      const built = await build({ view, handle, services, session: handle.session }, input, at)
      const link = await services.exports.publish(handle, input.nodeId, built.path, built)
      const { url, ...file } = link
      return addressed({ ...file, lost: built.lost }, url, input.curl ? downloadCommand(link.name, url) : null)
    })
  },
})

export const saveExport = defineAction({
  name: 'export.save',
  summary: t.actions.save,
  mcp: { tool: 'save_export' },
  impact: 'adds',
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...what, basis: BasisSchema }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, format: 'xlsx' },
  prepare: (view, input, { handle, services, by }) =>
    services.exports.scratch(handle, async (at) => {
      const built = await build({ view, handle, services, session: handle.session }, input, at)
      const stored = services.files.keep(handle, await Bun.file(built.path).bytes())
      return { ...stored, name: built.name, lost: built.lost, created_by: JSON.stringify(by) }
    }),
  run(tx, input, { name, lost, ...body }) {
    tx.node(input.nodeId)
    // Always a new file: an export never becomes a version of something a person put there.
    const folder = folderOfNoApp(tx, t.folder)
    const free = createNamer(liveIn(tx, folder).map((f) => f.name))(name)
    const file = { file_id: newId.file(), folder, name: free, version: 0, tags: '[]', deleted_at: null }
    return { file: addVersion(tx, file, body), lost }
  },
})

import { type AppManifest, type BuildIssue, maxSites, outsideHost } from '../core/apps'
import { explainIssues, NodeIdSchema, z } from '../core/schema'
import { text } from '../core/text'
import type { ReadView } from '../gate/view'
import { ConnectSchema, readConnect } from './connect'

const t = text.apps.build
const ids = z.array(NodeIdSchema).max(100).default([])
export const ManifestSchema = z.strictObject({
  read: ids,
  write: ids,
  files: z.boolean().default(false),
  sites: z.array(z.string().max(253)).max(maxSites).default([]),
  connect: ConnectSchema,
})

type Parsed = { ok: true; manifest: AppManifest } | { ok: false; issues: BuildIssue[] }

/**
 * Reads aina.json against the project as whoever pushed it sees it, so it can only name what they can.
 * `own`: the host names Aina is at, which are not outside sites.
 */
export function readManifest(file: string, source: string | null, view: ReadView, own: readonly string[]): Parsed {
  const issue = (message: string, line: number | null = null): BuildIssue => ({
    file,
    line,
    column: null,
    message,
    source: null,
  })
  if (source === null) return { ok: false, issues: [issue(t.manifestMissing)] }
  let json: unknown
  try {
    json = JSON.parse(source)
  } catch (e) {
    return { ok: false, issues: [issue(t.manifestJson(e instanceof Error ? e.message : String(e)))] }
  }
  const parsed = ManifestSchema.safeParse(json)
  if (!parsed.success) {
    return {
      ok: false,
      issues: explainIssues(parsed.error.issues).map((i) => issue(t.manifestShape(i.path, i.message))),
    }
  }
  const { read, write, files, sites } = parsed.data
  const lines = source.split('\n')
  const at = (id: string) => lines.findIndex((l) => l.includes(id)) + 1
  const connected = readConnect(parsed.data.connect)
  if ('problems' in connected) {
    return { ok: false, issues: connected.problems.map((p) => issue(p.message, at(`"${p.name}"`) || null)) }
  }
  const connect = Object.keys(connected.connect).length ? connected.connect : undefined
  const issues = [...new Set([...read, ...write])].flatMap((id) => {
    const kind = view.findNode(id)?.kind
    if (kind === undefined) return [issue(t.nodeMissing(id), at(id))]
    return write.includes(id) && kind !== 'database' && kind !== 'sheet' ? [issue(t.notWritable(id), at(id))] : []
  })
  for (const site of new Set(sites)) {
    if (!outsideHost(site, own)) issues.push(issue(t.badSite(site), at(site)))
  }
  if (issues.length) return { ok: false, issues }
  const unique = <T>(list: readonly T[]) => [...new Set(list)]
  const manifest = { read: unique(read), write: unique(write), files, sites: unique(sites) }
  return { ok: true, manifest: { ...manifest, ...(connect && { connect }) } }
}

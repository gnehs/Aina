import type { AppManifest, BuildIssue } from '../core/apps'
import type { NodeId } from '../core/ids'
import { explainIssues, NodeIdSchema, z } from '../core/schema'
import { text } from '../core/text'
import type { ReadView } from '../gate/view'

const t = text.apps.build
const ids = z.array(NodeIdSchema).max(100).default([])
export const ManifestSchema = z.strictObject({ read: ids, write: ids, files: z.boolean().default(false) })

type Parsed = { ok: true; manifest: AppManifest } | { ok: false; issues: BuildIssue[] }

/** Reads aina.json against the project as whoever pushed it sees it, so it can only name what they can. */
export function readManifest(file: string, source: string | null, view: ReadView): Parsed {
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
  const { read, write, files } = parsed.data
  const lines = source.split('\n')
  const at = (id: string) => lines.findIndex((l) => l.includes(id)) + 1
  const issues = [...new Set([...read, ...write])].flatMap((id) => {
    const kind = view.findNode(id)?.kind
    if (kind === undefined) return [issue(t.nodeMissing(id), at(id))]
    return write.includes(id) && kind !== 'database' && kind !== 'sheet' ? [issue(t.notWritable(id), at(id))] : []
  })
  if (issues.length) return { ok: false, issues }
  const unique = (list: readonly NodeId[]) => [...new Set(list)]
  return { ok: true, manifest: { read: unique(read), write: unique(write), files } }
}

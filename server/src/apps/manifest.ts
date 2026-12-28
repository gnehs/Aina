import { type AppManifest, type BuildIssue, maxSites, outsideHost } from '../core/apps'
import { type CoverWish, coverColorNames, coverLength, coverLimits, coverTemplates } from '../core/covers'
import { lookDensities, lookStyles } from '../core/looks'
import { type MapArea, mapLimits, readMapArea } from '../core/maps'
import { explainIssues, NodeIdSchema, z } from '../core/schema'
import { text } from '../core/text'
import type { ReadView } from '../gate/view'
import { ConnectSchema, readConnect } from './connect'

const t = text.apps.build
const ids = z.array(NodeIdSchema).max(100).default([])
const words = (length: number) =>
  z
    .string()
    .trim()
    .refine((s) => s !== '' && coverLength(s) <= length, { error: () => t.cover.length(length) })
export const ManifestSchema = z.strictObject({
  read: ids,
  write: ids,
  files: z.boolean().default(false),
  sites: z.array(z.string().max(253)).max(maxSites).default([]),
  connect: ConnectSchema,
  /** Each entry is read by `readMapArea`, which says better what is wrong. */
  maps: z.record(z.string(), z.unknown()).default({}),
  look: z
    .strictObject({
      style: z.enum(lookStyles),
      density: z.enum(lookDensities).optional(),
      color: z.enum(coverColorNames).optional(),
    })
    .optional(),
  cover: z
    .strictObject({
      template: z.enum(coverTemplates).optional(),
      color: z.enum(coverColorNames).optional(),
      line: words(coverLimits.line).optional(),
      points: z.array(words(coverLimits.point)).optional(),
    })
    .optional(),
})
/** A name goes into an address, and the SDK is asked for it. */
const mapName = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/

type Parsed = { ok: true; manifest: AppManifest } | { ok: false; issues: BuildIssue[] }

/**
 * Reads aina.json against the project as whoever pushed it sees it, so it can only name what they can.
 * `own`: the host names Aina is at, which are not outside sites.
 */
export function readManifest(
  file: string,
  source: string | null,
  view: ReadView,
  own: readonly string[],
  /** The app is still as Aina put it there, maybe before there were looks: it is a `tool`, not refused. */
  untouched = false,
): Parsed {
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
  const said = z.record(z.string(), z.unknown()).safeParse(json).data
  const missing = said !== undefined && !z.record(z.string(), z.unknown()).safeParse(said.look).success
  if (missing) json = { ...said, look: untouched && said.look === undefined ? { style: 'tool' } : undefined }
  // Said first, and along with whatever else is wrong. What a look that is there has wrong is the schema's to explain.
  const noLook: BuildIssue[] = missing && !untouched ? [{ ...issue(t.noLook), code: 'no_look' }] : []
  const refused = (issues: readonly BuildIssue[]): Parsed => ({ ok: false, issues: [...noLook, ...issues] })
  const parsed = ManifestSchema.safeParse(json)
  if (!parsed.success) {
    return refused(explainIssues(parsed.error.issues).map((i) => issue(t.manifestShape(i.path, i.message))))
  }
  const { read, write, files, sites, look } = parsed.data
  const lines = source.split('\n')
  const at = (id: string) => lines.findIndex((l) => l.includes(id)) + 1
  const connected = readConnect(parsed.data.connect)
  if ('problems' in connected) {
    return refused(connected.problems.map((p) => issue(p.message, at(`"${p.name}"`) || null)))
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
  const declared = Object.entries(parsed.data.maps)
  if (declared.length > mapLimits.perVersion) issues.push(issue(t.maps.tooMany(mapLimits.perVersion), at('"maps"')))
  const maps: Record<string, MapArea> = {}
  for (const [name, raw] of declared) {
    const line = at(`"${name}"`) || null
    if (!mapName.test(name)) {
      issues.push(issue(t.maps.name(name.slice(0, 80)), line))
      continue
    }
    const read = readMapArea(raw)
    if ('problem' in read) issues.push(issue(t.maps.entry(name, read.problem), line))
    else maps[name] = read.area
  }
  const cover: CoverWish | undefined =
    parsed.data.cover && Object.keys(parsed.data.cover).length ? parsed.data.cover : undefined
  const { template, points } = cover ?? {}
  const pointed = template === undefined || template === 'points'
  if (template === 'points' || points) {
    const count = points?.length ?? 0
    const line = at(points ? '"points"' : '"cover"')
    if (!pointed) issues.push(issue(t.cover.pointsUnused, line))
    else if (count < 1 || count > coverLimits.points) issues.push(issue(t.cover.points(coverLimits.points), line))
  }
  if (noLook.length || issues.length) return refused(issues)
  const unique = <T>(list: readonly T[]) => [...new Set(list)]
  const manifest = { read: unique(read), write: unique(write), files, sites: unique(sites) }
  return {
    ok: true,
    manifest: {
      ...manifest,
      ...(connect && { connect }),
      ...(declared.length && { maps }),
      ...(cover && { cover }),
      ...(look && { look }),
    },
  }
}

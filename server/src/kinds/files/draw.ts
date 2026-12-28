/**
 * A picture drawn from HTML and CSS and put in the library (docs/decisions/82): what an agent makes a poster or a
 * chart with. It is a file like any other, and shows files of the library its author may see. A cover, which
 * everybody with a link sees, never does (docs/decisions/81).
 */
import { defineAction, type Handle, type ReadView } from '../../actions/define'
import type { ProjectServices } from '../../actions/services'
import { principalOf } from '../../core/actor'
import { type DrawnType, type DrawProblem, drawingLimits } from '../../core/drawing'
import { fail } from '../../core/errors'
import { idPrefix, newId } from '../../core/ids'
import { Picture } from '../../core/picture'
import { BasisSchema, FileIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import { addVersion, FolderSchema, NameSchema } from './actions'
import { currentVersion, describeFile, liveAt } from './library'
import { filesTable } from './tables'

const t = text.files.drawing
const MB = 1024 * 1024
/** Small enough for a model to be shown the very picture that is kept. */
export const pictureLimits = { side: 2000, least: 16, files: 12, fileBytes: 8 * MB, bytes: 3 * MB } as const

const typeOf = (name: string): DrawnType | null => {
  const extension = name.toLowerCase().match(/\.(png|webp|jpe?g)$/)?.[1]
  return extension === undefined ? null : extension === 'png' || extension === 'webp' ? extension : 'jpeg'
}
const side = z.number().int().min(pictureLimits.least).max(pictureLimits.side)

/**
 * The files the page shows as `file:<id>`, in an attribute or a url(). One the author may not see is as one that
 * is not there.
 */
async function filesIn(
  html: string,
  { view, handle, files }: { view: ReadView; handle: Handle; files: ProjectServices['files'] },
): Promise<Record<string, string>> {
  const named = new Set([...html.matchAll(/["'(=]\s*file:(?!\/)([^"')\s>]*)/g)].map(([, id = '']) => id))
  const rows = [...named].map((said) => {
    const { data: id } = FileIdSchema.safeParse(said)
    const file = id && view.get(filesTable, { file_id: id })
    if (!file || file.deleted_at !== null) return fail.notAllowed(t.problems.missing(`file:${said.slice(0, 100)}`))
    return { id, size: currentVersion(view, file).size }
  })
  if (rows.length > pictureLimits.files || rows.reduce((sum, r) => sum + r.size, 0) > pictureLimits.fileBytes) {
    fail.notAllowed(t.files(pictureLimits.files, pictureLimits.fileBytes / MB))
  }
  const read = rows.map(async ({ id }) => {
    const { stream } = files.read(handle, { fileId: id }, { maxBytes: pictureLimits.fileBytes })
    return [`file:${id}`, Buffer.from(await new Response(stream()).arrayBuffer()).toString('base64')] as const
  })
  return Object.fromEntries(await Promise.all(read))
}

const says = (p: DrawProblem): string => ('what' in p ? t.problems[p.why](p.what) : t.problems[p.why])

export const drawPicture = defineAction({
  name: 'files.draw',
  summary: t.action,
  mcp: { tool: 'draw_picture' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    projectId: ProjectIdSchema,
    basis: BasisSchema,
    html: z.string().refine((s) => Buffer.byteLength(s) <= drawingLimits.htmlBytes, {
      error: () => t.html(drawingLimits.htmlBytes / 1024),
    }),
    width: side,
    height: side,
    folder: FolderSchema.optional(),
    name: NameSchema.refine((name) => typeOf(name) !== null, { error: () => t.name }),
  }),
  example: {
    projectId: `${idPrefix.project}01JEXAMPLE0000000000000000`,
    basis: 0,
    html: '<div style="width:1080px;height:1350px;background:#0b5257"></div><b>1</b>',
    width: 1080,
    height: 1350,
    folder: text.examples.photos,
    name: 'poster.png',
  },
  async prepare(view, { html, width, height, name }, { handle, services, by, dryRun }) {
    const type = typeOf(name) ?? 'png'
    const pictures = await filesIn(html, { view, handle, files: services.files })
    const as = [{ type, most: pictureLimits.bytes }]
    const drawn = await services.drawing.page(principalOf(handle.session.actor), { html, width, height, pictures, as })
    if (!drawn.ok) {
      if ('problems' in drawn) return fail.notAllowed(text.joins.sentences(drawn.problems.map(says)))
      if (drawn.why === 'unconfined') return fail.notAllowed(text.isolate.off)
      return fail.notAllowed(drawn.why === 'busy' ? t.busy : t.lost)
    }
    const stored = services.files.keep(handle, drawn.bytes, dryRun)
    return { ...stored, created_by: JSON.stringify(by), picture: new Picture(`image/${type}`, drawn.bytes) }
  },
  /** As an upload of that name would be: a new version of the file that has it. */
  run(tx, { folder = '', name }, { picture, ...body }) {
    const existing = liveAt(tx, folder, name)
    const now = existing && currentVersion(tx, existing)
    if (existing && now?.sha256 === body.sha256) return { file: describeFile(existing, now), picture }
    const file = existing ?? { file_id: newId.file(), folder, name, version: 0, tags: '[]', deleted_at: null }
    return { file: addVersion(tx, file, body), picture }
  },
})

/**
 * The pictures of a doc (decision 37). A doc shows pictures of this project's file library and no others:
 * a write may not bring in any other address, though one a doc already holds stays where it is.
 */
import type { PrepareContext, ReadView } from '../../actions/define'
import { fileMime, fileRefs } from '../../actions/file-refs'
import { fail } from '../../core/errors'
import { imageSizeOf, imageTypes } from '../../core/image-size'
import { FileIdSchema } from '../../core/schema'
import { text } from '../../core/text'
import { type DocBlock, imageMarkdown, parseFileUrl } from './blocks'
import type { Rendered, Stored } from './document'

/** Enough for the header of any picture, a camera's notes and thumbnail ahead of it included. */
const headerBytes = 512 * 1024
const largestRead = 100 * 1024 * 1024

const isPicture = (view: ReadView, url: string) => {
  const at = parseFileUrl(url)
  return !!at && imageTypes.has(fileMime(view, at.fileId, at.version) ?? '')
}

/** Refuses a write that would put a picture in the doc from anywhere but the library. */
export function checkPictures(view: ReadView, doc: readonly Stored[], fresh: Iterable<Rendered>): void {
  const had = new Set(doc.flatMap((s) => (s.block.type === 'image' ? [s.block.props.url] : [])))
  for (const { block } of fresh) {
    if (block.type !== 'image' || had.has(block.props.url) || isPicture(view, block.props.url)) continue
    fail.invalid([{ path: 'markdown', message: text.doc.issues.notAPicture(block.props.url.slice(0, 200)) }])
  }
}

/** An agent's picture without its size gets it from the file, so the page can keep the room before it loads. */
export async function sized(view: ReadView, ctx: PrepareContext, fresh: readonly Rendered[]): Promise<Rendered[]> {
  const out: Rendered[] = []
  for (const item of fresh) out.push(await measured(view, ctx, item))
  return out
}

async function measured(view: ReadView, ctx: PrepareContext, item: Rendered): Promise<Rendered> {
  const { block } = item
  if (block.type !== 'image' || block.props.naturalWidth || !isPicture(view, block.props.url)) return item
  const at = parseFileUrl(block.props.url)
  const fileId = FileIdSchema.safeParse(at?.fileId).data
  // One in the trash is not read: the doc shows nothing for it anyway.
  if (!at || !fileId || fileRefs(view, new Set([fileId]))[0]?.file.gone !== false) return item
  const file = ctx.services.files.read(ctx.handle, { fileId, version: at.version }, { maxBytes: largestRead })
  const found = imageSizeOf(await Bun.file(file.path).slice(0, headerBytes).bytes())
  if (!found?.width || !found.height) return item
  const props = { ...block.props, naturalWidth: found.width, naturalHeight: found.height }
  const next: DocBlock = { ...block, props }
  return { block: next, md: imageMarkdown(props) }
}

/**
 * The pictures of a doc (decision 37). A doc shows pictures of this project's file library and no others:
 * a write may not bring in any other address, though one a doc already holds stays where it is.
 */
import type { PrepareContext, ReadView } from '../../actions/define'
import { fileMime, fileRefs } from '../../actions/file-refs'
import { fail } from '../../core/errors'
import { headerBytes, type ImageSize, imageSizeOf, imageTypes } from '../../core/image-size'
import { FileIdSchema } from '../../core/schema'
import { text } from '../../core/text'
import { type DocBlock, imageMarkdown, parseFileUrl } from './blocks'
import type { Rendered, Stored } from './document'

const largestRead = 100 * 1024 * 1024

const isPicture = (view: ReadView, url: string) => {
  const at = parseFileUrl(url)
  return !!at && imageTypes.has(fileMime(view, at.fileId, at.version) ?? '')
}

/**
 * Refuses a write that would put a picture in the doc from anywhere but the library. `why` says so to
 * whoever wrote: an agent is told which tool to use, a person is not.
 */
export function checkPictures(
  view: ReadView,
  doc: readonly Stored[],
  fresh: Iterable<Rendered>,
  why: (url: string) => string = text.doc.issues.notAPicture,
): void {
  const had = new Set(doc.flatMap((s) => (s.block.type === 'image' ? [s.block.props.url] : [])))
  for (const { block } of fresh) {
    if (block.type !== 'image' || had.has(block.props.url) || isPicture(view, block.props.url)) continue
    fail.invalid([{ path: 'markdown', message: why(block.props.url.slice(0, 200)) }])
  }
}

/** An agent's picture without its size gets it from the file, so the page can keep the room before it loads. */
export async function sized(view: ReadView, ctx: PrepareContext, fresh: readonly Rendered[]): Promise<Rendered[]> {
  /** One write may name a file many times: it is measured once. */
  const found = new Map<string, Promise<ImageSize | null>>()
  const out: Rendered[] = []
  for (const item of fresh) {
    const { block } = item
    if (block.type !== 'image' || block.props.naturalWidth || !isPicture(view, block.props.url)) {
      out.push(item)
      continue
    }
    const size = found.get(block.props.url) ?? measure(view, ctx, block.props.url)
    found.set(block.props.url, size)
    const known = await size
    if (!known) {
      out.push(item)
      continue
    }
    const props = { ...block.props, naturalWidth: known.width, naturalHeight: known.height }
    const next: DocBlock = { ...block, props }
    out.push({ block: next, md: imageMarkdown(props) })
  }
  return out
}

async function measure(view: ReadView, ctx: PrepareContext, url: string): Promise<ImageSize | null> {
  const at = parseFileUrl(url)
  const fileId = FileIdSchema.safeParse(at?.fileId).data
  // One in the trash is not read: the doc shows nothing for it anyway.
  if (!at || !fileId || fileRefs(view, new Set([fileId]))[0]?.file.gone !== false) return null
  const file = ctx.services.files.read(ctx.handle, { fileId, version: at.version }, { maxBytes: largestRead })
  return imageSizeOf(await Bun.file(file.path).slice(0, headerBytes).bytes())
}

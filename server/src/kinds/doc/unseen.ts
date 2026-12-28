/** A page for someone who sees only part of the project: what it says of pages elsewhere is taken out. */
import type { NodeId } from '../../core/ids'
import { type DocBlock, EMBED_URL, type Inline, isListItem, type ListChild, parseEmbedUrl } from './blocks'
import { blockMarkdown } from './serialize'
import { storedBlock } from './stored'

const EMBED_URLS = new RegExp(EMBED_URL.source.slice(1, -1), 'g')
/** No node has this id, so what names it is shown as naming nothing. */
const NOBODY = 'unseen'

/** The node an address is of: an embed's, or a page of Aina's own (web/src/state/router.ts), at whatever host. */
function nodeIn(href: string): string | null {
  const embed = parseEmbedUrl(href)
  if (embed) return embed.target
  if (!URL.canParse(href, 'http://aina')) return null
  const [p, , n, node] = new URL(href, 'http://aina').pathname.split('/').filter(Boolean)
  if (p !== 'p' || n !== 'n' || !node) return null
  try {
    return decodeURIComponent(node)
  } catch {
    return node
  }
}

/** A stored block, with each link to a node that `seen` says no to left as its words, and each embed of one empty. */
export function withoutUnseen<R extends { readonly content: string; readonly md: string }>(
  row: R,
  seen: (target: string) => boolean,
): R {
  const kept = (content: Inline): Inline =>
    content.flatMap((c) => {
      const node = c.type === 'link' ? nodeIn(c.href) : null
      return c.type === 'link' && node !== null && !seen(node) ? c.content : [c]
    })
  const child = (b: ListChild): ListChild => {
    if (b.type === 'codeBlock') return b
    if (!isListItem(b)) return { ...b, content: kept(b.content) }
    return { ...b, content: kept(b.content), children: b.children.map(child) }
  }
  const shown = (b: DocBlock): DocBlock => {
    switch (b.type) {
      case 'image':
      case 'divider':
      case 'codeBlock':
        return b
      case 'embed':
        return seen(b.props.target) ? b : { ...b, props: { ...b.props, target: NOBODY, view: '' } }
      case 'table': {
        const rows = b.content.rows.map((r) => ({
          cells: r.cells.map((c) => ({ ...c, content: kept(c.content) })),
        }))
        return { ...b, content: { ...b.content, rows } }
      }
      case 'heading':
      case 'quote':
        return { ...b, content: kept(b.content) }
      default:
        return child(b)
    }
  }
  /** Written out in the text, where no link is. */
  const urls = (s: string) =>
    s.replace(EMBED_URLS, (url, kind: string, target: string) => (seen(target) ? url : `aina://${kind}/${NOBODY}`))

  if (!/"embed"|"href"|aina:/.test(row.content)) return row
  const stored = storedBlock(row.content)
  if (!stored) throw new Error('a stored block does not hold up')
  const block = shown(stored.block)
  return { ...row, content: urls(JSON.stringify(block)), md: urls(blockMarkdown(block)) }
}

/** The node a stored block embeds, when `withoutUnseen` would leave that embed empty; else null. */
export function unseenEmbed(content: string, seen: (target: string) => boolean): NodeId | null {
  const block = storedBlock(content)?.block
  if (block?.type !== 'embed') return null
  const { target } = block.props
  return seen(target) ? null : (target as NodeId)
}

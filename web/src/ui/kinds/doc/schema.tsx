import {
  BlockNoteSchema,
  createHeadingBlockSpec,
  createImageBlockConfig,
  defaultBlockSpecs,
  defaultStyleSpecs,
  imageParse,
} from '@blocknote/core'
import { FilePanelExtension } from '@blocknote/core/extensions'
import { createReactBlockSpec } from '@blocknote/react'
import { AppWindow, ExternalLink, Image as ImageIcon, LayoutDashboard } from 'lucide-react'
import { isNodeKind, type NodeId, type ProjectId } from '../../../domain'
import { navigate } from '../../../state/router'
import { nodeById } from '../../../state/workspace'
import { text } from '../../../text'
import { iconOfKind } from '../../icons'

/** The kinds an embed may point at, as in server/src/kinds/doc/blocks.ts. */
const EMBED_KINDS = ['sheet', 'database', 'dashboard', 'app'] as const
type EmbedKind = (typeof EMBED_KINDS)[number]

const EMBED_URL = /^aina:\/\/(sheet|database|dashboard|app)\/([A-Za-z0-9_-]{1,64})(?:\?view=([A-Za-z0-9_-]{0,64}))?$/

function parseEmbedUrl(url: string): { kind: EmbedKind; target: string; view: string } | null {
  const m = EMBED_URL.exec(url)
  if (!m) return null
  return { kind: m[1] as EmbedKind, target: m[2] ?? '', view: m[3] ?? '' }
}

const embedUrl = (p: { kind: string; target: string; view: string }) =>
  `aina://${p.kind}/${p.target}${p.view ? `?view=${p.view}` : ''}`

function EmbedCard({ kind, target, title }: { kind: string; target: string; title: string }) {
  const node = nodeById(target)
  const Icon = isNodeKind(kind) ? iconOfKind(kind) : kind === 'dashboard' ? LayoutDashboard : AppWindow
  const name = title || node?.title || text.doc.embed.untitled
  return (
    <div className="doc-embed" contentEditable={false} data-embed-kind={kind}>
      <span className="doc-embed-icon" aria-hidden="true">
        <Icon size={18} strokeWidth={1.75} />
      </span>
      <span className="doc-embed-text">
        <span className="doc-embed-title">{name}</span>
        <span className="doc-embed-meta">
          {text.doc.embed.kind[kind] ?? kind} · {node ? text.doc.embed.later : text.doc.embed.missing}
        </span>
      </span>
      {node ? (
        <button
          type="button"
          className="button small"
          onClick={() => navigate({ name: 'node', projectId: node.projectId as ProjectId, nodeId: node.id as NodeId })}
        >
          {text.doc.embed.open}
        </button>
      ) : null}
    </div>
  )
}

/**
 * A placeholder for a sheet, database, dashboard or app shown inside a doc. In Markdown it is an image
 * line with an `aina://` address (decision 15-1 section 3); here it is a card that opens the node.
 */
const embedBlock = createReactBlockSpec(
  {
    type: 'embed',
    propSchema: {
      kind: { default: 'sheet', values: EMBED_KINDS },
      target: { default: '' },
      view: { default: '' },
      title: { default: '' },
    },
    content: 'none',
  },
  {
    parse: (el) => {
      if (el.tagName !== 'IMG') return undefined
      const parsed = parseEmbedUrl(el.getAttribute('src') ?? '')
      return parsed ? { ...parsed, title: el.getAttribute('alt') ?? '' } : undefined
    },
    runsBefore: ['image'],
    render: ({ block }) => <EmbedCard kind={block.props.kind} target={block.props.target} title={block.props.title} />,
    toExternalHTML: ({ block }) => <img src={embedUrl(block.props)} alt={block.props.title} />,
  },
)

function ImageLink({ url, name }: { url: string; name: string }) {
  const t = text.doc.image
  let host = ''
  try {
    const u = new URL(url)
    host = u.protocol === 'https:' || u.protocol === 'http:' ? u.host : ''
  } catch {
    host = ''
  }
  if (!host) return <span className="doc-image-link">{t.unsafe}</span>
  return (
    <a className="doc-image-link" href={url} target="_blank" rel="noopener noreferrer nofollow" contentEditable={false}>
      <span className="doc-embed-icon" aria-hidden="true">
        <ImageIcon size={18} strokeWidth={1.75} />
      </span>
      <span className="doc-embed-text">
        <span className="doc-embed-title">{name || t.external}</span>
        <span className="doc-embed-meta">
          {host} · {t.hint}
        </span>
      </span>
      <ExternalLink className="doc-image-open" size={16} strokeWidth={1.75} aria-hidden="true" />
    </a>
  )
}

/**
 * Images are addresses on other sites. The page's CSP loads images from Aina itself only, so a doc
 * cannot be used to track who reads it: the image shows as a link card until the file library stores
 * images on this server (rationale.md, Implementation reconciliation).
 */
const imageBlock = createReactBlockSpec(createImageBlockConfig, {
  meta: { fileBlockAccept: ['image/*'] },
  parse: imageParse(),
  runsBefore: ['file'],
  render: ({ block, editor }) =>
    block.props.url ? (
      <ImageLink url={block.props.url} name={block.props.name} />
    ) : (
      <button
        type="button"
        className="doc-image-add"
        contentEditable={false}
        onClick={() => editor.getExtension(FilePanelExtension)?.showMenu(block.id)}
      >
        <ImageIcon size={18} strokeWidth={1.75} aria-hidden="true" />
        {text.doc.image.add}
      </button>
    ),
  toExternalHTML: ({ block }) => (block.props.url ? <img src={block.props.url} alt={block.props.name} /> : null),
})

/**
 * Only what Markdown can hold (decision 15-1): no toggles, video, audio or files, no underline or
 * colours. Block colour and alignment props remain in BlockNote's specs; the toolbar offers neither.
 */
const { toggleListItem: _t, video: _v, audio: _a, file: _f, heading: _h, image: _i, ...kept } = defaultBlockSpecs
const { underline: _u, textColor: _c, backgroundColor: _b, ...keptStyles } = defaultStyleSpecs

export const docSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...kept,
    heading: createHeadingBlockSpec({ allowToggleHeadings: false }),
    image: imageBlock(),
    embed: embedBlock(),
  },
  styleSpecs: keptStyles,
})

export type DocEditor = typeof docSchema.BlockNoteEditor

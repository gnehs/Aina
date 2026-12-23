import {
  BlockNoteSchema,
  createHeadingBlockSpec,
  createImageBlockConfig,
  defaultBlockSpecs,
  defaultStyleSpecs,
  imageParse,
} from '@blocknote/core'
import { createReactBlockSpec } from '@blocknote/react'
import { AppWindow, ExternalLink, Image as ImageIcon, LayoutDashboard } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../../api/client'
import { isNodeKind, type NodeId, type ProjectId } from '../../../domain'
import { navigate } from '../../../state/router'
import { nodeById } from '../../../state/workspace'
import { text } from '../../../text'
import { copyText } from '../../clipboard'
import { iconOfKind } from '../../icons'
import '../../../styles/import.css'
import { parseStoredImage } from './blocks'
import { StoredImage } from './images'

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

/** What the table an embedded database shows is called, or null: none was said, it is gone, or it is not read yet. */
function useTableName(kind: string, projectId: string | undefined, nodeId: string, tableId: string) {
  const [name, setName] = useState<string | null>(null)
  useEffect(() => {
    if (kind !== 'database' || !projectId || !tableId) return
    const stop = new AbortController()
    api.call('database.table_names', { projectId, nodeId }, { signal: stop.signal }).then(
      ({ tables }) => setName(tables.find((x) => x.id === tableId)?.name ?? null),
      () => {},
    )
    return () => stop.abort()
  }, [kind, projectId, nodeId, tableId])
  return name
}

function EmbedCard({ kind, target, view }: { kind: string; target: string; view: string }) {
  const node = nodeById(target)
  const table = useTableName(kind, node?.projectId, target, view)
  const Icon = isNodeKind(kind) ? iconOfKind(kind) : kind === 'dashboard' ? LayoutDashboard : AppWindow
  const title = node?.title ?? text.doc.embed.untitled
  const name = table && table !== title ? `${title}・${table}` : title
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
          onClick={() =>
            navigate({
              ...{ name: 'node', projectId: node.projectId as ProjectId, nodeId: node.id as NodeId },
              ...(table ? { tableId: view } : {}),
            })
          }
        >
          {text.doc.embed.open}
        </button>
      ) : null}
    </div>
  )
}

/**
 * A placeholder for a sheet, database, dashboard or app shown inside a doc. In Markdown it is an image
 * line with an `aina://` address (decision 15-1 section 3); here it is a card that opens the node. Its
 * title is the node's own, looked up when shown, never stored in the doc.
 */
const embedBlock = createReactBlockSpec(
  {
    type: 'embed',
    propSchema: {
      kind: { default: 'sheet', values: EMBED_KINDS },
      target: { default: '' },
      view: { default: '' },
    },
    content: 'none',
  },
  {
    parse: (el) => {
      if (el.tagName !== 'IMG') return undefined
      return parseEmbedUrl(el.getAttribute('src') ?? '') ?? undefined
    },
    runsBefore: ['image'],
    render: ({ block }) => <EmbedCard kind={block.props.kind} target={block.props.target} view={block.props.view} />,
    toExternalHTML: ({ block }) => <img src={embedUrl(block.props)} alt={nodeById(block.props.target)?.title ?? ''} />,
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
 * cannot be used to track who reads it: such an image shows as a link card. One in the file library is
 * on this server and shows as a picture (rationale.md, Implementation reconciliation).
 */
const imageConfig = (options: NonNullable<Parameters<typeof createImageBlockConfig>[0]> = {}) => {
  const config = createImageBlockConfig(options)
  const size = { default: undefined, type: 'number' as const }
  return { ...config, propSchema: { ...config.propSchema, naturalWidth: size, naturalHeight: size } }
}
const imageBlock = createReactBlockSpec(imageConfig, {
  meta: { fileBlockAccept: ['image/*'] },
  parse: imageParse(),
  runsBefore: ['file'],
  render: ({ block, editor }) => {
    const { name } = block.props
    if (parseStoredImage(block.props.url)) {
      return <StoredImage block={block} editor={editor} />
    }
    return block.props.url ? <ImageLink url={block.props.url} name={name} /> : null
  },
  toExternalHTML: ({ block }) => (block.props.url ? <img src={block.props.url} alt={block.props.name} /> : null),
})

/**
 * A code block with a button that copies it, for readers too: what a doc puts in one is mostly there to
 * be pasted somewhere else.
 */
const plainCode = defaultBlockSpecs.codeBlock
const drawCode = plainCode.implementation.render
const codeBlock: typeof plainCode = {
  ...plainCode,
  implementation: {
    ...plainCode.implementation,
    render(...args) {
      // BlockNote's own code block always has one; the type allows for blocks that do not.
      if (!drawCode) throw new Error('the code block cannot be drawn')
      const view = drawCode.apply(this, args)
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'button small doc-code-copy'
      button.contentEditable = 'false'
      button.textContent = text.doc.copyCode
      // Keeps the cursor and the keyboard where they are.
      button.addEventListener('mousedown', (e) => e.preventDefault())
      button.addEventListener('click', () => {
        // Asked of the page now: ProseMirror may have redrawn the text since the block was made.
        const code = button.closest('[data-content-type="codeBlock"]')?.querySelector('pre code')
        void copyText(code?.textContent ?? '').then((done) => {
          button.textContent = done === 'failed' ? text.doc.copyFailed : text.doc.copied
          setTimeout(() => {
            button.textContent = text.doc.copyCode
          }, 2000)
        })
      })
      view.dom.append(button)
      return {
        ...view,
        ignoreMutation: (m) => button.contains(m.target) || (view.ignoreMutation?.(m) ?? false),
      }
    },
  },
}

/**
 * Only what Markdown can hold (decision 15-1): no toggles, video, audio or files, no underline or
 * colours. Block colour and alignment props remain in BlockNote's specs; the toolbar offers neither.
 */
const { toggleListItem: _t, video: _v, audio: _a, file: _f, heading: _h, image: _i, ...kept } = defaultBlockSpecs
const { underline: _u, textColor: _c, backgroundColor: _b, ...keptStyles } = defaultStyleSpecs

export const docSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...kept,
    codeBlock,
    heading: createHeadingBlockSpec({ allowToggleHeadings: false }),
    image: imageBlock(),
    embed: embedBlock(),
  },
  styleSpecs: keptStyles,
})

export type DocEditor = typeof docSchema.BlockNoteEditor

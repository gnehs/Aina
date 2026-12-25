import { AinaIcon, Button } from '@aina/ui'
import {
  BlockNoteSchema,
  createHeadingBlockSpec,
  createImageBlockConfig,
  defaultBlockSpecs,
  defaultStyleSpecs,
  imageParse,
} from '@blocknote/core'
import { createReactBlockSpec } from '@blocknote/react'
import { useContext, useRef } from 'react'
import type { NodeId, ProjectId, RestorePointId, TreeNode } from '../../../domain'
import { navigate } from '../../../state/router'
import { nodeById, useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { copyText } from '../../clipboard'
import { NodeIcon } from '../../icons'
import { OnDemand } from '../../OnDemand'
import '../../../styles/import.css'
import { parseStoredImage } from './blocks'
import {
  databaseEmbed,
  type EmbedProps,
  type Embeds,
  EmbedsContext,
  rememberedHeight,
  useNear,
  usePastNode,
} from './embeds'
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

/** `failed`: whether it is there could not be read, and how to read that again. */
function EmbedCard({ kind, node, failed }: { kind: string; node: TreeNode | undefined; failed?: () => void }) {
  return (
    <div className="doc-embed" contentEditable={false} data-embed-kind={kind}>
      <NodeIcon kind={kind} icon={node?.icon ?? null} size={18} />
      <span className="doc-embed-text">
        <span className="doc-embed-title">{node?.title ?? text.doc.embed.untitled}</span>
        <span className="doc-embed-meta">
          {failed ? text.database.loadFailed : (text.doc.embed.kind[kind] ?? kind)}
          {node || failed ? null : ` · ${text.doc.embed.missing}`}
        </span>
      </span>
      {node ? (
        <Button
          small
          onClick={() => navigate({ name: 'node', projectId: node.projectId as ProjectId, nodeId: node.id as NodeId })}
        >
          {text.doc.embed.open}
        </Button>
      ) : failed ? (
        <Button small onClick={failed}>
          {text.database.retry}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * A database shows one of its views, where the page can keep what that takes. One that is not to be had is the
 * same card as any other embed: gone, or not for this reader, and nothing tells those apart.
 */
function DatabaseBlock({ blockId, target, view }: { blockId: string; target: string; view: string }) {
  const embeds = useContext(EmbedsContext)
  const node = useWorkspace(() => nodeById(target))
  // A restore point is one project's: another project's database has nothing in it to show.
  if (embeds?.at && (!node || node.projectId === embeds.projectId))
    return <PastDatabase key={target} {...{ embeds, blockId, target, view }} at={embeds.at} />
  if (!embeds || embeds.at || !node) return <EmbedCard kind="database" node={node} />
  return (
    <ShownDatabase
      key={target}
      {...{ blockId, node, view }}
      nodeId={target as NodeId}
      projectId={node.projectId as ProjectId}
    />
  )
}

function ShownDatabase(props: EmbedProps) {
  return (
    <FocusBox label={text.doc.embed.database.label(props.node.title)}>
      <OnDemand
        of={databaseEmbed}
        fallback={<div style={{ minBlockSize: rememberedHeight(props.nodeId, props.view) ?? 240 }} />}
        props={props}
      />
    </FocusBox>
  )
}

/**
 * As the restore point the doc is seen in has it, under the name it had. What is in the project now has no
 * part in it: the database may have been deleted since, or have been in the trash then.
 */
function PastDatabase({
  embeds,
  at,
  blockId,
  target,
  view,
}: {
  embeds: Embeds
  at: RestorePointId
  blockId: string
  target: string
  view: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const { read, again } = usePastNode(embeds, target, at, useNear(box))
  return (
    <div ref={box} className="doc-embed-past">
      {read?.status === 'ready' ? (
        <ShownDatabase {...{ blockId, view }} nodeId={target as NodeId} projectId={embeds.projectId} node={read.node} />
      ) : read ? (
        <EmbedCard kind="database" node={undefined} {...(read.status === 'failed' ? { failed: again } : {})} />
      ) : (
        <div style={{ minBlockSize: rememberedHeight(target, view) ?? 240 }} />
      )}
    </div>
  )
}

/**
 * Focus alone does not take the browser's selection out of the text, and keys go by that: Cmd+A would choose the
 * whole doc from here, and Safari would type into it. The editor puts its own back when it is focused again.
 */
function FocusBox({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of controls, not of form fields
    <div
      className="doc-embed-database"
      role="group"
      aria-label={label}
      contentEditable={false}
      tabIndex={-1}
      onFocus={(e) => {
        // What is drawn elsewhere from in here has a selection of its own.
        if (e.currentTarget.contains(e.target)) getSelection()?.removeAllRanges()
      }}
    >
      {children}
    </div>
  )
}

/**
 * A placeholder for a sheet, database, dashboard or app shown inside a doc. In Markdown it is an image
 * line with an `aina://` address (decision 15-1 section 3); here it is a card that opens the node. Its
 * title is the node's own, looked up when shown, never stored in the doc.
 */
const embedSpec = createReactBlockSpec(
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
    render: ({ block }) =>
      block.props.kind === 'database' ? (
        <DatabaseBlock blockId={block.id} target={block.props.target} view={block.props.view} />
      ) : (
        <EmbedCard kind={block.props.kind} node={nodeById(block.props.target)} />
      ),
    toExternalHTML: ({ block }) => <img src={embedUrl(block.props)} alt={nodeById(block.props.target)?.title ?? ''} />,
  },
)

/**
 * What is pressed and typed in an embedded database is its own: without this a press on a row selects the block,
 * and the next Backspace takes it out of the doc. The editor still hears what is dragged over it, so blocks can
 * be let go beside it. Reading only needs the second: selecting words in it is not selecting it.
 */
const embedBlock = (): ReturnType<typeof embedSpec> => {
  const spec = embedSpec()
  const draw = spec.implementation.render
  if (!draw) return spec
  return {
    ...spec,
    implementation: {
      ...spec.implementation,
      render(...args) {
        const view = draw.apply(this, args)
        if (args[0].props.kind !== 'database') return view
        // Set on it and not copied: what draws it is a class, and its methods are not its own.
        return Object.assign(view, {
          stopEvent: (e: Event) => !/^(drag|drop)/.test(e.type),
          ignoreMutation: () => true,
        })
      },
    },
  }
}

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
        <AinaIcon name="gallery" />
      </span>
      <span className="doc-embed-text">
        <span className="doc-embed-title">{name || t.external}</span>
        <span className="doc-embed-meta">
          {host} · {t.hint}
        </span>
      </span>
      <AinaIcon className="doc-image-open" name="square-top-down" />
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
      button.className = 'aina-button doc-code-copy'
      button.dataset.small = 'true'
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

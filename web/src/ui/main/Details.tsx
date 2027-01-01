import { AinaIcon, Button, IconButton } from '@aina/ui'
import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  can,
  canSeeHistory,
  isNodeKind,
  isReadOnly,
  nodeKey,
  type Project,
  type Tool,
  type TreeNode,
} from '../../domain'
import { text } from '../../text'
import { useIsWide, useMediaQuery } from '../hooks'
import { iconOfKind, NodeIcon } from '../icons'
import { ImportSource } from '../import/ImportSource'
import { kindDetails, ownDetails, toolDetails } from '../kinds/registry'
import { OnDemand } from '../OnDemand'
import {
  canExport,
  canLink,
  hasLeft,
  iconPicker,
  leaveDetails,
  openExport,
  openHistory,
  openLink,
  rowMenu,
  setPanel,
  setPinned,
  usePanel,
  usePinned,
} from '../overlays'
import { type DetailsPage, useDetailsPage, useMenuExtras } from './detailsSlot'

const ID = 'node-details'

/**
 * Everything about a node that is not its content: kind, icon, menu. With room it is
 * a column beside the content, and whether it is open is remembered; otherwise it is a drawer.
 */
export function useDetails() {
  const beside = useMediaQuery('(min-width: 1100px)')
  const pinned = usePinned()
  const drawer = usePanel('details')
  return beside
    ? { beside, open: pinned, setOpen: setPinned }
    : { beside, open: drawer, setOpen: (o: boolean) => setPanel('details', o) }
}

export function DetailsButton({ hint = text.details.hint }: { hint?: string }) {
  const { open, setOpen } = useDetails()
  return (
    <Tooltip>
      <TooltipTrigger
        className="aina-button titlebar-action"
        data-variant="ghost"
        aria-label={text.details.title}
        aria-expanded={open}
        aria-controls={open ? ID : undefined}
        data-open={open || undefined}
        data-details-button=""
        onClick={() => setOpen(!open)}
      >
        <AinaIcon name="panel-right" />
        <span className="label-wide">{text.details.title}</span>
      </TooltipTrigger>
      <TooltipContent className="tooltip" side="bottom">
        {hint}
      </TooltipContent>
    </Tooltip>
  )
}

/** The column stays until it has slid away. It slides when it is opened or closed, not when a page comes with it open. */
function useSlide(open: boolean) {
  const [was, setWas] = useState(open)
  const [slide, setSlide] = useState<'still' | 'in' | 'out' | null>(open ? 'still' : null)
  if (open !== was) {
    setWas(open)
    setSlide(open ? 'in' : 'out')
  }
  return { slide, settled: () => setSlide(open ? 'still' : null) }
}

/**
 * The way from a page back to the one above it. It takes the focus when its page comes, unless something on
 * the page has it already.
 */
function Back({ page }: { page: DetailsPage }) {
  const button = useRef<HTMLButtonElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is another page that counts
  useEffect(() => {
    const body = button.current?.closest(`#${ID}`)?.querySelector('.panel-body')
    if (!body?.contains(document.activeElement)) button.current?.focus()
  }, [page.id])
  return (
    <IconButton ref={button} className="panel-back" label={page.back} onClick={page.onBack}>
      <AinaIcon name="alt-arrow-left" />
    </IconButton>
  )
}

/**
 * The shell around details: a column or a drawer, with a title, what can be done, and a close button. A page
 * under the first one (detailsSlot.ts) has its own title and a way back, and none of the actions.
 */
export function DetailsPanel({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  const { beside, open, setOpen } = useDetails()
  const wide = useIsWide()
  const { slide, settled } = useSlide(beside && open)
  const page = useDetailsPage()

  useEffect(() => () => setPanel('details', false), [])

  const close = () => {
    // The column takes the focus with it when it goes. A drawer gives it back by itself.
    if (beside) document.querySelector<HTMLElement>(`[aria-controls="${ID}"]`)?.focus()
    setOpen(false)
  }
  const buttons = (
    <div className="panel-buttons">
      {page ? null : actions}
      <IconButton label={text.details.close} onClick={close}>
        <AinaIcon name="close" />
      </IconButton>
    </div>
  )
  if (beside) {
    return slide ? (
      <aside
        id={ID}
        className="details"
        data-slide={slide}
        inert={slide === 'out'}
        onAnimationEnd={(e) => e.target === e.currentTarget && settled()}
        aria-labelledby="details-title"
      >
        <div className="panel-head" data-page={page?.id}>
          {page ? <Back page={page} /> : null}
          <h2 id="details-title" className="panel-title">
            {page ? page.title : text.details.title}
          </h2>
          {buttons}
        </div>
        <div className="panel-body details-body">{children}</div>
      </aside>
    ) : null
  }
  const side = wide ? 'right' : 'bottom'
  return (
    <Drawer open={open} onOpenChange={setOpen} onOpenChangeComplete={(o) => !o && hasLeft('details')} side={side}>
      <DrawerBackdrop className="drawer-backdrop" />
      <DrawerContent id={ID} className="panel" data-side={side}>
        <div className="panel-head" data-page={page?.id}>
          {page ? <Back page={page} /> : null}
          <DrawerTitle className="panel-title">{page ? page.title : text.details.title}</DrawerTitle>
          {buttons}
        </div>
        <div className="panel-body details-body">{children}</div>
      </DrawerContent>
    </Drawer>
  )
}

export function Details({ node, project }: { node: TreeNode; project: Project }) {
  const more = isNodeKind(node.kind) ? kindDetails[node.kind] : undefined
  const own = ownDetails.has(node.kind)
  const extra = useMenuExtras()
  const icon = own && !isReadOnly(project)
  // A drawer opened for one page is not for the next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is the change of page that counts
  useEffect(() => () => setPanel('details', false), [node.id])
  return (
    <DetailsPanel
      actions={
        project.lifecycle !== 'retired' || canSeeHistory(project) || canExport(node.kind) || icon || extra.length ? (
          <MenuTrigger
            controller={rowMenu}
            payload={{ key: nodeKey(node.id), mode: 'page', icon, extra }}
            data-node-menu=""
            className="aina-icon-button"
            aria-label={text.nodeMenu.actions(node.title)}
          >
            <AinaIcon name="menu-dots" />
          </MenuTrigger>
        ) : null
      }
    >
      {own ? null : <DetailsBody node={node} project={project} />}
      {more ? <OnDemand of={more} fallback={null} quiet /> : null}
      {own ? null : <DetailsActions node={node} project={project} />}
    </DetailsPanel>
  )
}

/** The same for a project's terminal or browser, which is no node: all of it is its own. */
export function ToolDetails({ tool }: { tool: Tool }) {
  return (
    <DetailsPanel>
      <OnDemand of={toolDetails[tool]} fallback={null} quiet />
    </DetailsPanel>
  )
}

/** What people come here for, without looking through the menu: share, export, what changed. */
function DetailsActions({ node, project }: { node: TreeNode; project: Project }) {
  const { kind } = node
  const at = { projectId: project.id, nodeId: node.id }
  const link = canLink(kind) && !node.row && can(project, 'owner')
  const history = canSeeHistory(project)
  if (!link && !canExport(kind) && !history) return null
  return (
    <ul className="details-actions">
      {link ? (
        <DetailsAction
          icon={<AinaIcon name="link" />}
          label={text.links.menu}
          onPress={() => leaveDetails(() => openLink({ ...at, name: node.title }))}
        />
      ) : null}
      {canExport(kind) ? (
        <DetailsAction
          icon={<AinaIcon name="download-minimalistic" />}
          label={text.nodeMenu.export}
          onPress={() => leaveDetails(() => openExport({ ...at, kind, name: node.title }))}
        />
      ) : null}
      {history ? (
        <DetailsAction
          icon={<AinaIcon name="history" />}
          label={text.history.title}
          onPress={() => leaveDetails(() => openHistory(at))}
        />
      ) : null}
    </ul>
  )
}

/**
 * One line of a list in the details. `value` says how the thing stands, `warn` that it says what waits to be
 * done, and `more` that pressing leads somewhere. Without `onPress` it only says.
 */
export function DetailsAction({
  icon,
  label,
  value,
  warn = false,
  more = false,
  row,
  onPress,
}: {
  icon: ReactNode
  label: string
  value?: string
  warn?: boolean
  more?: boolean
  /** Names the row, so that the way back can find it. */
  row?: string
  onPress?: () => void
}) {
  const said = (
    <>
      {icon}
      <span className="details-action-label">{label}</span>{' '}
      {value ? (
        <span className="details-action-value" data-warn={warn || undefined} title={value}>
          {value}
        </span>
      ) : null}
      {more ? <AinaIcon name="alt-arrow-right" className="details-action-more" /> : null}
    </>
  )
  return (
    <li>
      {onPress ? (
        <button type="button" className="details-action" data-row={row} onClick={onPress}>
          {said}
        </button>
      ) : (
        <p className="details-action" data-row={row} data-still="">
          {said}
        </p>
      )}
    </li>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="details-field">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function DetailsBody({ node, project }: { node: TreeNode; project: Project }) {
  const KindIcon = iconOfKind(node.kind)
  return (
    <dl className="details-fields">
      <Field label={text.details.kind}>
        <span className="kind-chip">
          <KindIcon size={14} />
          {isNodeKind(node.kind) ? text.kindName[node.kind] : text.unknownKind}
        </span>
      </Field>
      <ImportSource key={node.id} node={node} project={project} />
      {isReadOnly(project) ? null : (
        <Field label={text.details.icon}>
          <Button
            variant="ghost"
            small
            disabled={node.pending}
            onClick={(e) =>
              void iconPicker.open({ payload: { key: nodeKey(node.id), icon: node.icon }, anchor: e.currentTarget })
            }
          >
            <NodeIcon kind={node.kind} icon={node.icon} size={16} />
            {text.nodeMenu.changeIcon}
          </Button>
        </Field>
      )}
    </dl>
  )
}

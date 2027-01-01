/** The pages the person pinned, each as a small picture of itself. Dragged, or moved from its menu. */
import '../reorder.css'
import { AinaIcon } from '@aina/ui'
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemIcon, MenuTrigger } from '@ui-sdk/react/menu'
import type { NodeId } from '../../domain'
import { type HomePage, movePin, unpinPage } from '../../state/home'
import { navigate } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { NodeIcon } from '../icons'
import Thumb from '../main/home/Thumb'
import { useReorder } from '../reorder'
import { HomeLink } from './HomeLink'

const t = text.home
const cardMenu = createMenuController<{ nodeId: NodeId }>()

/** The menu gives the focus back to the ⋯ it came from, which is drawn again where the card now is. */
const followCard = (nodeId: NodeId) =>
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-item="${CSS.escape(nodeId)}"] .start-pin-more`)?.focus(),
    ),
  )

export function Pins({ pins }: { pins: readonly HomePage[] }) {
  const projects = useWorkspace((s) => s.projects)
  const { ref } = useReorder({
    axis: 'grid',
    grip: '.thumb',
    holds: true,
    onMove: ({ item, before }) => movePin(item as NodeId, before as NodeId | null),
    // A finger that rested on a card and did not move it asked for its menu.
    onHold: (item) => {
      const anchor = document.querySelector<HTMLElement>(`[data-item="${CSS.escape(item)}"] .start-pin-more`)
      // The lift of the finger is not a press on the link it was over.
      const swallow = (e: Event) => {
        e.stopPropagation()
        e.preventDefault()
      }
      window.addEventListener('click', swallow, true)
      setTimeout(() => window.removeEventListener('click', swallow, true), 50)
      if (anchor) void cardMenu.open({ payload: { nodeId: item as NodeId }, anchor })
    },
  })

  const act = (value: string) => {
    const nodeId = cardMenu.getPayload()?.nodeId
    const at = pins.findIndex((p) => p.nodeId === nodeId)
    const page = pins[at]
    if (!page) return
    if (value === 'open') navigate({ name: 'node', projectId: page.projectId, nodeId: page.nodeId })
    else if (value === 'unpin') void unpinPage(page)
    else {
      movePin(page.nodeId, (value === 'forward' ? pins[at - 1] : pins[at + 2])?.nodeId ?? null)
      followCard(page.nodeId)
    }
  }

  return (
    <section className="start-part" aria-labelledby="start-pins">
      <h2 id="start-pins">{t.pins}</h2>
      {pins.length ? (
        <>
          <ul className="thumbs start-pins" ref={ref}>
            {pins.map((page) => (
              <li key={page.nodeId} data-item={page.nodeId} data-lane="pins">
                <Card page={page} stamp={String(page.basis)} />
                <span className="start-pin-of">{projects.find((p) => p.id === page.projectId)?.name}</span>
                <MenuTrigger
                  controller={cardMenu}
                  payload={{ nodeId: page.nodeId }}
                  className="aina-icon-button start-pin-more"
                  aria-label={text.nodeMenu.actions(page.title)}
                >
                  <AinaIcon name="menu-dots" />
                </MenuTrigger>
              </li>
            ))}
          </ul>
          <Menu controller={cardMenu} onAction={act}>
            <MenuContent<{ nodeId: NodeId }> className="aina-menu" align="end" sideOffset={4}>
              {(state) => {
                const at = pins.findIndex((p) => p.nodeId === state.payload?.nodeId)
                if (at < 0) return null
                const item = (value: string, icon: string, label: string) => (
                  <MenuItem value={value} className="aina-menu-item">
                    <MenuItemIcon className="aina-menu-icon">
                      <AinaIcon name={icon} />
                    </MenuItemIcon>
                    {label}
                  </MenuItem>
                )
                return (
                  <>
                    {item('open', 'square-arrow-right-up', text.nodeMenu.open)}
                    {at > 0 ? item('forward', 'alt-arrow-left', t.forward) : null}
                    {at < pins.length - 1 ? item('back', 'alt-arrow-right', t.back) : null}
                    {item('unpin', 'pin-off', t.unpin)}
                  </>
                )
              }}
            </MenuContent>
          </Menu>
        </>
      ) : (
        <p className="muted">{t.noPins}</p>
      )}
    </section>
  )
}

function Card({ page, stamp }: { page: HomePage; stamp: string }) {
  return (
    <HomeLink
      page={page}
      className="thumb"
      draggable={false}
      // A finger that rests is picking the card up, not asking what the browser can do with a link.
      onContextMenu={(e) => {
        if ((e.nativeEvent as PointerEvent).pointerType === 'touch') e.preventDefault()
      }}
    >
      <span className="thumb-frame" aria-hidden="true">
        <Thumb node={{ projectId: page.projectId, id: page.nodeId, kind: page.kind, icon: page.icon }} stamp={stamp} />
      </span>
      <NodeIcon kind={page.kind} icon={page.icon} size={18} />
      <span className="thumb-name">{page.title}</span>
    </HomeLink>
  )
}

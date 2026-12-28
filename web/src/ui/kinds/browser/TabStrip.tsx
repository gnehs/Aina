import { AinaIcon, IconButton } from '@aina/ui'
/**
 * The row of tabs, as in any browser: they share the room, and none moves away under the pointer unless
 * the person drags one.
 */
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { type MouseEvent, useCallback, useMemo, useState } from 'react'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import { AgentAvatar, agentFaceOf } from '../../parts'
import { type Move, useReorder } from '../../reorder'
import type { DeskAgent } from './Cards'
import { groupsOf, standingOf } from './group'
import { hostOf } from './shown-url'
import { type Tab, TabIcon } from './TabIcon'

const t = text.browser
export const titleOf = (x: Tab) => x.title || hostOf(x.url) || t.untitled

export type TabActions = {
  readonly pick: (id: string) => void
  readonly add: () => void
  readonly close: (ids: readonly string[]) => void
  readonly reload: (tab: Tab) => void
  readonly duplicate: (tab: Tab) => void
  readonly move: (tab: string, before: string | null) => void
}

const tabMenu = createMenuController<Tab>()
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })

export function TabStrip({
  projectId,
  row,
  agents,
  shown,
  canAdd,
  actions,
}: {
  projectId: ProjectId
  row: readonly Tab[]
  agents: readonly DeskAgent[]
  shown: string | null
  canAdd: boolean
  actions: TabActions
}) {
  const { groups, own } = useMemo(() => groupsOf(row, agents), [row, agents])
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
  /** While tabs are being closed one after another their width stays, so the next × comes under the pointer. */
  const [held, setHeld] = useState<number | null>(null)
  // React learns of a pointer that leaves from the element it was over. The tab just closed is no longer
  // there to say so, and the tabs would stay narrow.
  const strip = useCallback((nav: HTMLElement) => {
    const left = () => setHeld(null)
    nav.addEventListener('pointerleave', left)
    return () => nav.removeEventListener('pointerleave', left)
  }, [])
  const [inMenu, setInMenu] = useState(false)
  const [said, setSaid] = useState('')
  const move = ({ item, before, at, of }: Move) => {
    const x = row.find((y) => y.id === item)
    if (x) setSaid(t.moved(titleOf(x), at, of))
    actions.move(item, before)
  }
  const reorder = useReorder({
    axis: 'x',
    grip: '.browser-tab-pick',
    keys: '.browser-tab-pick',
    holds: true,
    onMove: move,
    // As a long press does on a tab anywhere: its menu.
    onHold: (id, anchor) => {
      const x = row.find((y) => y.id === id)
      if (x) void tabMenu.open({ payload: x, anchor })
    },
  })

  const closing = (e: MouseEvent<HTMLElement>, x: Tab) => {
    const width = e.currentTarget.closest('.browser-tab')?.getBoundingClientRect().width
    // With nothing to its right to move under the pointer, the others may take the room at once.
    const last = row.findLast((y) => !folded.has(y.lane ?? ''))?.id === x.id
    setHeld(e.detail > 0 && width && !last ? width : null)
    actions.close([x.id])
  }
  const fold = (id: string) => {
    const next = new Set(folded)
    if (!next.delete(id)) next.add(id)
    setFolded(next)
  }

  const tabOf = (x: Tab, agent: DeskAgent | null) => {
    const title = titleOf(x)
    return (
      <li
        key={x.id}
        ref={x.id === shown ? reveal : undefined}
        className="browser-tab"
        data-item={x.id}
        data-lane={x.lane ?? ''}
        data-shown={x.id === shown || undefined}
        data-group={agent ? '' : undefined}
        onContextMenu={(e) => {
          e.preventDefault()
          if (reorder.busy.current) return
          void tabMenu.open({ payload: x, anchor: { x: e.clientX, y: e.clientY } })
        }}
        onMouseDown={(e) => {
          // The middle button would start scrolling the row.
          if (e.button === 1) e.preventDefault()
        }}
        onAuxClick={(e) => {
          if (e.button === 1) closing(e, x)
        }}
      >
        <Tooltip disabled={inMenu}>
          <TooltipTrigger
            className="browser-tab-pick"
            aria-current={x.id === shown ? 'true' : undefined}
            aria-describedby="browser-tabs-hint"
            onClick={() => actions.pick(x.id)}
          >
            <TabIcon tab={x} projectId={projectId} />
            <span className="browser-tab-title">{title}</span>
            {agent ? <span className="visually-hidden">{agent.name}</span> : null}
          </TooltipTrigger>
          {inMenu ? null : (
            <TooltipContent className="browser-tab-card" side="bottom" align="start" sideOffset={6}>
              <strong>{title}</strong>
              {hostOf(x.url) ? <span>{hostOf(x.url)}</span> : null}
            </TooltipContent>
          )}
        </Tooltip>
        <button
          type="button"
          className="browser-tab-close"
          aria-label={t.closeTab(title)}
          onClick={(e) => closing(e, x)}
        >
          <AinaIcon name="close" width={14} height={14} />
        </button>
      </li>
    )
  }

  return (
    <nav
      className="browser-tabs"
      aria-label={t.tabs}
      data-held={held !== null || undefined}
      style={held === null ? undefined : ({ '--tab-w': `${held}px` } as React.CSSProperties)}
      ref={strip}
    >
      <p id="browser-tabs-hint" hidden>
        {t.moveHint}
      </p>
      <p className="visually-hidden" role="status">
        {said}
      </p>
      <ul ref={reorder.ref} data-scrolls="">
        {groups.flatMap(({ agent, tabs }) => {
          const standing = standingOf(agent)
          const open = !folded.has(agent.agentId)
          return [
            <li key={agent.agentId} className="browser-group" data-standing={standing}>
              <button
                type="button"
                aria-expanded={open}
                aria-label={t.groupLabel(agent.name, t.group[standing], tabs.length)}
                title={agent.name}
                onClick={() => fold(agent.agentId)}
              >
                <AgentAvatar agent={agentFaceOf(agent)} size={20} beside />
                <span className="browser-group-name">{agent.name}</span>
                {standing === 'idle' ? null : <span className="browser-group-standing">{t.group[standing]}</span>}
              </button>
            </li>,
            // The one in front stays: a page with no tab would belong to nobody.
            ...tabs.filter((x) => open || x.id === shown).map((x) => tabOf(x, agent)),
          ]
        })}
        {groups.length && own.length ? <li className="browser-groups-end" aria-hidden="true" /> : null}
        {own.map((x) => tabOf(x, null))}
        {row.length === 0 ? (
          <li className="browser-tab" data-shown="">
            <span className="browser-tab-pick">
              <span className="browser-tab-title">{t.untitled}</span>
            </span>
          </li>
        ) : null}
      </ul>
      {canAdd ? (
        <IconButton className="browser-add" label={t.newTab} title={t.newTab} onClick={actions.add}>
          <AinaIcon name="add" />
        </IconButton>
      ) : null}
      <TabMenu groups={groups} own={own} canAdd={canAdd} actions={actions} onMove={move} onOpen={setInMenu} />
    </nav>
  )
}

/** An agent's tab can only be closed from here. "Others" and "to the right" never reach into its group. */
function TabMenu({
  groups,
  own,
  canAdd,
  actions,
  onMove,
  onOpen,
}: {
  groups: readonly { readonly tabs: readonly Tab[] }[]
  own: readonly Tab[]
  canAdd: boolean
  actions: TabActions
  onMove: (move: Move) => void
  onOpen: (open: boolean) => void
}) {
  const m = t.tabMenu
  const itemsOf = (x: Tab) => {
    const at = own.findIndex((y) => y.id === x.id)
    const others = own.filter((y) => y.id !== x.id)
    const right = at < 0 ? [] : own.slice(at + 1)
    const ids = (some: readonly Tab[]) => () => actions.close(some.map((y) => y.id))
    // Dragging is not for everybody: the same moves, one step at a time.
    const lane = x.lane === null ? own : (groups.find((g) => g.tabs.some((y) => y.id === x.id))?.tabs ?? [])
    const here = lane.findIndex((y) => y.id === x.id)
    const rest = lane.filter((y) => y.id !== x.id)
    const step = (value: string, way: -1 | 1, label: string) => ({
      value,
      icon: <AinaIcon name={way < 0 ? 'arrow-left' : 'arrow-right'} />,
      label,
      off: !lane[here + way],
      run: () => onMove({ item: x.id, before: rest[here + way]?.id ?? null, at: here + way + 1, of: lane.length }),
    })
    return {
      move: [step('move-left', -1, m.moveLeft), step('move-right', 1, m.moveRight)],
      page:
        at < 0
          ? []
          : [
              {
                value: 'reload',
                icon: <AinaIcon name="restart" />,
                label: m.reload,
                off: !x.url,
                run: () => actions.reload(x),
              },
              {
                value: 'duplicate',
                icon: <AinaIcon name="copy" />,
                label: m.duplicate,
                off: !canAdd,
                run: () => actions.duplicate(x),
              },
            ],
      close: [
        { value: 'close', icon: <AinaIcon name="close" />, label: m.close, off: false, run: ids([x]) },
        ...(at < 0
          ? []
          : [
              { value: 'others', icon: null, label: m.closeOthers, off: !others.length, run: ids(others) },
              { value: 'right', icon: null, label: m.closeRight, off: !right.length, run: ids(right) },
            ]),
      ],
    }
  }
  return (
    <Menu
      controller={tabMenu}
      onOpenChange={onOpen}
      onAction={(value) => {
        const x = tabMenu.getPayload()
        if (!x) return
        const { page, move, close } = itemsOf(x)
        for (const item of [...page, ...move, ...close]) if (item.value === value) item.run()
      }}
    >
      <MenuContent<Tab> className="aina-menu" align="start" sideOffset={2} aria-label={m.label}>
        {({ payload }) => {
          if (!payload) return null
          const { page, move, close } = itemsOf(payload)
          return [page, move, close]
            .filter((part) => part.length)
            .flatMap((part, i) => [
              i ? <MenuSeparator key={`line-${part[0]?.value}`} className="aina-menu-separator" /> : null,
              ...part.map((item) => (
                <MenuItem key={item.value} value={item.value} className="aina-menu-item" disabled={item.off}>
                  <MenuItemIcon className="aina-menu-icon">
                    {item.icon ?? <span className="browser-no-icon" />}
                  </MenuItemIcon>
                  {item.label}
                </MenuItem>
              )),
            ])
        }}
      </MenuContent>
    </Menu>
  )
}

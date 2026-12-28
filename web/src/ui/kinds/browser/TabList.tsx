import { AinaIcon, IconButton } from '@aina/ui'
import { SheetContent, SheetDialog } from '@aina/ui/sheet'
/** All tabs on a phone, where a row of them has no room. */
import { DialogBackdrop, DialogClose, DialogTitle, DialogTrigger } from '@ui-sdk/react/dialog'
import { useState } from 'react'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import { AgentAvatar, agentFaceOf } from '../../parts'
import { type Move, useReorder } from '../../reorder'
import type { DeskAgent } from './Cards'
import { groupsOf, standingOf } from './group'
import { hostOf } from './shown-url'
import { type Tab, TabIcon } from './TabIcon'
import { type TabActions, titleOf } from './TabStrip'

const t = text.browser

export function TabList({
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
  const [open, setOpen] = useState(false)
  const { groups, own } = groupsOf(row, agents)
  const [said, setSaid] = useState('')
  // Only its grip drags, so that the rest of the list scrolls under a finger.
  const reorder = useReorder({
    axis: 'y',
    grip: '.browser-list-grip',
    keys: '.browser-list-grip',
    holds: false,
    onMove: ({ item, before, at, of }: Move) => {
      const x = row.find((y) => y.id === item)
      if (x) setSaid(t.moved(titleOf(x), at, of))
      actions.move(item, before)
    },
  })
  const done = (act: () => void) => () => {
    act()
    setOpen(false)
  }
  const list = (tabs: readonly Tab[], agent: DeskAgent | null) => (
    <ul>
      {tabs.map((x) => (
        <li
          key={x.id}
          data-item={x.id}
          data-lane={x.lane ?? ''}
          data-shown={x.id === shown || undefined}
          data-group={agent ? '' : undefined}
        >
          <button type="button" className="browser-list-grip" aria-label={t.moveOf(titleOf(x))}>
            <AinaIcon name="hamburger-menu" width={18} height={18} />
          </button>
          <button
            type="button"
            className="browser-list-pick"
            aria-current={x.id === shown ? 'true' : undefined}
            onClick={done(() => actions.pick(x.id))}
          >
            <TabIcon tab={x} projectId={projectId} />
            <span>
              <strong>{titleOf(x)}</strong>
              {hostOf(x.url) ? <small>{hostOf(x.url)}</small> : null}
            </span>
          </button>
          <IconButton label={t.closeTab(titleOf(x))} onClick={() => actions.close([x.id])}>
            <AinaIcon name="close" />
          </IconButton>
        </li>
      ))}
    </ul>
  )
  return (
    <SheetDialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="aina-icon-button browser-count" aria-label={t.tabCount(row.length)}>
        <span aria-hidden="true">{row.length}</span>
      </DialogTrigger>
      <DialogBackdrop className="aina-backdrop" />
      <SheetContent className="browser-list">
        <header>
          <DialogTitle className="browser-list-title">{t.tabCount(row.length)}</DialogTitle>
          {canAdd ? (
            <IconButton label={t.newTab} onClick={done(actions.add)}>
              <AinaIcon name="add" />
            </IconButton>
          ) : null}
          <DialogClose className="aina-icon-button" aria-label={t.closeList}>
            <AinaIcon name="close" />
          </DialogClose>
        </header>
        <p className="visually-hidden" role="status">
          {said}
        </p>
        <div ref={reorder.ref} className="browser-list-body" data-scrolls="">
          {groups.map(({ agent, tabs }) => {
            const standing = standingOf(agent)
            return (
              <section key={agent.agentId}>
                <h3>
                  <AgentAvatar agent={agentFaceOf(agent)} size={24} beside />
                  {agent.name}
                  <span className="muted">{t.group[standing]}</span>
                </h3>
                {list(tabs, agent)}
              </section>
            )
          })}
          {own.length ? list(own, null) : null}
        </div>
      </SheetContent>
    </SheetDialog>
  )
}

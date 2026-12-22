/** All tabs on a phone, where a row of them has no room. */
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@ui-sdk/react/dialog'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import type { DeskAgent } from './Cards'
import { groupsOf, standingIcon, standingOf } from './group'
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
  const done = (act: () => void) => () => {
    act()
    setOpen(false)
  }
  const list = (tabs: readonly Tab[], hue?: number) => (
    <ul>
      {tabs.map((x) => (
        <li key={x.id} data-shown={x.id === shown || undefined} data-group={hue}>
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
          <button
            type="button"
            className="icon-button"
            aria-label={t.closeTab(titleOf(x))}
            onClick={() => actions.close([x.id])}
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="icon-button browser-count" aria-label={t.tabCount(row.length)}>
        <span aria-hidden="true">{row.length}</span>
      </DialogTrigger>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="browser-list">
        <header>
          <DialogTitle className="browser-list-title">{t.tabCount(row.length)}</DialogTitle>
          {canAdd ? (
            <button type="button" className="icon-button" aria-label={t.newTab} onClick={done(actions.add)}>
              <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
          <DialogClose className="icon-button" aria-label={t.closeList}>
            <X size={20} strokeWidth={1.75} aria-hidden="true" />
          </DialogClose>
        </header>
        <div className="browser-list-body">
          {groups.map(({ agent, hue, tabs }) => {
            const standing = standingOf(agent)
            const Icon = standingIcon[standing]
            return (
              <section key={agent.agentId} data-group={hue}>
                <h3>
                  <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                  {agent.name}
                  <span className="muted">{t.group[standing]}</span>
                </h3>
                {list(tabs, hue)}
              </section>
            )
          })}
          {own.length ? list(own) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

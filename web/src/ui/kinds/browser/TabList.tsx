import { AinaIcon, IconButton } from '@aina/ui'
/** All tabs on a phone, where a row of them has no room. */
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@ui-sdk/react/dialog'
import { useState } from 'react'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import { AgentAvatar, agentFaceOf } from '../../parts'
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
  const done = (act: () => void) => () => {
    act()
    setOpen(false)
  }
  const list = (tabs: readonly Tab[], agent: DeskAgent | null) => (
    <ul>
      {tabs.map((x) => (
        <li key={x.id} data-shown={x.id === shown || undefined} data-group={agent ? '' : undefined}>
          <button
            type="button"
            className="browser-list-pick"
            aria-current={x.id === shown ? 'true' : undefined}
            onClick={done(() => actions.pick(x.id))}
          >
            <TabIcon tab={x} projectId={projectId} agent={agent} />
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
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="aina-icon-button browser-count" aria-label={t.tabCount(row.length)}>
        <span aria-hidden="true">{row.length}</span>
      </DialogTrigger>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent className="browser-list">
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
        <div className="browser-list-body">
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
      </DialogContent>
    </Dialog>
  )
}

import { AinaIcon, Badge, ConfirmDialog, Dialog, MenuItem } from '@aina/ui'
import { type ReactNode, useCallback, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { type AgentAccess, listedCeiling, type Project, underCeiling } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { navigate } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { AgentAvatar, faceOf, PersonAvatar, SwitchRow } from '../parts'
import { MoreMenu, Reading, useReading } from '../settings/parts'
import { AddMember } from './AddMember'
import { AgentAccessChoice } from './AgentAccessChoice'
import { AgentAccessSelect } from './AgentAccessSelect'
import { ProjectLinks } from './links'
import { type GrantRole, RoleSelect } from './parts'

type Listing = Output<'members.list'>
type Member = Listing['members'][number]
type Person = Listing['owner']
type Agent = Person['agents'][number]
type Pending = { kind: 'transfer'; member: Member } | { kind: 'leave' }

const t = text.share
const said = (role: GrantRole) => ({ name: text.roles[role] ?? role, hint: text.roleHints[role] ?? '' })

/**
 * Who works in one project, each person with the agents they bring (spec §11 分享). The owner adds and
 * removes people, changes roles and hands the project over; everyone sees who is in and says what their
 * own agents may do.
 */
export default function ShareDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Project
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [listing, setListing] = useState<Listing | null>(null)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [asking, setAsking] = useState(false)
  const owner = project.role === 'owner'

  // What the owner lets agents do shows on everyone's, so the list is read again when it changes. So is
  // the reader's own role, which holds their agents too.
  const access = `${project.agentAccess?.mine} ${project.agentAccess?.owner} ${project.role}`
  const read = useCallback(async () => {
    if (access) setListing(await api.call('members.list', { projectId: project.id }))
  }, [access, project.id])
  const reading = useReading(open ? read : null)
  const reload = reading.again

  const run = async (work: () => Promise<string>) => {
    setBusy(true)
    try {
      notify(await work(), { type: 'success' })
      await reload()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  /** The role shows as picked while the server is asked, and falls back to the one it has if it refuses. */
  const [asked, setAsked] = useState<{ userId: string; role: GrantRole } | null>(null)
  const setRole = async (m: Member, role: GrantRole) => {
    setAsked({ userId: m.userId, role })
    await run(async () => {
      await api.call('members.set_role', { projectId: project.id, userId: m.userId, role })
      return t.roleChanged(m.displayName, said(role).name, said(role).hint)
    })
    setAsked(null)
  }
  const [askedAccess, setAskedAccess] = useState<{ agentId: string; access: AgentAccess } | null>(null)
  const setAgent = async (a: Agent, access: AgentAccess) => {
    setAskedAccess({ agentId: a.id, access })
    await run(async () => {
      await api.call('agents.set_project_access', { agentId: a.id, projectId: project.id, access })
      return text.agentReach.saved(a.name, project.name)
    })
    setAskedAccess(null)
  }
  const remove = (m: Member) =>
    run(async () => {
      await api.call('members.remove', { projectId: project.id, userId: m.userId })
      return t.removed(m.displayName)
    })
  const setMemberAgents = (allowed: boolean) =>
    run(async () => {
      await api.call('members.set_member_agents', { projectId: project.id, allowed })
      return allowed ? t.memberAgentsOn : t.memberAgentsOff
    })
  const setAutoPublish = (on: boolean) =>
    run(async () => {
      await api.call('apps.set_auto_publish', { projectId: project.id, on })
      return on ? t.autoPublishOn : t.autoPublishOff
    })
  const ask = (what: Pending) => {
    setPending(what)
    setAsking(true)
  }
  const confirmed = async (p: Pending) => {
    if (p.kind === 'transfer') {
      return run(async () => {
        await api.call('members.transfer', { projectId: project.id, userId: p.member.userId })
        await workspace.refreshProjects()
        return t.transferred(p.member.displayName)
      })
    }
    setBusy(true)
    try {
      await api.call('members.leave', { projectId: project.id })
      onOpenChange(false)
      notify(t.left(project.name), { type: 'success' })
      await workspace.refreshProjects()
      navigate({ name: 'home' }, { replace: true })
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const you = listing?.you.userId
  /** What stands under the person reading this: their agents and the one setting for all of them. */
  const mine = !listing ? null : owner || listing.memberAgents ? (
    <AgentAccessChoice project={project} />
  ) : (
    <p className="share-note">{t.memberAgentsClosed(listing.owner.displayName)}</p>
  )

  /** The control of one of the reader's own agents. `holds` is what all of theirs get at most, from the server. */
  const choose = (a: Agent, holds: AgentAccess | null) => {
    const ceiling = listedCeiling(project, holds, listing?.you.role ?? project.role)
    return (
      <AgentAccessSelect
        agent={a.name}
        project={project.name}
        value={underCeiling(askedAccess?.agentId === a.id ? askedAccess.access : (a.access ?? 'private'), ceiling)}
        ceiling={ceiling}
        disabled={busy}
        onChange={(access) => void setAgent(a, access)}
      />
    )
  }

  return (
    <Dialog title={t.open} open={open} onOpenChange={onOpenChange}>
      <div className="share">
        {owner ? (
          <AddMember
            projectId={project.id}
            members={new Set(listing ? [listing.owner.userId, ...listing.members.map((m) => m.userId)] : [])}
            disabled={busy}
            onAdded={reload}
          />
        ) : null}

        {listing === null ? (
          <Reading of={reading} />
        ) : (
          <ul className="share-people" aria-label={t.membersTitle}>
            <PersonGroup person={listing.owner} self={listing.owner.userId === you} mine={mine} choose={choose}>
              <span className="share-role">{t.owner}</span>
            </PersonGroup>
            {listing.members.map((m) => {
              const self = m.userId === you
              return (
                <PersonGroup key={m.userId} person={m} self={self} off={m.disabled} mine={mine} choose={choose}>
                  {owner ? (
                    <RoleSelect
                      value={asked?.userId === m.userId ? asked.role : m.role}
                      label={t.roleOf(m.displayName)}
                      disabled={busy}
                      onChange={(role) => void setRole(m, role)}
                    />
                  ) : (
                    <span className="share-role">{text.roles[m.role]}</span>
                  )}
                  {owner ? (
                    <MoreMenu label={text.settings.more(m.displayName)}>
                      {m.disabled ? null : (
                        <MenuItem disabled={busy} onSelect={() => ask({ kind: 'transfer', member: m })}>
                          <AinaIcon name="crown-minimalistic" />
                          {t.transfer}
                        </MenuItem>
                      )}
                      <MenuItem danger disabled={busy} onSelect={() => void remove(m)}>
                        <AinaIcon name="user-minus" />
                        {t.remove}
                      </MenuItem>
                    </MoreMenu>
                  ) : self ? (
                    <MoreMenu label={text.settings.more(m.displayName)}>
                      <MenuItem danger disabled={busy} onSelect={() => ask({ kind: 'leave' })}>
                        <AinaIcon name="logout-2" />
                        {t.leave}
                      </MenuItem>
                    </MoreMenu>
                  ) : null}
                </PersonGroup>
              )
            })}
          </ul>
        )}

        {owner && listing ? (
          <div>
            <SwitchRow
              title={t.memberAgentsLabel}
              hint={t.memberAgentsHint}
              checked={listing.memberAgents}
              disabled={busy}
              onChange={setMemberAgents}
            />
            <SwitchRow
              title={t.autoPublishLabel}
              hint={t.autoPublishHint}
              checked={listing.appsAutoPublish}
              disabled={busy}
              onChange={setAutoPublish}
            />
          </div>
        ) : null}
        {owner ? (
          <>
            <ProjectLinks project={project} open={open} />
            <p className="share-foot">{t.takesEffect}</p>
          </>
        ) : null}
      </div>

      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={pending?.kind === 'transfer' ? t.transferTitle(pending.member.displayName) : t.leaveTitle}
        description={pending?.kind === 'transfer' ? t.transferBody : t.leaveBody}
        confirm={pending?.kind === 'transfer' ? t.transferConfirm : t.leave}
        danger={pending?.kind === 'leave'}
        onConfirm={() => (pending ? void confirmed(pending) : undefined)}
      />
    </Dialog>
  )
}

/** A person, and under them the agents of theirs that work here. */
function PersonGroup({
  person,
  self,
  off = false,
  mine,
  choose,
  children,
}: {
  person: Person
  self: boolean
  /** The account is turned off: still a member, and unable to come in. */
  off?: boolean
  /** Shown under the one person who is reading. */
  mine: ReactNode
  choose: (agent: Agent, holds: AgentAccess | null) => ReactNode
  children: ReactNode
}) {
  const face = faceOf(person)
  const { agents, agentAccess } = person
  return (
    <li className="share-person">
      <div className="share-row">
        <PersonAvatar person={face} size={36} beside />
        <span className="share-words">
          <span className="share-name">
            {person.displayName} {off ? <Badge tone="danger">{text.admin.disabled}</Badge> : null}
          </span>
          <span className="share-about">
            {person.username}
            {self ? ` · ${t.you}` : null}
          </span>
        </span>
        <span className="share-actions">{children}</span>
      </div>
      {agents.length ? (
        <ul className="share-agents" aria-label={t.agentsOf(person.displayName)}>
          {agents.map((a) => (
            <li key={a.id} className="share-row">
              <AgentAvatar agent={{ ...a, owner: face }} size={32} beside />
              <span className="share-words">
                <span className="share-name">{a.name}</span>
                {a.system ? <span className="share-about">{a.system}</span> : null}
              </span>
              {self ? (
                <span className="share-actions">{choose(a, agentAccess)}</span>
              ) : a.access ? (
                <span className="share-actions">
                  <span className="share-role">{text.agentAccess[a.access]}</span>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {self ? <div className="share-mine">{mine}</div> : null}
    </li>
  )
}

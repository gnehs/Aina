import { AinaIcon, Badge, Button, ConfirmDialog, Dialog, Form, Input, MenuItem, Popover } from '@aina/ui'
import { isComposing } from '@ui-sdk/core'
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { Project } from '../../domain'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { navigate } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { IconPickerBody } from '../IconPicker'
import { ProjectIcon } from '../icons'
import { AgentAvatar, faceOf, PersonAvatar, SettingRow, SwitchRow } from '../parts'
import { MoreMenu, Reading, useReading } from '../settings/parts'
import { AgentAccessChoice } from './AgentAccessChoice'
import { DeleteProject } from './DeleteProject'
import { ProjectLinks } from './links'
import { type GrantRole, RoleSelect, usernamePattern } from './parts'

type Listing = Output<'members.list'>
type Member = Listing['members'][number]
type Person = Listing['owner']
type Pending = { kind: 'transfer'; member: Member } | { kind: 'leave' }

const t = text.share
const said = (role: GrantRole) => ({ name: text.roles[role] ?? role, hint: text.roleHints[role] ?? '' })

/**
 * Who works in one project, each person with the agents they bring (spec §11 分享). The owner adds and
 * removes people, changes roles and hands the project over; everyone sees who is in and says what their
 * own agents may do. Also the project's name and icon.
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

  // What the owner lets agents do shows on everyone's, so the list is read again when it changes.
  const access = `${project.agentAccess?.mine} ${project.agentAccess?.owner}`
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

  return (
    <Dialog title={t.open} open={open} onOpenChange={onOpenChange}>
      <div className="share">
        {owner ? <AddMember projectId={project.id} disabled={busy} onAdded={reload} /> : null}

        {listing === null ? (
          <Reading of={reading} />
        ) : (
          <ul className="share-people" aria-label={t.membersTitle}>
            <PersonGroup person={listing.owner} self={listing.owner.userId === you} mine={mine}>
              <span className="share-role">{t.owner}</span>
            </PersonGroup>
            {listing.members.map((m) => {
              const self = m.userId === you
              return (
                <PersonGroup key={m.userId} person={m} self={self} off={m.disabled} mine={mine}>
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
          <SwitchRow
            title={t.memberAgentsLabel}
            hint={t.memberAgentsHint}
            checked={listing.memberAgents}
            disabled={busy}
            onChange={setMemberAgents}
          />
        ) : null}
        {owner ? (
          <>
            <ProjectLinks project={project} open={open} />
            <ProjectName key={`${project.name}\n${project.icon}`} project={project} />
            <DeleteProject project={project} onDeleted={() => onOpenChange(false)} />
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
  children,
}: {
  person: Person
  self: boolean
  /** The account is turned off: still a member, and unable to come in. */
  off?: boolean
  /** Shown under the one person who is reading. */
  mine: ReactNode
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
              {/* One's own are under the setting that covers them all: only one that gets less says so. */}
              {(self ? a.access === agentAccess : a.access === null) ? null : (
                <span className="share-actions">
                  <span className="share-role">{a.access ? text.agentAccess[a.access] : t.agentShut}</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {self ? <div className="share-mine">{mine}</div> : null}
    </li>
  )
}

function AddMember({
  projectId,
  disabled,
  onAdded,
}: {
  projectId: Project['id']
  disabled: boolean
  onAdded: () => Promise<void>
}) {
  const id = useId()
  const [people, setPeople] = useState<Output<'members.candidates'>['people']>([])
  const [role, setRole] = useState<GrantRole>('view')
  const [refused, setRefused] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.call('members.candidates', {}).then(
      (r) => setPeople(r.people),
      () => setPeople([]),
    )
  }, [])

  const submit = async (form: FormData, formEl: HTMLFormElement) => {
    const username = String(form.get('username') ?? '').trim()
    if (!username) return
    const again = (why: string) => {
      setRefused(why)
      formEl.querySelector<HTMLInputElement>('[name=username]')?.focus()
    }
    // Most often the name they go by, which no account has: there is nothing to look up.
    if (!new RegExp(`^${usernamePattern}$`).test(username)) return again(t.usernameWrong(username))
    setBusy(true)
    setRefused(null)
    try {
      const r = await api.call('members.add', { projectId, username, role })
      const added = r.members.find((m) => m.username === username.toLowerCase())
      notify(t.added(added?.displayName ?? username, said(role).name), { type: 'success' })
      formEl.reset()
      await workspace.refreshProjects()
      await onAdded()
    } catch (error) {
      const failure = failureOf(error)
      if (failure.code === 'not_allowed') again(failure.message)
      else reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Form className="share-add" aria-label={t.addTitle} onSubmit={submit}>
      <div className="share-add-row">
        <div className="share-add-box" data-wrong={refused !== null || undefined}>
          <input
            name="username"
            aria-label={t.username}
            aria-describedby={`${id}-about`}
            aria-invalid={refused !== null || undefined}
            aria-errormessage={refused ? `${id}-refused` : undefined}
            placeholder={t.username}
            list={`${id}-people`}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            onChange={() => setRefused(null)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
            }}
          />
          <datalist id={`${id}-people`}>
            {people.map((p) =>
              p.username ? (
                <option key={p.userId} value={p.username}>
                  {p.displayName}
                </option>
              ) : null,
            )}
          </datalist>
          <RoleSelect value={role} label={t.role} onChange={setRole} />
        </div>
        <Button type="submit" variant="primary" disabled={busy || disabled}>
          {t.add}
        </Button>
      </div>
      <p className="aina-error" id={`${id}-refused`} role="alert">
        {refused}
      </p>
      {refused ? null : (
        <p className="aina-hint" id={`${id}-about`}>
          {t.addLead(said(role).name, said(role).hint)}
        </p>
      )}
    </Form>
  )
}

/** The project's icon counts once it is picked; its name once it is saved. */
function ProjectName({ project }: { project: Project }) {
  const [name, setName] = useState(project.name)
  const [picking, setPicking] = useState(false)
  const changed = name.trim() !== project.name
  const keep = async (work: Promise<unknown>) => {
    try {
      await work
      await workspace.refreshProjects()
      notify(t.saved, { type: 'success' })
    } catch (error) {
      reportFailure(error)
    }
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) await keep(api.call('projects.rename', { projectId: project.id, name: name.trim() }))
  }
  return (
    <SettingRow title={t.name}>
      {(tied) => (
        <form className="share-project" onSubmit={(e) => void submit(e)}>
          <Popover
            open={picking}
            onOpenChange={setPicking}
            trigger={
              <Button aria-label={t.changeIcon}>
                <ProjectIcon project={project} size={18} />
              </Button>
            }
          >
            <IconPickerBody
              chosen={project.icon}
              onPick={(icon) => {
                setPicking(false)
                void keep(api.call('projects.set_icon', { projectId: project.id, icon }))
              }}
            />
          </Popover>
          <Input
            {...tied}
            name="name"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            required
            maxLength={200}
            autoComplete="off"
          />
          {changed ? <Button type="submit">{t.save}</Button> : null}
        </form>
      )}
    </SettingRow>
  )
}

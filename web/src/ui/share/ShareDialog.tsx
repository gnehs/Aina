import { isComposing } from '@ui-sdk/core'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { createPopoverController, Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover'
import { X } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { type AgentAccess, agentAccesses, type Project } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { navigate } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { IconPickerBody } from '../IconPicker'
import { ProjectIcon } from '../icons'
import { DeleteProject } from './DeleteProject'
import { ProjectLinks } from './links'
import { Confirm, type GrantRole, RoleSelect } from './parts'

type Listing = Output<'members.list'>
type Member = Listing['members'][number]
type Pending = { kind: 'transfer'; member: Member } | { kind: 'leave' } | null

/**
 * Who works in one project (spec §11 分享): the owner adds and removes people, changes roles and hands the
 * project over; everyone sees who is in, and sets what their own agents may do. Also the project's name
 * and icon.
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
  const [pending, setPending] = useState<Pending>(null)
  const owner = project.role === 'owner'

  const reload = useCallback(async () => {
    try {
      setListing(await api.call('members.list', { projectId: project.id }))
    } catch (error) {
      reportFailure(error)
    }
  }, [project.id])

  useEffect(() => {
    if (open) void reload()
  }, [open, reload])

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true)
    try {
      const done = await work()
      if (done) notify(done, { type: 'success' })
      await reload()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const setRole = (m: Member, role: GrantRole) =>
    run(async () => {
      await api.call('members.set_role', { projectId: project.id, userId: m.userId, role })
      return text.share.roleChanged(m.displayName, text.roles[role] ?? role)
    })
  const remove = (m: Member) =>
    run(async () => {
      await api.call('members.remove', { projectId: project.id, userId: m.userId })
      return text.share.removed(m.displayName)
    })
  const setMemberAgents = (allowed: boolean) =>
    run(async () => {
      await api.call('members.set_member_agents', { projectId: project.id, allowed })
      return allowed ? text.share.memberAgentsOn : text.share.memberAgentsOff
    })

  const confirmPending = async () => {
    const p = pending
    setPending(null)
    if (p?.kind === 'transfer') {
      await run(async () => {
        await api.call('members.transfer', { projectId: project.id, userId: p.member.userId })
        await workspace.refreshProjects()
        return text.share.transferred(p.member.displayName)
      })
    } else if (p?.kind === 'leave') {
      setBusy(true)
      try {
        await api.call('members.leave', { projectId: project.id })
        onOpenChange(false)
        notify(text.share.left(project.name), { type: 'success' })
        await workspace.refreshProjects()
        navigate({ name: 'home' }, { replace: true })
      } catch (error) {
        reportFailure(error)
      } finally {
        setBusy(false)
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog share-dialog">
        <div className="share-head">
          <DialogTitle className="dialog-title">{text.share.title(project.name)}</DialogTitle>
          <DialogClose className="icon-button" aria-label={text.share.close}>
            <X size={16} strokeWidth={1.75} aria-hidden="true" />
          </DialogClose>
        </div>
        <DialogDescription className="dialog-description">{text.share.description}</DialogDescription>

        {owner ? <SettingsSection project={project} /> : null}

        <section className="share-section" aria-labelledby="share-members">
          <h2 id="share-members" className="share-title">
            {text.share.membersTitle}
          </h2>
          {listing === null ? (
            <p className="muted">{text.share.loading}</p>
          ) : (
            <ul className="item-list" aria-label={text.share.membersTitle}>
              <li className="item">
                <span className="avatar" aria-hidden="true">
                  {listing.owner.displayName.slice(0, 1)}
                </span>
                <span className="item-main">
                  <span className="item-title">
                    {listing.owner.displayName}
                    {listing.owner.userId === listing.you.userId ? (
                      <span className="badge muted">{text.share.you}</span>
                    ) : null}
                  </span>
                  <span className="item-meta">
                    {listing.owner.username} · {text.share.owner}
                  </span>
                </span>
              </li>
              {listing.members.map((m) => {
                const self = m.userId === listing.you.userId
                return (
                  <li key={m.userId} className="item">
                    <span className="avatar" aria-hidden="true">
                      {m.displayName.slice(0, 1)}
                    </span>
                    <span className="item-main">
                      <span className="item-title">
                        {m.displayName}
                        {self ? <span className="badge muted">{text.share.you}</span> : null}
                      </span>
                      <span className="item-meta">
                        {m.username}
                        {owner ? null : ` · ${text.roles[m.role]}`}
                      </span>
                    </span>
                    {owner ? (
                      <span className="item-actions">
                        <RoleSelect
                          value={m.role}
                          label={text.share.roleOf(m.displayName)}
                          disabled={busy}
                          onChange={(role) => void setRole(m, role)}
                        />
                        <button
                          type="button"
                          className="button small"
                          disabled={busy}
                          aria-label={text.share.transferOf(m.displayName)}
                          onClick={() => setPending({ kind: 'transfer', member: m })}
                        >
                          {text.share.transfer}
                        </button>
                        <button
                          type="button"
                          className="button small danger"
                          disabled={busy}
                          aria-label={text.share.removeOf(m.displayName)}
                          onClick={() => void remove(m)}
                        >
                          {text.share.remove}
                        </button>
                      </span>
                    ) : self ? (
                      <span className="item-actions">
                        <button
                          type="button"
                          className="button small danger"
                          disabled={busy}
                          onClick={() => setPending({ kind: 'leave' })}
                        >
                          {text.share.leave}
                        </button>
                      </span>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
          {owner ? <AddMember projectId={project.id} disabled={busy} onAdded={reload} /> : null}
        </section>

        {owner ? <ProjectLinks project={project} open={open} /> : null}

        <section className="share-section" aria-labelledby="share-agents">
          <h2 id="share-agents" className="share-title">
            {text.share.agentsTitle}
          </h2>
          <AgentsSection project={project} listing={listing} busy={busy} setMemberAgents={setMemberAgents} />
        </section>

        {owner ? <DeleteProject project={project} onDeleted={() => onOpenChange(false)} /> : null}

        <Confirm
          open={pending !== null}
          title={
            pending?.kind === 'transfer' ? text.share.transferTitle(pending.member.displayName) : text.share.leaveTitle
          }
          body={pending?.kind === 'transfer' ? text.share.transferBody : text.share.leaveBody}
          confirm={pending?.kind === 'transfer' ? text.share.transferConfirm : text.share.leave}
          danger={pending?.kind === 'leave'}
          onConfirm={() => void confirmPending()}
          onClose={() => setPending(null)}
        />
      </DialogContent>
    </Dialog>
  )
}

/** One setting for all of a person's agents here; the owner's holds for everyone's (docs/decisions/41). */
function AgentsSection({
  project,
  listing,
  busy,
  setMemberAgents,
}: {
  project: Project
  listing: Listing | null
  busy: boolean
  setMemberAgents: (allowed: boolean) => Promise<void>
}) {
  const id = useId()
  const [saving, setSaving] = useState(false)
  const owner = project.role === 'owner'
  const { mine, owner: ofOwner } = project.agentAccess ?? { mine: 'write', owner: 'write' }
  if (listing === null) return null
  if (!owner && !listing.memberAgents) {
    return <p className="field-hint">{text.share.memberAgentsClosed(listing.owner.displayName)}</p>
  }
  const set = async (access: AgentAccess) => {
    setSaving(true)
    if (await workspace.setAgentAccess(project, access)) notify(text.share.agentAccessSet[access], { type: 'success' })
    setSaving(false)
  }
  return (
    <>
      <div className="field">
        <label className="field-label" htmlFor={`${id}-access`}>
          {owner ? text.share.agentAccessLabel : text.share.agentAccessMine}
        </label>
        <select
          className="input select role-select"
          id={`${id}-access`}
          value={mine}
          disabled={saving}
          aria-describedby={`${id}-hint`}
          onChange={(e) => void set(e.currentTarget.value as AgentAccess)}
        >
          {agentAccesses.map((a) => (
            <option key={a} value={a}>
              {text.agentAccess[a]}
            </option>
          ))}
        </select>
        <small className="field-hint" id={`${id}-hint`}>
          {text.agentAccessHints[mine]}
          {owner || ofOwner === 'write' ? null : text.share.ownerLimits(text.agentAccess[ofOwner])}
        </small>
      </div>
      {owner ? (
        <label className="check-row">
          <input
            type="checkbox"
            checked={listing.memberAgents}
            disabled={busy}
            onChange={(e) => void setMemberAgents(e.currentTarget.checked)}
          />
          <span>
            {text.share.memberAgentsLabel}
            <small className="field-hint">{text.share.memberAgentsHint}</small>
          </span>
        </label>
      ) : null}
    </>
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
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.call('members.candidates', {}).then(
      (r) => setPeople(r.people),
      () => setPeople([]),
    )
  }, [])

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const username = String(new FormData(form).get('username') ?? '').trim()
    if (!username) return
    setBusy(true)
    try {
      const r = await api.call('members.add', { projectId, username, role })
      const added = r.members.find((m) => m.username === username.toLowerCase())
      notify(text.share.added(added?.displayName ?? username, text.roles[role] ?? role), { type: 'success' })
      form.reset()
      await workspace.refreshProjects()
      await onAdded()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="share-add" onSubmit={(e) => void submit(e)}>
      <h3 className="field-label">{text.share.addTitle}</h3>
      <p className="field-hint" id={`${id}-lead`}>
        {text.share.addLead}
      </p>
      <div className="share-add-row">
        <input
          className="input"
          name="username"
          aria-label={text.share.username}
          aria-describedby={`${id}-lead`}
          placeholder={text.share.username}
          list={`${id}-people`}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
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
        <RoleSelect value={role} label={text.share.role} onChange={setRole} />
        <button type="submit" className="button primary" disabled={busy || disabled}>
          {text.share.add}
        </button>
      </div>
    </form>
  )
}

function SettingsSection({ project }: { project: Project }) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [icon, setIcon] = useState(project.icon)
  const [picker] = useState(() => createPopoverController())
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const name = String(form.get('name') ?? '').trim()
    setBusy(true)
    try {
      if (name && name !== project.name) await api.call('projects.rename', { projectId: project.id, name })
      if (icon !== project.icon) await api.call('projects.set_icon', { projectId: project.id, icon })
      await workspace.refreshProjects()
      notify(text.share.saved, { type: 'success' })
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="share-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="share-title">
        {text.share.settingsTitle}
      </h2>
      <form className="share-settings" onSubmit={(e) => void submit(e)}>
        <div className="field share-icon-field">
          <span className="field-label" aria-hidden="true">
            {text.share.icon}
          </span>
          <Popover controller={picker}>
            <PopoverTrigger className="button share-icon-button" aria-label={text.share.changeIcon}>
              <ProjectIcon project={{ icon }} size={18} />
            </PopoverTrigger>
            <PopoverContent className="popover icon-picker" side="bottom" align="start" sideOffset={6}>
              <IconPickerBody
                chosen={icon}
                onPick={(next) => {
                  setIcon(next)
                  picker.close()
                }}
              />
            </PopoverContent>
          </Popover>
        </div>
        <div className="field share-name-field">
          <label className="field-label" htmlFor={`${id}-name`}>
            {text.share.name}
          </label>
          <input
            className="input"
            id={`${id}-name`}
            name="name"
            defaultValue={project.name}
            required
            maxLength={200}
            autoComplete="off"
          />
        </div>
        <button type="submit" className="button" disabled={busy}>
          {text.share.save}
        </button>
      </form>
    </section>
  )
}

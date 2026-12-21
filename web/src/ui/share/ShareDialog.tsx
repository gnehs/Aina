import { isComposing } from '@ui-sdk/core'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Bot, EyeOff, X } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { nodeFromWire, type Project, type TreeNode } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { navigate } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { Confirm, type GrantRole, RoleSelect } from './parts'

type Listing = Output<'members.list'>
type Member = Listing['members'][number]
type Hidden = Pick<TreeNode, 'id' | 'title'>
type Pending = { kind: 'transfer'; member: Member } | { kind: 'leave' } | null

/**
 * People and agents in one project (spec §11 分享): the owner adds and removes people, changes roles,
 * hands the project over, and takes agents out; everyone sees who is in. Also the project's own name
 * and icon, and which nodes agents cannot see.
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
  const [hidden, setHidden] = useState<Hidden[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Pending>(null)
  const owner = project.role === 'owner'
  const notes = project.flavor === 'notes'

  const reload = useCallback(async () => {
    try {
      const [members, tree] = await Promise.all([
        notes ? Promise.resolve(null) : api.call('members.list', { projectId: project.id }),
        api.call('projects.get', { projectId: project.id }),
      ])
      setListing(members)
      setHidden(tree.tree.filter((n) => n.agentHidden).map((n) => nodeFromWire(project.id, n)))
    } catch (error) {
      reportFailure(error)
    }
  }, [project.id, notes])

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
  const removeAgent = (agentId: Listing['agents'][number]['agentId'], name: string) =>
    run(async () => {
      await api.call('members.remove_agent', { projectId: project.id, agentId })
      return text.share.agentRemoved(name)
    })
  const unblockAgent = (agentId: Listing['agents'][number]['agentId'], name: string) =>
    run(async () => {
      await api.call('members.unblock_agent', { projectId: project.id, agentId })
      return text.share.agentUnblocked(name)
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
        <DialogDescription className="dialog-description">
          {notes ? text.share.notesNotice : text.share.description}
        </DialogDescription>

        {owner && !notes ? <SettingsSection project={project} /> : null}

        {notes ? null : (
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
        )}

        {notes ? null : (
          <section className="share-section" aria-labelledby="share-agents">
            <h2 id="share-agents" className="share-title">
              {text.share.agentsTitle}
            </h2>
            {listing === null ? null : owner ? (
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
            ) : (
              <p className="field-hint" role="note">
                {listing.memberAgents
                  ? text.share.memberAgentsAllowed
                  : text.share.memberAgentsClosed(listing.owner.displayName)}
              </p>
            )}
            {listing === null ? null : listing.agents.length === 0 ? (
              <p className="muted">{text.share.agentsEmpty}</p>
            ) : (
              <ul className="item-list" aria-label={text.share.agentsTitle}>
                {listing.agents.map((a) => (
                  <li key={a.agentId} className="item">
                    <span className="item-icon" aria-hidden="true">
                      <Bot size={16} strokeWidth={1.75} />
                    </span>
                    <span className="item-main">
                      <span className="item-title">
                        {text.share.agentOf(a.name, a.owner.displayName)}
                        {a.byMember ? <span className="badge muted">{text.share.byMember}</span> : null}
                      </span>
                      <span className="item-meta">
                        {a.effectiveRole === null
                          ? text.share.agentShutOut
                          : text.share.agentRole(
                              text.roles[a.role] ?? a.role,
                              text.roles[a.effectiveRole] ?? a.effectiveRole,
                            )}
                      </span>
                    </span>
                    {owner ? (
                      <span className="item-actions">
                        <button
                          type="button"
                          className="button small danger"
                          disabled={busy}
                          aria-label={text.share.removeAgentOf(a.name)}
                          onClick={() => void removeAgent(a.agentId, a.name)}
                        >
                          {text.share.remove}
                        </button>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {listing === null || listing.removedAgents.length === 0 ? null : (
              <>
                <h3 className="share-subtitle">{text.share.removedAgentsTitle}</h3>
                <p className="field-hint">{text.share.removedAgentsLead}</p>
                <ul className="item-list" aria-label={text.share.removedAgentsTitle}>
                  {listing.removedAgents.map((a) => (
                    <li key={a.agentId} className="item">
                      <span className="item-icon" aria-hidden="true">
                        <Bot size={16} strokeWidth={1.75} />
                      </span>
                      <span className="item-main">
                        <span className="item-title">{text.share.agentOf(a.name, a.owner.displayName)}</span>
                      </span>
                      {owner ? (
                        <span className="item-actions">
                          <button
                            type="button"
                            className="button small"
                            disabled={busy}
                            aria-label={text.share.unblockOf(a.name)}
                            onClick={() => void unblockAgent(a.agentId, a.name)}
                          >
                            {text.share.unblock}
                          </button>
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        <section className="share-section" aria-labelledby="share-hidden">
          <h2 id="share-hidden" className="share-title">
            {text.share.hiddenTitle}
          </h2>
          <p className="field-hint">{text.share.hiddenLead}</p>
          {hidden === null ? null : hidden.length === 0 ? (
            <p className="muted">{text.share.hiddenEmpty}</p>
          ) : (
            <ul className="hidden-list" aria-label={text.share.hiddenTitle}>
              {hidden.map((n) => (
                <li key={n.id}>
                  <EyeOff size={14} strokeWidth={1.75} aria-hidden="true" />
                  <a
                    href={`/p/${project.id}/n/${n.id}`}
                    onClick={(e) => {
                      e.preventDefault()
                      onOpenChange(false)
                      navigate({ name: 'node', projectId: project.id, nodeId: n.id })
                    }}
                  >
                    {n.title}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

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
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const name = String(form.get('name') ?? '').trim()
    const icon = String(form.get('icon') ?? '').trim() || null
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
          <label className="field-label" htmlFor={`${id}-icon`}>
            {text.share.icon}
          </label>
          <input
            className="input share-icon-input"
            id={`${id}-icon`}
            name="icon"
            defaultValue={project.icon ?? ''}
            maxLength={32}
            autoComplete="off"
            aria-describedby={`${id}-icon-hint`}
          />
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
        <small className="field-hint share-icon-hint" id={`${id}-icon-hint`}>
          {text.share.iconHint}
        </small>
      </form>
    </section>
  )
}

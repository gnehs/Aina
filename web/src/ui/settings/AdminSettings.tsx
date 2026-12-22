import { Check, Copy } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { copyText } from '../clipboard'
import { absoluteTime, relativeTime } from '../format'

type Listing = Output<'admin.list_users'>
type User = Listing['users'][number]
type Issued = { readonly label: string; readonly url: string; readonly expiresAt: string; readonly hint?: string }

const urlOf = (path: string) => new URL(path, location.origin).href

/** Invites and accounts. Never any project content. */
export function PeopleSettings() {
  const [listing, setListing] = useState<Listing | null>(null)
  const reload = useCallback(async () => {
    try {
      setListing(await api.call('admin.list_users', {}))
    } catch (error) {
      reportFailure(error)
    }
  }, [])
  useEffect(() => {
    void reload()
  }, [reload])

  return (
    <>
      <InviteSection listing={listing} reload={reload} />
      <UsersSection listing={listing} reload={reload} />
      <ResetLinksSection listing={listing} reload={reload} />
    </>
  )
}

/** A read-only value with a copy button. */
export function CopyField({ label, value, copyLabel }: { label: string; value: string; copyLabel: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const id = useId()
  const copy = async () => {
    setState((await copyText(value)) === 'copied' ? 'copied' : 'failed')
    setTimeout(() => setState('idle'), 2000)
  }
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="link-row">
        <input className="input" id={id} value={value} readOnly onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="button" onClick={() => void copy()}>
          {state === 'copied' ? (
            <Check size={15} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Copy size={15} strokeWidth={1.75} aria-hidden="true" />
          )}
          {state === 'copied' ? text.admin.copied : state === 'failed' ? text.agents.copyFailed : copyLabel}
        </button>
      </div>
    </div>
  )
}

function IssuedLink({ issued }: { issued: Issued }) {
  return (
    <div className="link-result" role="status">
      <CopyField label={issued.label} value={issued.url} copyLabel={text.admin.copy} />
      {issued.hint ? <p>{issued.hint}</p> : null}
      <p>{text.admin.linkExpires(absoluteTime(issued.expiresAt))}</p>
    </div>
  )
}

function InviteSection({ listing, reload }: { listing: Listing | null; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [issued, setIssued] = useState<Issued | null>(null)
  const id = useId()

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formEl = e.currentTarget
    const form = new FormData(formEl)
    const username = String(form.get('username') ?? '').trim()
    setBusy(true)
    try {
      const r = await api.call('admin.create_invite', {
        username: username || null,
        isAdmin: form.get('isAdmin') === 'on',
      })
      setIssued({ label: text.admin.inviteReady, url: urlOf(r.path), expiresAt: r.expiresAt })
      formEl.reset()
      await reload()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (inviteId: Listing['invites'][number]['id']) => {
    try {
      await api.call('admin.revoke_invite', { inviteId })
      notify(text.admin.revoked, { type: 'success' })
      await reload()
    } catch (error) {
      reportFailure(error)
    }
  }

  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.admin.inviteTitle}</h2>
      <p className="lead">{text.admin.inviteLead}</p>
      <form className="account-form" onSubmit={(e) => void create(e)}>
        <div className="field">
          <label className="field-label" htmlFor={`${id}-username`}>
            {text.admin.inviteUsername}
          </label>
          <input
            className="input"
            id={`${id}-username`}
            name="username"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            pattern="[A-Za-z0-9][A-Za-z0-9._\-]{1,31}"
            aria-describedby={`${id}-username-hint`}
          />
          <small className="field-hint" id={`${id}-username-hint`}>
            {text.admin.inviteUsernameHint}
          </small>
        </div>
        <label className="check-row">
          <input type="checkbox" name="isAdmin" />
          <span>{text.admin.inviteAdmin}</span>
        </label>
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={busy}>
            {text.admin.createInvite}
          </button>
        </div>
      </form>
      {issued ? <IssuedLink issued={issued} /> : null}
      <h3 className="field-label">{text.admin.pendingTitle}</h3>
      {listing === null ? (
        <p className="muted">{text.admin.loading}</p>
      ) : listing.invites.length === 0 ? (
        <p className="muted">{text.admin.pendingEmpty}</p>
      ) : (
        <ul className="item-list" aria-label={text.admin.pendingTitle}>
          {listing.invites.map((i) => (
            <li key={i.id} className="item">
              <span className="item-main">
                <span className="item-title">
                  {text.admin.pendingFor(i.username)}
                  {i.isAdmin ? <span className="badge">{text.admin.isAdmin}</span> : null}
                  {i.expired ? <span className="badge muted">{text.admin.expired}</span> : null}
                </span>
                <span className="item-meta">{text.admin.pendingMeta(i.createdBy, absoluteTime(i.expiresAt))}</span>
              </span>
              <span className="item-actions">
                <button type="button" className="button small" onClick={() => void revoke(i.id)}>
                  {text.admin.revoke}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function UsersSection({ listing, reload }: { listing: Listing | null; reload: () => Promise<void> }) {
  const me = useWorkspace((s) => s.me)
  const [busy, setBusy] = useState<string | null>(null)
  const [issued, setIssued] = useState<Issued | null>(null)
  const id = useId()

  const run = async (user: User, work: () => Promise<string | null>) => {
    setBusy(user.id)
    try {
      const done = await work()
      if (done) notify(done, { type: 'success' })
      await reload()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(null)
    }
  }

  const reset = (u: User) =>
    run(u, async () => {
      const r = await api.call('admin.create_reset_link', { userId: u.id })
      setIssued({
        label: text.admin.resetReady(u.displayName),
        url: urlOf(r.path),
        expiresAt: r.expiresAt,
        hint: text.admin.resetHint,
      })
      return null
    })
  const toggleAdmin = (u: User) =>
    run(u, async () => {
      await api.call('admin.set_admin', { userId: u.id, isAdmin: !u.isAdmin })
      return text.admin.adminDone(u.displayName, !u.isAdmin)
    })
  const toggleDisabled = (u: User) =>
    run(u, async () => {
      await api.call('admin.set_disabled', { userId: u.id, disabled: !u.disabled })
      return u.disabled ? text.admin.enabledDone(u.displayName) : text.admin.disabledDone(u.displayName)
    })

  /** The identity service turned this account off and could turn it on again; from now on only an admin can. */
  const keepDisabled = (u: User) =>
    run(u, async () => {
      await api.call('admin.set_disabled', { userId: u.id, disabled: true })
      return text.admin.keptDisabled(u.displayName)
    })

  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.admin.usersTitle}</h2>
      <p className="lead">{text.admin.usersLead}</p>
      {issued ? <IssuedLink issued={issued} /> : null}
      {listing === null ? (
        <p className="muted">{text.admin.loading}</p>
      ) : (
        <ul className="item-list" aria-label={text.admin.usersTitle}>
          {listing.users.map((u) => {
            const self = u.username === me?.username
            return (
              <li key={u.id} className="item">
                <span className="avatar" aria-hidden="true">
                  {u.displayName.slice(0, 1)}
                </span>
                <span className="item-main">
                  <span className="item-title">
                    {u.displayName}
                    {self ? <span className="badge muted">{text.admin.you}</span> : null}
                    {u.isAdmin ? <span className="badge">{text.admin.isAdmin}</span> : null}
                    {u.disabled ? (
                      <span className="badge danger">
                        {u.disabledBy === 'idp' ? text.admin.disabledByIdp : text.admin.disabled}
                      </span>
                    ) : null}
                  </span>
                  <span className="item-meta">
                    {u.username ?? '—'} · {text.admin.methods(u.hasPassword, u.passkeys, u.sso)} ·{' '}
                    {text.admin.lastSeen(u.lastSeenAt ? relativeTime(u.lastSeenAt) : null)}
                  </span>
                </span>
                <span className="item-actions">
                  {u.disabled ? null : (
                    <button
                      type="button"
                      className="button small"
                      disabled={busy !== null}
                      onClick={() => void reset(u)}
                    >
                      {text.admin.resetLink}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button small"
                    disabled={busy !== null}
                    onClick={() => void toggleAdmin(u)}
                  >
                    {u.isAdmin ? text.admin.removeAdmin : text.admin.makeAdmin}
                  </button>
                  {u.disabledBy === 'idp' ? (
                    <button
                      type="button"
                      className="button small"
                      disabled={busy !== null}
                      onClick={() => void keepDisabled(u)}
                    >
                      {text.admin.keepDisabled}
                    </button>
                  ) : null}
                  {self ? null : (
                    <button
                      type="button"
                      className={u.disabled ? 'button small' : 'button small danger'}
                      disabled={busy !== null}
                      onClick={() => void toggleDisabled(u)}
                    >
                      {u.disabled ? text.admin.enable : text.admin.disable}
                    </button>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** Reset links nobody has used yet. Any admin can revoke one; the account's record notes it. */
function ResetLinksSection({ listing, reload }: { listing: Listing | null; reload: () => Promise<void> }) {
  const id = useId()
  const revoke = async (linkId: Listing['resetLinks'][number]['id']) => {
    try {
      await api.call('admin.revoke_reset_link', { linkId })
      notify(text.admin.resetRevoked, { type: 'success' })
      await reload()
    } catch (error) {
      reportFailure(error)
    }
  }
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.admin.resetsTitle}</h2>
      {listing === null ? (
        <p className="muted">{text.admin.loading}</p>
      ) : listing.resetLinks.length === 0 ? (
        <p className="muted">{text.admin.resetsEmpty}</p>
      ) : (
        <ul className="item-list" aria-label={text.admin.resetsTitle}>
          {listing.resetLinks.map((l) => (
            <li key={l.id} className="item">
              <span className="item-main">
                <span className="item-title">{text.admin.resetsFor(l.displayName)}</span>
                <span className="item-meta">{text.admin.resetsMeta(l.createdBy, absoluteTime(l.expiresAt))}</span>
              </span>
              <span className="item-actions">
                <button type="button" className="button small" onClick={() => void revoke(l.id)}>
                  {text.admin.revoke}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

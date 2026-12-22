import { Check, Copy, LogIn } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react'
import { CeremonyError, startSso } from '../../api/auth'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { openSettings, settingsPaths } from '../../state/router'
import { ssoFailureText } from '../../state/sso'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { copyText } from '../clipboard'
import { absoluteTime, relativeTime } from '../format'
import { OpenAddresses } from './OpenAddresses'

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

/** How people may log in to this server. */
export function SiteSettings() {
  return (
    <>
      <SiteSection />
      <SsoSection />
    </>
  )
}

/** The programs agents work with, and what in the network they may reach. */
export function ToolSettings() {
  return (
    <>
      <BrowserSection />
      <TerminalSection />
      <OpenAddresses />
    </>
  )
}

/** Whether the agents' browser can run here, and what draws its pages. */
function BrowserSection() {
  const id = useId()
  const [status, setStatus] = useState<Output<'admin.browser'> | null>(null)
  useEffect(() => {
    api.call('admin.browser', {}).then(setStatus, reportFailure)
  }, [])
  const t = text.browser.admin
  const graphics = status?.graphics
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t.title}</h2>
      <p className="lead">{t.lead}</p>
      {status === null ? (
        <p className="muted">{text.admin.loading}</p>
      ) : status.ready ? (
        <>
          <p>
            {t.ready}，{t.running(status.running)}。
          </p>
          {graphics ? (
            <p>
              {t.drawing}：{t.drawingBy[graphics.using]}
              {graphics.device ? t.device(graphics.device) : ''}。{t.note[graphics.note]}
            </p>
          ) : null}
          <p className="field-hint">{t.screenNote}</p>
        </>
      ) : (
        <p>{status.problem}</p>
      )}
    </section>
  )
}

/** Whether agents can run commands here, and within what limits. */
function TerminalSection() {
  const id = useId()
  const [status, setStatus] = useState<Output<'admin.terminal'> | null>(null)
  useEffect(() => {
    api.call('admin.terminal', {}).then(setStatus, reportFailure)
  }, [])
  const t = text.terminal.admin
  const { limits, kind } = status ?? {}
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t.title}</h2>
      <p className="lead">{t.lead}</p>
      {status === null ? (
        <p className="muted">{text.admin.loading}</p>
      ) : status.problem ? (
        <>
          <p>{status.problem}</p>
          {status.detail ? <p className="field-hint">{status.detail}</p> : null}
        </>
      ) : (
        <>
          <p>
            {t.ready}，{t.running(status.running)}。
          </p>
          {limits ? <p>{t.limits(limits)}</p> : null}
          {kind === 'macos' ? <p className="field-hint">{text.terminal.macNote}</p> : null}
        </>
      )}
    </section>
  )
}

/** A read-only value with a copy button. */
function CopyField({ label, value, copyLabel }: { label: string; value: string; copyLabel: string }) {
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

function SiteSection() {
  const [settings, setSettings] = useState<Output<'admin.settings'> | null>(null)
  const id = useId()
  useEffect(() => {
    api.call('admin.settings', {}).then(setSettings, (error: unknown) => reportFailure(error))
  }, [])
  const toggle = async (passwordLogin: boolean) => {
    try {
      setSettings(await api.call('admin.update_settings', { passwordLogin }))
      notify(text.admin.saved, { type: 'success' })
    } catch (error) {
      reportFailure(error)
    }
  }
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.admin.siteTitle}</h2>
      <label className="check-row">
        <input
          type="checkbox"
          checked={settings?.passwordLogin ?? true}
          disabled={settings === null}
          onChange={(e) => void toggle(e.currentTarget.checked)}
          aria-describedby={`${id}-hint`}
        />
        <span>
          {text.admin.passwordLogin}
          <small className="field-hint" id={`${id}-hint`}>
            {text.admin.passwordLoginHint}
          </small>
        </span>
      </label>
    </section>
  )
}

type SsoStatus = NonNullable<Output<'admin.sso'>['sso']>

/** How this Aina uses its identity service. The connection itself comes from the server's environment. */
function SsoSection() {
  const [status, setStatus] = useState<Output<'admin.sso'> | null>(null)
  const id = useId()
  useEffect(() => {
    api.call('admin.sso', {}).then(setStatus, (error: unknown) => reportFailure(error))
  }, [])
  const sso = status?.sso ?? null
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.admin.ssoTitle}</h2>
      {status === null ? (
        <p className="muted">{text.admin.loading}</p>
      ) : sso ? (
        <>
          <dl className="fact-list">
            <dt>{text.admin.ssoName}</dt>
            <dd>
              {sso.name} · {sso.issuer}
            </dd>
            <dt>{text.admin.ssoGroup}</dt>
            <dd>{text.admin.ssoGroupOf(sso.group)}</dd>
            <dt>{text.admin.ssoAdminGroup}</dt>
            <dd>{text.admin.ssoAdminGroupOf(sso.adminGroup)}</dd>
          </dl>
          <SsoOnly sso={sso} onChange={setStatus} />
          <Scim sso={sso} onChange={setStatus} />
        </>
      ) : (
        <p className="muted">{text.admin.ssoOff}</p>
      )}
    </section>
  )
}

type SsoPart = { sso: SsoStatus; onChange: (s: Output<'admin.sso'>) => void }

function SsoOnly({ sso, onChange }: SsoPart) {
  const [busy, setBusy] = useState(false)
  const id = useId()
  /** What this admin still has to do before SSO-only may be turned on. */
  const needs = sso.only || sso.confirmed ? null : sso.linked ? 'login' : 'link'
  const toggle = async (only: boolean) => {
    setBusy(true)
    try {
      onChange(await api.call('admin.set_sso_only', { only }))
      notify(text.admin.ssoOnlyDone(only), { type: 'success' })
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const confirm = async () => {
    setBusy(true)
    try {
      await startSso({ purpose: 'login', returnTo: settingsPaths.site })
    } catch (error) {
      if (error instanceof CeremonyError) {
        notify(ssoFailureText(error.failure.code.replace('sso_', '')), { type: 'error' })
      } else reportFailure(error)
      setBusy(false)
    }
  }
  return (
    <>
      <label className="check-row">
        <input
          type="checkbox"
          checked={sso.only}
          disabled={busy || needs !== null}
          onChange={(e) => void toggle(e.currentTarget.checked)}
          aria-describedby={`${id}-hint`}
        />
        <span>
          {text.admin.ssoOnly}
          <small className="field-hint" id={`${id}-hint`}>
            {text.admin.ssoOnlyHint}
            {needs === null
              ? null
              : needs === 'link'
                ? text.admin.ssoLinkFirst(sso.name)
                : text.admin.ssoConfirm(sso.name)}
          </small>
        </span>
      </label>
      {needs === 'link' ? (
        <div className="form-actions">
          <button type="button" className="button" onClick={() => openSettings('login')}>
            {text.admin.ssoOpenSettings}
          </button>
        </div>
      ) : needs === 'login' ? (
        <div className="form-actions">
          <button type="button" className="button" disabled={busy} onClick={() => void confirm()}>
            <LogIn size={16} strokeWidth={1.75} aria-hidden="true" />
            {text.admin.ssoConfirmLogin(sso.name)}
          </button>
        </div>
      ) : null}
      {sso.unlinked.length ? <p className="notice-box warn">{text.admin.ssoUnlinked(sso.unlinked)}</p> : null}
    </>
  )
}

function Scim({ sso, onChange }: SsoPart) {
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const { scim } = sso
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
      onChange(await api.call('admin.sso', {}))
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const issue = () => run(async () => setToken((await api.call('admin.issue_scim_token', {})).token))
  const revoke = () =>
    run(async () => {
      await api.call('admin.revoke_scim_token', {})
      setToken(null)
      notify(text.admin.tokenRevoked, { type: 'success' })
    })
  return (
    <>
      <h3 className="field-label">{text.admin.scimTitle}</h3>
      {scim.refused.length ? <p className="notice-box warn">{text.admin.scimRefused(scim.refused)}</p> : null}
      {scim.token?.limited ? (
        <p className="notice-box warn">{text.admin.scimLimited(scim.token.createdBy, sso.name)}</p>
      ) : null}
      {!scim.token ? (
        <p className="notice-box warn">{text.admin.scimMissing(sso.name)}</p>
      ) : scim.token.lastUsedAt ? (
        <p className="notice-box">
          {text.admin.scimActive(relativeTime(scim.token.lastUsedAt), scim.people, scim.waiting)}
        </p>
      ) : (
        <p className="notice-box warn">{text.admin.scimWaiting(sso.name)}</p>
      )}
      <CopyField label={text.admin.scimEndpoint} value={scim.endpoint} copyLabel={text.admin.copyEndpoint} />
      {token ? (
        <div className="link-result" role="status">
          <CopyField label={text.admin.scimToken} value={token} copyLabel={text.admin.copyToken} />
          <p>{text.admin.scimTokenOnce}</p>
        </div>
      ) : null}
      {scim.token ? (
        <p className="field-hint">
          {text.admin.scimTokenMeta(scim.token.createdBy, absoluteTime(scim.token.createdAt))}{' '}
          {text.admin.replaceTokenHint}
        </p>
      ) : null}
      <div className="form-actions">
        <button type="button" className="button" disabled={busy} onClick={() => void issue()}>
          {scim.token ? text.admin.replaceToken : text.admin.issueToken}
        </button>
        {scim.token ? (
          <button type="button" className="button danger" disabled={busy} onClick={() => void revoke()}>
            {text.admin.revokeToken}
          </button>
        ) : null}
      </div>
    </>
  )
}

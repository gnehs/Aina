import { KeyRound, Link2 } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import { CeremonyError, createPasskey, passkeySupport, startSso, syncPasskeys, syncUserDetails } from '../../api/auth'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { Login, SecurityEvent } from '../../domain'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { ssoFailureText } from '../../state/sso'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { AvatarSection } from './AvatarSection'

type Security = Output<'account.security'>

/** Picture, name and time zone. */
export function ProfileSettings() {
  const me = useWorkspace((s) => s.me)
  return (
    <>
      {me ? <AvatarSection me={me} /> : null}
      <ProfileSection />
    </>
  )
}

/** How the person logs in: password, passkeys and the identity service. */
export function LoginSettings() {
  const [security, setSecurity] = useState<Security | null>(null)
  const reload = useCallback(async () => {
    try {
      const s = await api.call('account.security', {})
      setSecurity(s)
      if (s.rpId)
        await syncPasskeys(
          s.rpId,
          s.userHandle,
          s.passkeys.map((p) => p.credentialId),
        )
    } catch (error) {
      reportFailure(error)
    }
  }, [])
  useEffect(() => {
    void reload()
  }, [reload])

  if (!security) return <p className="muted">{text.settings.loading}</p>
  return (
    <>
      <PasswordSection security={security} onChange={setSecurity} />
      <PasskeySection security={security} onChange={setSecurity} />
      {security.sso ? <SsoSection sso={security.sso} onChange={setSecurity} /> : null}
    </>
  )
}

/** Where the account is logged in now, and the record of every change to how it logs in. */
export function DeviceSettings() {
  return (
    <>
      <DevicesSection />
      <SecurityLogSection />
    </>
  )
}

function ProfileSection() {
  const me = useWorkspace((s) => s.me)
  const [busy, setBusy] = useState(false)
  const zones = useMemo(() => Intl.supportedValuesOf('timeZone'), [])
  const id = useId()
  if (!me) return null
  const options = zones.includes(me.timezone) ? zones : [me.timezone, ...zones]

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true)
    try {
      const updated = await api.call('account.update_profile', {
        displayName: String(form.get('displayName') ?? ''),
        timezone: String(form.get('timezone') ?? 'UTC'),
      })
      workspace.setMe(updated)
      notify(text.settings.profileSaved, { type: 'success' })
      const { rpId, userHandle } = await api.call('account.security', {})
      if (rpId) await syncUserDetails(rpId, userHandle, updated.username, updated.displayName)
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.settings.profileTitle}</h2>
      <form className="account-form" onSubmit={(e) => void save(e)}>
        <div className="field">
          <label className="field-label" htmlFor={`${id}-username`}>
            {text.settings.username}
          </label>
          <input
            className="input"
            id={`${id}-username`}
            value={me.username}
            readOnly
            autoComplete="username"
            aria-describedby={`${id}-username-hint`}
          />
          <small className="field-hint" id={`${id}-username-hint`}>
            {text.settings.usernameFixed}
          </small>
        </div>
        <div className="field">
          <label className="field-label" htmlFor={`${id}-name`}>
            {text.settings.displayName}
          </label>
          <input
            className="input"
            id={`${id}-name`}
            name="displayName"
            defaultValue={me.displayName}
            autoComplete="name"
            required
            maxLength={64}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor={`${id}-tz`}>
            {text.settings.timezone}
          </label>
          <select className="input select" id={`${id}-tz`} name="timezone" defaultValue={me.timezone}>
            {options.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </div>
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={busy}>
            {text.settings.saveProfile}
          </button>
        </div>
      </form>
    </section>
  )
}

function PasswordSection({ security, onChange }: { security: Security; onChange: (s: Security) => void }) {
  const me = useWorkspace((s) => s.me)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = useId()

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formEl = e.currentTarget
    const form = new FormData(formEl)
    const current = String(form.get('currentPassword') ?? '')
    setBusy(true)
    setError(null)
    try {
      const { ended } = await api.call('account.set_password', {
        newPassword: String(form.get('newPassword') ?? ''),
        ...(security.hasPassword ? { currentPassword: current } : {}),
      })
      formEl.reset()
      notify(text.settings.passwordSaved(ended), { type: 'success' })
      onChange({ ...security, hasPassword: true })
    } catch (err) {
      const f = failureOf(err)
      if (f.code === 'not_allowed') setError(f.message)
      else if (f.code === 'invalid') setError(f.issues.map((i) => i.message).join('；') || f.message)
      else reportFailure(err)
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setBusy(true)
    try {
      onChange(await api.call('account.remove_password', {}))
      notify(text.settings.passwordRemoved, { type: 'success' })
    } catch (err) {
      reportFailure(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.settings.passwordTitle}</h2>
      <p className="lead">{security.hasPassword ? text.settings.passwordSet : text.settings.passwordNotSet}</p>
      {security.sso?.only ? (
        <p className="notice-box warn">{text.settings.ssoOnlySite(security.sso.name)}</p>
      ) : !security.passwordLogin ? (
        <p className="notice-box warn">{text.settings.passwordOffSite}</p>
      ) : null}
      <form className="account-form" onSubmit={(e) => void save(e)}>
        <input type="text" name="username" autoComplete="username" value={me?.username ?? ''} readOnly hidden />
        {security.hasPassword ? (
          <div className="field">
            <label className="field-label" htmlFor={`${id}-current`}>
              {text.settings.currentPassword}
            </label>
            <input
              className="input"
              id={`${id}-current`}
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              required
            />
          </div>
        ) : null}
        <div className="field">
          <label className="field-label" htmlFor={`${id}-new`}>
            {text.settings.newPassword}
          </label>
          <input
            className="input"
            id={`${id}-new`}
            name="newPassword"
            type="password"
            autoComplete="new-password"
            minLength={10}
            maxLength={256}
            required
            aria-describedby={`${id}-hint`}
          />
          <small className="field-hint" id={`${id}-hint`}>
            {text.settings.newPasswordHint}
          </small>
        </div>
        <p className="auth-error" role="alert">
          {error}
        </p>
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={busy}>
            {security.hasPassword ? text.settings.changePassword : text.settings.savePassword}
          </button>
          {security.hasPassword && (security.passkeys.length > 0 || security.sso?.link) ? (
            <button type="button" className="button danger" disabled={busy} onClick={() => void remove()}>
              {text.settings.removePassword}
            </button>
          ) : null}
        </div>
      </form>
    </section>
  )
}

function PasskeySection({ security, onChange }: { security: Security; onChange: (s: Security) => void }) {
  const [busy, setBusy] = useState(false)
  const id = useId()
  const support = security.rpId ? passkeySupport() : 'insecure'
  const [naming, setNaming] = useState<Security['passkeys'][number]['id'] | null>(null)

  /** Back to the button that asked for the name, which is there again only once this is drawn. */
  const endNaming = (passkeyId: string) => {
    flushSync(() => setNaming(null))
    document.getElementById(`${id}-${passkeyId}`)?.focus()
  }
  const rename = async (e: FormEvent<HTMLFormElement>, passkeyId: Security['passkeys'][number]['id']) => {
    e.preventDefault()
    const name = String(new FormData(e.currentTarget).get('name') ?? '')
    setBusy(true)
    try {
      onChange(await api.call('account.rename_passkey', { passkeyId, name }))
      setBusy(false)
      endNaming(passkeyId)
    } catch (err) {
      setBusy(false)
      reportFailure(err)
    }
  }

  const add = async () => {
    setBusy(true)
    try {
      const options = await api.call('account.passkey_options', {})
      const made = await createPasskey(options)
      if (!made) return
      const next = await api.call('account.add_passkey', { credential: made.encoded })
      onChange(next)
      notify(text.settings.passkeyAdded, { type: 'success' })
    } catch (err) {
      if (err instanceof DOMException && err.name === 'InvalidStateError') {
        notify(text.settings.passkeyExists, { type: 'warning' })
      } else reportFailure(err)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (passkeyId: Security['passkeys'][number]['id']) => {
    setBusy(true)
    try {
      const next = await api.call('account.remove_passkey', { passkeyId })
      onChange(next)
      notify(text.settings.passkeyRemoved, { type: 'success' })
      if (next.rpId)
        await syncPasskeys(
          next.rpId,
          next.userHandle,
          next.passkeys.map((p) => p.credentialId),
        )
    } catch (err) {
      reportFailure(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.settings.passkeyTitle}</h2>
      <p className="lead">{text.settings.passkeyLead}</p>
      {security.sso?.only ? <p className="notice-box warn">{text.settings.ssoOnlySite(security.sso.name)}</p> : null}
      {support === 'insecure' ? <p className="notice-box warn">{text.settings.passkeyInsecure}</p> : null}
      {support === 'unsupported' ? <p className="notice-box warn">{text.settings.passkeyUnsupported}</p> : null}
      {security.passkeys.length === 0 ? (
        <p className="muted">{text.settings.passkeyEmpty}</p>
      ) : (
        <ul className="item-list" aria-label={text.settings.passkeyTitle}>
          {security.passkeys.map((p) =>
            naming === p.id ? (
              <li key={p.id} className="item">
                <form className="rename" onSubmit={(e) => void rename(e, p.id)}>
                  <input
                    className="input"
                    name="name"
                    aria-label={text.settings.passkeyName}
                    defaultValue={p.name}
                    maxLength={60}
                    autoComplete="off"
                    required
                    // biome-ignore lint/a11y/noAutofocus: it appears because its button was pressed
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key !== 'Escape') return
                      // The dialog around it stays open.
                      e.preventDefault()
                      e.stopPropagation()
                      endNaming(p.id)
                    }}
                  />
                  <button type="submit" className="button small primary" disabled={busy}>
                    {text.settings.save}
                  </button>
                  <button type="button" className="button small" onClick={() => endNaming(p.id)}>
                    {text.settings.cancel}
                  </button>
                </form>
              </li>
            ) : (
              <li key={p.id} className="item">
                <span className="item-icon" aria-hidden="true">
                  <KeyRound size={16} strokeWidth={1.75} />
                </span>
                <span className="item-main">
                  <span className="item-title">{p.name}</span>
                  <span className="item-meta">
                    {text.settings.passkeyCreated(absoluteTime(p.createdAt))} ·{' '}
                    {p.lastUsedAt
                      ? text.settings.passkeyUsed(relativeTime(p.lastUsedAt))
                      : text.settings.passkeyNeverUsed}
                  </span>
                </span>
                <span className="item-actions">
                  <button
                    type="button"
                    id={`${id}-${p.id}`}
                    className="button small"
                    aria-label={text.settings.renamePasskey(p.name)}
                    disabled={busy}
                    onClick={() => setNaming(p.id)}
                  >
                    {text.settings.rename}
                  </button>
                  <button
                    type="button"
                    className="button small danger"
                    aria-label={text.settings.removePasskey(p.name)}
                    disabled={busy}
                    onClick={() => void remove(p.id)}
                  >
                    {text.settings.remove}
                  </button>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      {support === 'ok' ? (
        <div className="form-actions">
          <button type="button" className="button" disabled={busy} onClick={() => void add()}>
            <KeyRound size={16} strokeWidth={1.75} aria-hidden="true" />
            {text.settings.addPasskey}
          </button>
        </div>
      ) : null}
    </section>
  )
}

/** The account's link to the identity service. Linking leaves for it and comes back to this section. */
function SsoSection({ sso, onChange }: { sso: NonNullable<Security['sso']>; onChange: (s: Security) => void }) {
  const [busy, setBusy] = useState(false)
  const id = useId()

  const link = async () => {
    setBusy(true)
    try {
      await startSso({ purpose: 'link' })
    } catch (err) {
      if (err instanceof CeremonyError) notify(ssoFailureText(err.failure.code.replace('sso_', '')), { type: 'error' })
      else reportFailure(err)
      setBusy(false)
    }
  }
  const unlink = async () => {
    setBusy(true)
    try {
      onChange(await api.call('account.unlink_sso', {}))
      notify(text.settings.ssoUnlinked(sso.name), { type: 'success' })
    } catch (err) {
      reportFailure(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{sso.name}</h2>
      <p className="lead">{text.settings.ssoLead(sso.name)}</p>
      {sso.link ? (
        <>
          <ul className="item-list" aria-label={text.settings.ssoList(sso.name)}>
            <li className="item">
              <span className="item-icon" aria-hidden="true">
                <Link2 size={16} strokeWidth={1.75} />
              </span>
              <span className="item-main">
                <span className="item-title">{sso.link.label}</span>
                <span className="item-meta">
                  {text.settings.ssoLinkedAt(absoluteTime(sso.link.linkedAt))} ·{' '}
                  {sso.link.lastUsedAt
                    ? text.settings.passkeyUsed(relativeTime(sso.link.lastUsedAt))
                    : text.settings.passkeyNeverUsed}
                </span>
              </span>
              <span className="item-actions">
                <button type="button" className="button small danger" disabled={busy} onClick={() => void unlink()}>
                  {text.settings.unlinkSso}
                </button>
              </span>
            </li>
          </ul>
          {sso.link.managed ? <p className="notice-box">{text.settings.ssoManaged(sso.name)}</p> : null}
        </>
      ) : (
        <div className="form-actions">
          <button type="button" className="button" disabled={busy} onClick={() => void link()}>
            <Link2 size={16} strokeWidth={1.75} aria-hidden="true" />
            {text.settings.linkSso(sso.name)}
          </button>
        </div>
      )}
    </section>
  )
}

function DevicesSection() {
  const [logins, setLogins] = useState<Login[] | null>(null)
  const [busy, setBusy] = useState(false)
  const id = useId()
  useEffect(() => {
    api.call('account.list_logins', {}).then(
      (r) => setLogins(r.logins),
      (error: unknown) => reportFailure(error),
    )
  }, [])
  const logoutOthers = async () => {
    setBusy(true)
    try {
      const { ended } = await api.call('account.logout_others', {})
      notify(text.account.loggedOutOthers(ended), { type: 'success' })
      setLogins((l) => l?.filter((x) => x.current) ?? null)
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const end = async (login: Login) => {
    setBusy(true)
    try {
      setLogins((await api.call('account.end_login', { loginId: login.id })).logins)
      notify(text.account.endedLogin(login.device), { type: 'success' })
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.settings.devicesTitle}</h2>
      <p className="lead">{text.account.devicesDescription}</p>
      {logins === null ? (
        <p className="muted">{text.settings.loading}</p>
      ) : (
        <ul className="device-list">
          {logins.map((l) => (
            <li key={l.id} className="device">
              <span className="device-name">
                {l.device}
                {l.current ? <span className="device-current">{text.account.current}</span> : null}
              </span>
              <span className="device-meta">
                {l.ip ?? text.account.unknownIp} · {text.account.lastUsed(relativeTime(l.lastUsedAt))} ·{' '}
                {text.account.since(absoluteTime(l.createdAt))}
              </span>
              {l.current ? null : (
                <button
                  type="button"
                  className="button small"
                  aria-label={text.account.endLogin(l.device)}
                  disabled={busy}
                  onClick={() => void end(l)}
                >
                  {text.account.end}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="button danger"
          disabled={busy || !logins || logins.every((l) => l.current)}
          onClick={() => void logoutOthers()}
        >
          {text.account.logoutOthers}
        </button>
      </div>
    </section>
  )
}

/** The account's own security record: who changed how it logs in, and when. Read-only, for everyone. */
function SecurityLogSection() {
  const [events, setEvents] = useState<SecurityEvent[] | null>(null)
  const id = useId()
  useEffect(() => {
    api.call('account.security_log', {}).then(
      (r) => setEvents(r.events),
      (error: unknown) => reportFailure(error),
    )
  }, [])
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.settings.logTitle}</h2>
      <p className="lead">{text.settings.logLead}</p>
      {events === null ? (
        <p className="muted">{text.settings.loading}</p>
      ) : events.length === 0 ? (
        <p className="muted">{text.settings.logEmpty}</p>
      ) : (
        <ol className="device-list" aria-label={text.settings.logTitle}>
          {events.map((e) => (
            <li key={e.id} className="device" data-kind={e.kind}>
              <span className="device-name">{text.settings.logWhat(e.kind, text.settings.logBy(e.by), e.label)}</span>
              <span className="device-meta">
                <time dateTime={e.at}>{absoluteTime(e.at)}</time>
                {e.device || e.ip ? ` · ${text.settings.logFrom(e.device, e.ip)}` : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

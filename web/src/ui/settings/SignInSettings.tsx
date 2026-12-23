import { LogIn, PlugZap } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { CeremonyError, startSso } from '../../api/auth'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { openSettings, settingsPaths } from '../../state/router'
import { ssoFailureText, takeTried } from '../../state/sso'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { CopyField } from './AdminSettings'
import {
  Confirm,
  changed,
  type Edits,
  type Listing,
  Problems,
  type Setting,
  SettingField,
  useFirstWrong,
  useSaving,
  useServerSettings,
} from './server-form'

/** How people may log in to this server. */
export default function SignInSettings() {
  const [listing, setListing] = useServerSettings()
  const [status, setStatus] = useState<Output<'admin.sso'> | null>(null)
  // What is saved decides what SSO-only and SCIM say.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again after each save
  useEffect(() => {
    api.call('admin.sso', {}).then(setStatus, reportFailure)
  }, [listing])
  const sso = status?.sso ?? null
  return (
    <>
      <PasswordSection />
      {listing ? <SsoForm listing={listing} onSaved={setListing} /> : <p className="muted">{text.admin.loading}</p>}
      {sso ? <SsoSection sso={sso} onChange={setStatus} /> : null}
    </>
  )
}

const t = text.server
type Draft = NonNullable<Output<'admin.sso_draft'>['draft']> & { readonly id: string }
type Tested = Output<'admin.test_sso'>

const failedTrip = (error: unknown) => {
  if (error instanceof CeremonyError) {
    notify(ssoFailureText(error.failure.code.replace('sso_', '')), { type: 'error' })
  } else reportFailure(error)
}

/**
 * The connection to the identity service. It is tested, then tried with a real login, and only then
 * saved. The trip to the identity service leaves this page, so the server keeps what was entered
 * (`draft`) until the browser is back.
 */
function SsoForm({ listing, onSaved }: { listing: Listing; onSaved: (now: Listing) => void }) {
  const id = useId()
  const [edits, setEdits] = useState<Edits>({})
  const [draft, setDraft] = useState<Draft | null>(null)
  const [tested, setTested] = useState<Tested | null>(null)
  const saving = useSaving(onSaved)
  const form = useFirstWrong(saving.errors)

  useEffect(() => {
    const tried = takeTried()
    if (!tried) return
    api.call('admin.sso_draft', { draft: tried }).then((r) => {
      if (r.draft) setDraft({ ...r.draft, id: tried })
      else notify(t.ssoDraftGone, { type: 'warning' })
    }, reportFailure)
  }, [])

  const items = listing.settings
    .filter((i) => i.id.startsWith('sso.'))
    .map((i): Setting => {
      const drafted = draft?.changes[i.id]
      return drafted == null ? i : { ...i, value: drafted }
    })
  const changes = changed(items, edits)
  const isDirty = draft !== null || Object.keys(changes).length > 0
  const issuer = edits['sso.issuer'] ?? items.find((i) => i.id === 'sso.issuer')?.value ?? ''

  const edit = (item: Setting, value: string | null) => {
    setTested(null)
    setEdits(({ [item.id]: _, ...rest }) => (value === null ? rest : { ...rest, [item.id]: value }))
  }
  const start = () => {
    setEdits({})
    setDraft(null)
    setTested(null)
  }
  const test = async () => {
    if (!form.current?.reportValidity()) return
    setTested(null)
    setTested(await saving.attempt(() => api.call('admin.test_sso', { changes, draft: draft?.id ?? null })))
  }
  const tryOut = async (toTry: string) => {
    try {
      await startSso({ purpose: 'try', draft: toTry })
    } catch (error) {
      failedTrip(error)
    }
  }
  const field = (item: Setting) => (
    <SettingField
      key={item.id}
      item={item}
      value={edits[item.id] ?? item.value}
      saving={saving}
      onChange={(value) => edit(item, value)}
      onReset={() => void saving.save({ changes: { [item.id]: null } }).then((ok) => (ok ? start() : undefined))}
    />
  )
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.admin.ssoTitle}</h2>
      <p className="lead">{text.admin.ssoLead}</p>
      <Problems listing={listing} />
      {draft?.tried && !tested ? <TriedResult tried={draft.tried} /> : null}
      <form
        className="account-form"
        ref={form}
        aria-labelledby={`${id}-title`}
        onSubmit={(e) => {
          e.preventDefault()
          void saving.save({ changes, draft: draft?.id ?? null }).then((ok) => (ok ? start() : undefined))
        }}
      >
        <CopyField
          label={text.admin.ssoCallback}
          value={new URL('/auth/sso/callback', location.origin).href}
          copyLabel={text.admin.copyEndpoint}
        />
        {items.filter((i) => !i.advanced).map(field)}
        <details className="setting-advanced">
          <summary>{t.groups}</summary>
          <div>{items.filter((i) => i.advanced).map(field)}</div>
        </details>
        {tested ? (
          <p className={tested.ok ? 'notice-box' : 'notice-box warn'} role="status">
            {tested.message}
          </p>
        ) : null}
        <Confirm saving={saving} onSaved={start} />
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={saving.busy || !isDirty}>
            {t.ssoSave}
          </button>
          {issuer ? (
            <button type="button" className="button" disabled={saving.busy} onClick={() => void test()}>
              <PlugZap size={16} strokeWidth={1.75} aria-hidden="true" />
              {saving.busy ? t.ssoTesting : t.ssoTest}
            </button>
          ) : null}
          {tested?.draft ? (
            <button
              type="button"
              className="button"
              aria-describedby={`${id}-try`}
              onClick={() => void tryOut(tested.draft ?? '')}
            >
              <LogIn size={16} strokeWidth={1.75} aria-hidden="true" />
              {t.ssoTry}
            </button>
          ) : null}
        </div>
        {tested?.draft ? (
          <small className="field-hint" id={`${id}-try`}>
            {t.ssoTryHint}
          </small>
        ) : null}
      </form>
    </section>
  )
}

/** Who came back from the identity service, and what that person would be here. */
function TriedResult({ tried }: { tried: NonNullable<Draft['tried']> }) {
  const box = useRef<HTMLDivElement>(null)
  // The page was left and opened again: this is what the person came back for.
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'center' })
  }, [])
  const name = tried.displayName ?? tried.username
  return (
    <div className="notice-box" role="status" ref={box}>
      <strong>{name ? t.ssoTried(name) : t.ssoTriedNobody}</strong>
      <p>
        {t.ssoTriedAccount[tried.account]}
        {tried.member === null ? null : t.ssoTriedMember(tried.member)}
        {tried.admin === null ? null : t.ssoTriedAdmin(tried.admin)}
        {t.ssoTriedSave}
      </p>
    </div>
  )
}

type SsoStatus = NonNullable<Output<'admin.sso'>['sso']>

/** Who else can get in, and who no longer can, once SSO works. */
function SsoSection({ sso, onChange }: SsoPart) {
  const id = useId()
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.admin.ssoWho}</h2>
      <SsoOnly sso={sso} onChange={onChange} />
      <Scim sso={sso} onChange={onChange} />
    </section>
  )
}

/** Whether passwords count, for everyone. */
function PasswordSection() {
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
      failedTrip(error)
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

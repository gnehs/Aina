import { AinaIcon, Button, MenuItem, Notice } from '@aina/ui'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { CeremonyError, startSso } from '../../api/auth'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { openSettings, settingsPaths } from '../../state/router'
import { ssoFailureText, takeTried } from '../../state/sso'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { Fold, SettingRow, SwitchRow } from '../parts'
import { CopyField } from '../share/parts'
import { MoreMenu, Reading, Section, useReading } from './parts'
import {
  Confirm,
  changed,
  type Edits,
  type Listing,
  Problems,
  SaveBar,
  type Setting,
  SettingField,
  useFirstWrong,
  useSaving,
  useServerSettings,
} from './server-form'

/** How people may log in to this server. */
export default function SignInSettings() {
  const { listing, setListing, reading } = useServerSettings()
  const [status, setStatus] = useState<Output<'admin.sso'> | null>(null)
  // What is saved decides what SSO-only and SCIM say.
  const statusReading = useReading(
    // biome-ignore lint/correctness/useExhaustiveDependencies: asked again after each save
    useCallback(async () => setStatus(await api.call('admin.sso', {})), [listing]),
  )
  const sso = status?.sso ?? null
  return (
    <>
      <PasswordSection />
      {listing ? <SsoForm listing={listing} onSaved={setListing} /> : <Reading of={reading} />}
      {listing && !status && statusReading.failed ? <Reading of={statusReading} /> : null}
      {sso ? (
        <>
          <SsoOnly sso={sso} onChange={setStatus} />
          <Scim sso={sso} onChange={setStatus} />
        </>
      ) : null}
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
  /** On the way to the identity service, with what was entered kept by the server. */
  const [trying, setTrying] = useState(false)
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
    setTrying(true)
    try {
      await startSso({ purpose: 'try', draft: toTry })
    } catch (error) {
      setTrying(false)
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
    <Section title={text.admin.ssoTitle} lead={text.admin.ssoLead}>
      <Problems listing={listing} />
      {draft?.tried && !tested ? <TriedResult tried={draft.tried} /> : null}
      <form
        ref={form}
        aria-label={text.admin.ssoTitle}
        onSubmit={(e) => {
          e.preventDefault()
          void saving.save({ changes, draft: draft?.id ?? null }).then((ok) => (ok ? start() : undefined))
        }}
      >
        <div className="setting-row" data-copies="">
          <CopyField
            label={text.admin.ssoCallback}
            value={new URL('/auth/sso/callback', location.origin).href}
            copyLabel={text.admin.copyEndpoint}
          />
        </div>
        {items.filter((i) => !i.advanced).map(field)}
        <Fold title={t.groups}>{items.filter((i) => i.advanced).map(field)}</Fold>
        {issuer ? (
          <div className="setting-test">
            {tested ? (
              <Notice tone={tested.ok ? 'success' : 'warning'}>
                {tested.message}
                {tested.draft ? <p id={`${id}-try`}>{t.ssoTryHint}</p> : null}
              </Notice>
            ) : null}
            <Button disabled={saving.busy} onClick={() => void test()}>
              <AinaIcon name="plug-circle" />
              {saving.busy ? t.ssoTesting : t.ssoTest}
            </Button>
            {tested?.draft ? (
              <Button aria-describedby={`${id}-try`} onClick={() => void tryOut(tested.draft ?? '')}>
                <AinaIcon name="login-2" />
                {t.ssoTry}
              </Button>
            ) : null}
          </div>
        ) : null}
        <Confirm saving={saving} onSaved={start} />
        {isDirty ? <SaveBar save={t.ssoSave} busy={saving.busy} kept={trying} onDrop={start} /> : null}
      </form>
    </Section>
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
    <div ref={box} className="setting-tried">
      <Notice tone="success" title={name ? t.ssoTried(name) : t.ssoTriedNobody}>
        {text.joins.passage([
          t.ssoTriedAccount[tried.account],
          ...(tried.member === null ? [] : [t.ssoTriedMember(tried.member)]),
          ...(tried.admin === null ? [] : [t.ssoTriedAdmin(tried.admin)]),
          t.ssoTriedSave,
        ])}
      </Notice>
    </div>
  )
}

type SsoStatus = NonNullable<Output<'admin.sso'>['sso']>

/** Whether passwords count, for everyone. */
function PasswordSection() {
  const [settings, setSettings] = useState<Output<'admin.settings'> | null>(null)
  const reading = useReading(useCallback(async () => setSettings(await api.call('admin.settings', {})), []))
  const toggle = async (passwordLogin: boolean) => {
    try {
      setSettings(await api.call('admin.update_settings', { passwordLogin }))
      notify(text.admin.saved, { type: 'success' })
    } catch (error) {
      reportFailure(error)
    }
  }
  if (!settings && reading.failed) return <Reading of={reading} />
  return (
    <Section>
      <SwitchRow
        title={text.admin.passwordLogin}
        hint={text.admin.passwordLoginHint}
        checked={settings?.passwordLogin ?? true}
        disabled={settings === null}
        onChange={toggle}
      />
    </Section>
  )
}

type SsoPart = { sso: SsoStatus; onChange: (s: Output<'admin.sso'>) => void }

function SsoOnly({ sso, onChange }: SsoPart) {
  const [busy, setBusy] = useState(false)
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
    <Section title={text.admin.ssoWho}>
      <SwitchRow
        title={text.admin.ssoOnly}
        hint={text.admin.ssoOnlyHint}
        checked={sso.only}
        disabled={busy || needs !== null}
        onChange={toggle}
      />
      {needs === null ? null : (
        <Notice
          action={
            needs === 'link' ? (
              <Button onClick={() => openSettings('login')}>{text.admin.ssoOpenSettings}</Button>
            ) : (
              <Button disabled={busy} onClick={() => void confirm()}>
                {text.admin.ssoConfirmLogin(sso.name)}
              </Button>
            )
          }
        >
          {needs === 'link' ? text.admin.ssoLinkFirst(sso.name) : text.admin.ssoConfirm(sso.name)}
        </Notice>
      )}
      {sso.unlinked.length ? <Notice tone="warning">{text.admin.ssoUnlinked(sso.unlinked)}</Notice> : null}
    </Section>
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
    <Section title={text.admin.scimTitle}>
      {scim.refused.length ? <Notice tone="warning">{text.admin.scimRefused(scim.refused)}</Notice> : null}
      {scim.token?.limited ? (
        <Notice tone="warning">{text.admin.scimLimited(scim.token.createdBy, sso.name)}</Notice>
      ) : null}
      {!scim.token ? (
        <Notice tone="warning">{text.admin.scimMissing(sso.name)}</Notice>
      ) : scim.token.lastUsedAt ? (
        <Notice>{text.admin.scimActive(relativeTime(scim.token.lastUsedAt), scim.people, scim.waiting)}</Notice>
      ) : (
        <Notice tone="warning">{text.admin.scimWaiting(sso.name)}</Notice>
      )}
      <div className="setting-row" data-copies="">
        <CopyField label={text.admin.scimEndpoint} value={scim.endpoint} copyLabel={text.admin.copyEndpoint} />
      </div>
      <SettingRow
        title={text.admin.scimToken}
        hint={
          scim.token
            ? text.joins.passage([
                text.admin.scimTokenMeta(scim.token.createdBy, absoluteTime(scim.token.createdAt)),
                text.admin.replaceTokenHint,
              ])
            : text.admin.scimTokenHint
        }
      >
        {(tied) => {
          const label = scim.token ? text.admin.replaceToken : text.admin.issueToken
          return (
            <span className="setting-actions">
              <Button {...tied} aria-label={label} disabled={busy} onClick={() => void issue()}>
                {label}
              </Button>
              {scim.token ? (
                <MoreMenu label={text.settings.more(text.admin.scimToken)}>
                  <MenuItem danger disabled={busy} onSelect={() => void revoke()}>
                    <AinaIcon name="trash-bin-minimalistic" />
                    {text.admin.revokeToken}
                  </MenuItem>
                </MoreMenu>
              ) : null}
            </span>
          )
        }}
      </SettingRow>
      {token ? (
        <div className="issued-token" role="status">
          <CopyField label={text.admin.newScimToken} value={token} copyLabel={text.admin.copyToken} />
          <p>{text.admin.scimTokenOnce}</p>
        </div>
      ) : null}
    </Section>
  )
}

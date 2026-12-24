import {
  AinaIcon,
  Badge,
  Button,
  Dialog,
  DialogClose,
  Field,
  Form,
  Inline,
  Input,
  List,
  ListItem,
  MenuItem,
  Notice,
  Select,
} from '@aina/ui'
import { useCallback, useEffect, useId, useState } from 'react'
import { flushSync } from 'react-dom'
import { type Language, languageNames, languages } from '../../../../server/src/core/languages'
import { CeremonyError, createPasskey, passkeySupport, startSso, syncPasskeys, syncUserDetails } from '../../api/auth'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { Login, Me, SecurityEvent } from '../../domain'
import { language as shown } from '../../language'
import { failureOf, notify, reportFailure, whyOf } from '../../state/feedback'
import { ssoFailureText } from '../../state/sso'
import { reloadSaved } from '../../state/unsaved'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { SettingRow } from '../parts'
import { AvatarRow } from './AvatarSection'
import { EditRow, MoreMenu, Reading, Section, useReading } from './parts'
import { TimeZonePicker } from './TimeZonePicker'

type Security = Output<'account.security'>
type Passkey = Security['passkeys'][number]

/** Picture, name, language and time zone. */
export function ProfileSettings() {
  const me = useWorkspace((s) => s.me)
  if (!me) return null

  const save = async (change: Partial<Pick<Me, 'displayName' | 'timezone'>>) => {
    const { displayName, timezone } = { ...me, ...change }
    const updated = await api.call('account.update_profile', { displayName, timezone })
    workspace.setMe(updated)
    notify(text.settings.profileSaved, { type: 'success' })
    if (change.displayName === undefined) return
    const { rpId, userHandle } = await api.call('account.security', {})
    if (rpId) await syncUserDetails(rpId, userHandle, updated.username, updated.displayName)
  }

  return (
    <Section>
      <AvatarRow me={me} />
      <EditRow
        title={text.settings.displayName}
        value={me.displayName}
        maxLength={64}
        autoComplete="name"
        onSave={(displayName) => save({ displayName })}
      />
      <SettingRow title={text.settings.username} hint={text.settings.usernameFixed}>
        {(tied) => (
          <output {...tied} className="setting-value">
            {me.username}
          </output>
        )}
      </SettingRow>
      <LanguageRow me={me} />
      <SettingRow title={text.settings.timezone}>
        {(tied) => (
          <TimeZonePicker
            tied={tied}
            value={me.timezone}
            onChange={(timezone) => void save({ timezone }).catch(reportFailure)}
          />
        )}
      </SettingRow>
    </Section>
  )
}

/** The page is in one language from its first moment to its last, so another one loads it again (docs/decisions/59). */
function LanguageRow({ me }: { me: Me }) {
  const [busy, setBusy] = useState(false)

  const choose = async (language: Language | null) => {
    setBusy(true)
    try {
      const { displayName, timezone } = me
      workspace.setMe(await api.call('account.update_profile', { displayName, timezone, language }))
      if (language === shown) return notify(text.settings.profileSaved, { type: 'success' })
      await workspace.written()
      if (!(await reloadSaved())) notify(text.trouble.unsaved, { type: 'warning' })
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingRow title={text.settings.language}>
      {(tied) => (
        <div className="setting-control">
          <Select
            {...tied}
            value={me.language ?? ''}
            disabled={busy}
            onChange={(e) => void choose(languages.find((l) => l === e.currentTarget.value) ?? null)}
          >
            <option value="">{text.settings.languageOfBrowser}</option>
            {languages.map((l) => (
              <option key={l} value={l} lang={l}>
                {languageNames[l]}
              </option>
            ))}
          </Select>
        </div>
      )}
    </SettingRow>
  )
}

/** How the person logs in: password, passkeys and the identity service. */
export function LoginSettings() {
  const [security, setSecurity] = useState<Security | null>(null)
  const me = useWorkspace((s) => s.me)
  const canLogIn = security && waysIn(security)
  // What the rest of Aina says about it follows a change made here.
  useEffect(() => {
    if (me && canLogIn !== null && me.canLogIn !== canLogIn) workspace.setMe({ ...me, canLogIn })
  }, [me, canLogIn])
  const reading = useReading(
    useCallback(async () => {
      const s = await api.call('account.security', {})
      setSecurity(s)
      if (s.rpId)
        await syncPasskeys(
          s.rpId,
          s.userHandle,
          s.passkeys.map((p) => p.credentialId),
        )
    }, []),
  )

  if (!security) return <Reading of={reading} />
  return (
    <>
      {canLogIn ? null : (
        <Notice tone="warning" title={text.settings.noWayInTitle}>
          {text.settings.noWayIn}
        </Notice>
      )}
      {security.sso?.only ? <Notice tone="warning">{text.settings.ssoOnlySite(security.sso.name)}</Notice> : null}
      <Section>
        <PasswordRow security={security} onChange={setSecurity} />
        {security.sso ? <SsoRow sso={security.sso} onChange={setSecurity} /> : null}
      </Section>
      <PasskeySection security={security} onChange={setSecurity} />
    </>
  )
}

/** Whether any of them lets the person in today. The server says the same in `account.me`. */
const waysIn = (s: Security) =>
  Boolean(s.sso?.link) || (!s.sso?.only && (s.passkeys.length > 0 || (s.hasPassword && s.passwordLogin)))

/** Where the account is logged in now, and the record of every change to how it logs in. */
export function DeviceSettings() {
  return (
    <>
      <DevicesSection />
      <SecurityLogSection />
    </>
  )
}

function PasswordRow({ security, onChange }: { security: Security; onChange: (s: Security) => void }) {
  const me = useWorkspace((s) => s.me)
  const [open, setOpen] = useState(false)
  const [refused, setRefused] = useState<{ readonly of: 'current' | 'new'; readonly why: string } | null>(null)
  const has = security.hasPassword

  const save = async (form: FormData, formEl: HTMLFormElement) => {
    setRefused(null)
    try {
      const { ended } = await api.call('account.set_password', {
        newPassword: String(form.get('newPassword') ?? ''),
        ...(has ? { currentPassword: String(form.get('currentPassword') ?? '') } : {}),
      })
      setOpen(false)
      notify(text.settings.passwordSaved(ended), { type: 'success' })
      onChange({ ...security, hasPassword: true })
    } catch (err) {
      const f = failureOf(err)
      if (f.code !== 'not_allowed' && f.code !== 'invalid') return reportFailure(err)
      const of = has && f.code === 'not_allowed' ? 'current' : 'new'
      flushSync(() => setRefused({ of, why: whyOf(f) }))
      formEl.querySelector<HTMLInputElement>(`[name=${of}Password]`)?.focus()
    }
  }

  const remove = async () => {
    try {
      onChange(await api.call('account.remove_password', {}))
      notify(text.settings.passwordRemoved, { type: 'success' })
    } catch (err) {
      reportFailure(err)
    }
  }

  const about = has ? text.settings.passwordSet : text.settings.passwordNotSet
  const label = has ? text.settings.changePassword : text.settings.savePassword
  return (
    <SettingRow
      title={text.settings.passwordTitle}
      hint={security.passwordLogin ? about : text.joins.passage([about, text.settings.passwordOffSite])}
    >
      {(tied) => (
        <span className="setting-actions">
          <Button {...tied} aria-label={label} onClick={() => setOpen(true)}>
            {label}
          </Button>
          {has && (security.passkeys.length > 0 || security.sso?.link) ? (
            <MoreMenu label={text.settings.morePassword}>
              <MenuItem danger onSelect={() => void remove()}>
                <AinaIcon name="trash-bin-minimalistic" />
                {text.settings.removePassword}
              </MenuItem>
            </MoreMenu>
          ) : null}
          <Dialog title={label} open={open} onOpenChange={setOpen} onClosed={() => setRefused(null)}>
            <Form onSubmit={save}>
              <input type="text" name="username" autoComplete="username" value={me?.username ?? ''} readOnly hidden />
              {has ? (
                <Field label={text.settings.currentPassword} error={refused?.of === 'current' ? refused.why : null}>
                  <Input name="currentPassword" type="password" autoComplete="current-password" required />
                </Field>
              ) : null}
              <Field
                label={text.settings.newPassword}
                hint={text.settings.newPasswordHint}
                error={refused?.of === 'new' ? refused.why : null}
              >
                <Input
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={10}
                  maxLength={256}
                  required
                />
              </Field>
              <Inline end>
                <DialogClose>{text.settings.cancel}</DialogClose>
                <Button type="submit" variant="primary">
                  {label}
                </Button>
              </Inline>
            </Form>
          </Dialog>
        </span>
      )}
    </SettingRow>
  )
}

function PasskeySection({ security, onChange }: { security: Security; onChange: (s: Security) => void }) {
  const [busy, setBusy] = useState(false)
  const id = useId()
  const support = security.rpId ? passkeySupport() : 'insecure'
  const [naming, setNaming] = useState<Passkey['id'] | null>(null)

  /** Back to the button whose menu asked for the name, which is there again only once this is drawn. */
  const endNaming = (passkeyId: string) => {
    flushSync(() => setNaming(null))
    document.getElementById(`${id}-${passkeyId}`)?.focus()
  }
  const rename = async (passkeyId: Passkey['id'], name: string) => {
    try {
      onChange(await api.call('account.rename_passkey', { passkeyId, name }))
      endNaming(passkeyId)
    } catch (err) {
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

  const remove = async (passkeyId: Passkey['id']) => {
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
    }
  }

  return (
    <Section
      title={text.settings.passkeyTitle}
      lead={text.settings.passkeyLead}
      action={
        support === 'ok' ? (
          <Button busy={busy} onClick={() => void add()}>
            {text.settings.addPasskey}
          </Button>
        ) : null
      }
    >
      {support === 'insecure' ? <Notice tone="warning">{text.settings.passkeyInsecure}</Notice> : null}
      {support === 'unsupported' ? <Notice tone="warning">{text.settings.passkeyUnsupported}</Notice> : null}
      {security.passkeys.length ? (
        <List label={text.settings.passkeyTitle}>
          {security.passkeys.map((p) =>
            naming === p.id ? (
              <li key={p.id} className="aina-item">
                <Form
                  className="setting-rename"
                  onSubmit={(form) => rename(p.id, String(form.get('name') ?? ''))}
                  onKeyDown={(e) => {
                    if (e.key !== 'Escape') return
                    // The dialog around it stays open.
                    e.preventDefault()
                    e.stopPropagation()
                    endNaming(p.id)
                  }}
                >
                  <Input
                    name="name"
                    aria-label={text.settings.passkeyName}
                    defaultValue={p.name}
                    maxLength={60}
                    autoComplete="off"
                    required
                    autoFocus
                  />
                  <Button onClick={() => endNaming(p.id)}>{text.settings.cancel}</Button>
                  <Button type="submit" variant="primary">
                    {text.settings.save}
                  </Button>
                </Form>
              </li>
            ) : (
              <ListItem
                key={p.id}
                icon={<AinaIcon name="fingerprint" />}
                title={p.name}
                meta={`${text.settings.passkeyCreated(absoluteTime(p.createdAt))} · ${
                  p.lastUsedAt ? text.settings.passkeyUsed(relativeTime(p.lastUsedAt)) : text.settings.passkeyNeverUsed
                }`}
                actions={
                  <MoreMenu id={`${id}-${p.id}`} label={text.settings.more(p.name)}>
                    <MenuItem onSelect={() => setNaming(p.id)}>
                      <AinaIcon name="pen" />
                      {text.settings.rename}
                    </MenuItem>
                    <MenuItem danger onSelect={() => void remove(p.id)}>
                      <AinaIcon name="trash-bin-minimalistic" />
                      {text.settings.remove}
                    </MenuItem>
                  </MoreMenu>
                }
              />
            ),
          )}
        </List>
      ) : support === 'ok' ? (
        <p className="settings-none">{text.settings.passkeyEmpty}</p>
      ) : null}
    </Section>
  )
}

/** The account's link to the identity service. Linking leaves for it and comes back to this section. */
function SsoRow({ sso, onChange }: { sso: NonNullable<Security['sso']>; onChange: (s: Security) => void }) {
  const [busy, setBusy] = useState(false)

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

  const { link: linked } = sso
  return (
    <SettingRow
      title={sso.name}
      hint={
        linked ? (
          <>
            {text.settings.ssoLinked(linked.label)} ·{' '}
            {linked.lastUsedAt
              ? text.settings.passkeyUsed(relativeTime(linked.lastUsedAt))
              : text.settings.passkeyNeverUsed}
            {linked.managed ? <span className="setting-more">{text.settings.ssoManaged(sso.name)}</span> : null}
          </>
        ) : (
          text.settings.ssoLead(sso.name)
        )
      }
    >
      {(tied) =>
        linked ? (
          <Button {...tied} aria-label={text.settings.unlinkSso} danger busy={busy} onClick={() => void unlink()}>
            {text.settings.unlinkSso}
          </Button>
        ) : (
          <Button {...tied} aria-label={text.settings.linkSso(sso.name)} busy={busy} onClick={() => void link()}>
            {text.settings.linkSso(sso.name)}
          </Button>
        )
      }
    </SettingRow>
  )
}

const phones = /iPhone|iPad|Android/
function DevicesSection() {
  const [logins, setLogins] = useState<Login[] | null>(null)
  const [busy, setBusy] = useState(false)
  const reading = useReading(useCallback(async () => setLogins((await api.call('account.list_logins', {})).logins), []))
  const during = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const logoutOthers = () =>
    during(async () => {
      const { ended } = await api.call('account.logout_others', {})
      notify(text.account.loggedOutOthers(ended), { type: 'success' })
      setLogins((l) => l?.filter((x) => x.current) ?? null)
    })
  const end = (login: Login) =>
    during(async () => {
      setLogins((await api.call('account.end_login', { loginId: login.id })).logins)
      notify(text.account.endedLogin(login.device), { type: 'success' })
    })
  return (
    <Section
      lead={text.account.devicesDescription}
      action={
        logins?.some((l) => !l.current) ? (
          <Button danger disabled={busy} onClick={() => void logoutOthers()}>
            {text.account.logoutOthers}
          </Button>
        ) : null
      }
    >
      {logins === null ? (
        <Reading of={reading} />
      ) : (
        <List label={text.settings.section.devices}>
          {logins.map((l) => (
            <ListItem
              key={l.id}
              icon={phones.test(l.device) ? <AinaIcon name="i-phone" /> : <AinaIcon name="monitor" />}
              title={
                <>
                  {l.device} {l.current ? <Badge tone="accent">{text.account.current}</Badge> : null}
                </>
              }
              meta={`${l.ip ?? text.account.unknownIp} · ${text.account.lastUsed(relativeTime(l.lastUsedAt))} · ${text.account.since(absoluteTime(l.createdAt))}`}
              actions={
                l.current ? null : (
                  <Button
                    variant="ghost"
                    aria-label={text.account.endLogin(l.device)}
                    disabled={busy}
                    onClick={() => void end(l)}
                  >
                    {text.account.end}
                  </Button>
                )
              }
            />
          ))}
        </List>
      )}
    </Section>
  )
}

/** The account's own security record: who changed how it logs in, and when. Read-only, for everyone. */
function SecurityLogSection() {
  const [events, setEvents] = useState<SecurityEvent[] | null>(null)
  const reading = useReading(
    useCallback(async () => setEvents((await api.call('account.security_log', {})).events), []),
  )
  return (
    <Section title={text.settings.logTitle} lead={text.settings.logLead}>
      {events === null ? (
        <Reading of={reading} />
      ) : events.length === 0 ? (
        <p className="settings-none">{text.settings.logEmpty}</p>
      ) : (
        <ol className="settings-log" aria-label={text.settings.logTitle}>
          {events.map((e) => (
            <li key={e.id} data-kind={e.kind}>
              <span>{text.settings.logWhat(e.kind, text.settings.logBy(e.by), e.label)}</span>
              <span className="aina-meta">
                <time dateTime={e.at}>{absoluteTime(e.at)}</time>
                {e.device || e.ip ? ` · ${text.settings.logFrom(e.device, e.ip)}` : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  )
}

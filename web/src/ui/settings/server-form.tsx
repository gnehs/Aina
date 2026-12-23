import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Input, Output } from '../../api/contract'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { text } from '../../text'

export type Listing = Output<'admin.server_settings'>
export type Setting = Listing['settings'][number]
export type SettingId = Setting['id']
type Warnings = Output<'admin.update_server_settings'>['warnings']
type Update = Input<'admin.update_server_settings'>

/** What a person entered and has not saved. Settings that are not in it are as the server has them. */
export type Edits = Readonly<Partial<Record<SettingId, string>>>

const t = text.server

export function useServerSettings() {
  const [listing, setListing] = useState<Listing | null>(null)
  useEffect(() => {
    api.call('admin.server_settings', {}).then(setListing, reportFailure)
  }, [])
  return [listing, setListing] as const
}

/**
 * Saving, with everything the server may answer: a value it does not take (shown at its field), or what
 * the change would do, to be agreed to first.
 */
export function useSaving(onSaved: (now: Listing) => void) {
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  const [asked, setAsked] = useState<{ readonly update: Update; readonly warnings: Warnings } | null>(null)

  /** Runs what may be refused for a value, and shows at which field. null when it failed. */
  const attempt = useCallback(async <T,>(work: () => Promise<T>): Promise<T | null> => {
    setBusy(true)
    setErrors({})
    setAsked(null)
    try {
      return await work()
    } catch (error) {
      const failure = failureOf(error)
      if (failure.code === 'invalid' && failure.issues.length) {
        setErrors(Object.fromEntries(failure.issues.map((i) => [String(i.path), i.message])))
      } else reportFailure(error)
      return null
    } finally {
      setBusy(false)
    }
  }, [])

  const save = async (update: Update): Promise<boolean> => {
    const answer = await attempt(() => api.call('admin.update_server_settings', update))
    if (!answer) return false
    if (!answer.now) {
      setAsked({ update, warnings: answer.warnings })
      return false
    }
    onSaved(answer.now)
    notify(t.saved, { type: 'success' })
    return true
  }

  return {
    busy,
    errors,
    asked,
    attempt,
    save,
    clear: (id: string) => setErrors(({ [id]: _, ...rest }) => rest),
    /** The same change again, now that the person has read what it does. */
    agree: () => (asked ? save({ ...asked.update, accept: asked.warnings.map((w) => w.id) }) : Promise.resolve(false)),
    disagree: () => setAsked(null),
  }
}
export type Saving = ReturnType<typeof useSaving>

/** Moves to the first field the server did not take, also when it is folded away. */
export function useFirstWrong(errors: Readonly<Record<string, string>>) {
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (!Object.keys(errors).length) return
    const field = form.current?.querySelector<HTMLElement>('[aria-invalid=true]')
    const folded = field?.closest('details')
    if (folded) folded.open = true
    field?.focus()
  }, [errors])
  return form
}

/** What is wrong with the settings as a whole: a stored value nobody can use, or one that cannot be read. */
export function Problems({ listing }: { listing: Listing }) {
  return listing.problems.map((p) => (
    <p key={p} className="notice-box warn">
      {p}
    </p>
  ))
}

/** What saving would do, before it is done. */
export function Confirm({ saving, onSaved }: { saving: Saving; onSaved: () => void }) {
  const id = useId()
  const box = useRef<HTMLElement>(null)
  const { asked } = saving
  useEffect(() => {
    if (asked) box.current?.focus()
  }, [asked])
  if (!asked) return null
  return (
    <section className="notice-box warn setting-confirm" ref={box} tabIndex={-1} aria-labelledby={id}>
      <strong id={id}>{t.confirmTitle}</strong>
      <ul>
        {asked.warnings.map((w) => (
          <li key={w.id}>{w.text}</li>
        ))}
      </ul>
      <div className="form-actions">
        <button
          type="button"
          className="button danger"
          disabled={saving.busy}
          onClick={() => void saving.agree().then((ok) => (ok ? onSaved() : undefined))}
        >
          {t.confirm}
        </button>
        <button type="button" className="button" disabled={saving.busy} onClick={saving.disagree}>
          {t.confirmCancel}
        </button>
      </div>
    </section>
  )
}

type FieldProps = {
  readonly item: Setting
  readonly value: string
  readonly onChange: (value: string | null) => void
  readonly saving: Saving
  /** Back to what it is without this page. */
  readonly onReset: () => void
  readonly onBlur?: (value: string) => void
  /** Shown below the field. */
  readonly children?: ReactNode
}

const plain = { autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } as const
const zones = Intl.supportedValuesOf('timeZone')

/** One setting: its name, where its value comes from, and the control its kind asks for. */
export function SettingField({ item, value, onChange, saving, onReset, onBlur, children }: FieldProps) {
  const id = useId()
  const error = saving.errors[item.id]
  const hint = [
    item.help,
    item.min !== null && item.max !== null ? `${t.range(item.min, item.max)}${item.unit ? ` ${item.unit}` : ''}` : null,
    item.kind === 'number' && item.from !== 'default' ? t.standard(item.standard) : null,
    item.kind === 'origins' ? t.onePerLine : null,
    item.applies,
  ].filter(Boolean)
  const shared = {
    id,
    name: item.id,
    'aria-describedby': `${id}-hint${error ? ` ${id}-error` : ''}`,
    'aria-invalid': error ? (true as const) : undefined,
  }
  const change = (next: string | null) => {
    if (error) saving.clear(item.id)
    onChange(next)
  }
  const isSwitch = item.kind === 'switch'
  const label = isSwitch ? (
    <label className="check-row">
      <input
        type="checkbox"
        {...shared}
        checked={value === 'on'}
        onChange={(e) => change(e.currentTarget.checked ? 'on' : 'off')}
      />
      <span>{item.label}</span>
    </label>
  ) : (
    <label className="field-label" htmlFor={id}>
      {item.label}
    </label>
  )
  return (
    <div className="field">
      <div className="setting-head">
        {label}
        <Source item={item} disabled={saving.busy} onReset={onReset} />
      </div>
      {isSwitch ? null : item.kind === 'secret' ? (
        <SecretControl item={item} value={value} onChange={change} shared={shared} />
      ) : item.kind === 'choice' ? (
        <select className="input select" {...shared} value={value} onChange={(e) => change(e.currentTarget.value)}>
          {item.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : item.kind === 'timezone' ? (
        <select className="input select" {...shared} value={value} onChange={(e) => change(e.currentTarget.value)}>
          <option value="">{t.timezoneOfServer}</option>
          {(value && !zones.includes(value) ? [value, ...zones] : zones).map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
      ) : item.kind === 'origins' ? (
        <textarea
          className="input setting-lines"
          {...shared}
          {...plain}
          rows={3}
          value={value.replaceAll(',', '\n')}
          onChange={(e) => change(e.currentTarget.value.replaceAll('\n', ','))}
        />
      ) : item.kind === 'number' ? (
        <span className="setting-number">
          <input
            className="input"
            {...shared}
            {...plain}
            inputMode="numeric"
            value={value}
            onChange={(e) => change(e.currentTarget.value)}
          />
          {item.unit}
        </span>
      ) : (
        <input
          className="input"
          {...shared}
          {...plain}
          {...(item.kind === 'url' ? { inputMode: 'url' as const } : {})}
          value={value}
          onChange={(e) => change(e.currentTarget.value)}
          onBlur={(e) => onBlur?.(e.currentTarget.value)}
        />
      )}
      {error ? (
        <small className="field-error" id={`${id}-error`}>
          {error}
        </small>
      ) : null}
      <small className="field-hint" id={`${id}-hint`}>
        {hint.join('。')}
      </small>
      {children}
    </div>
  )
}

/** Where the value comes from, and the way back when it was changed here. */
function Source({ item, disabled, onReset }: { item: Setting; disabled: boolean; onReset: () => void }) {
  if (item.from === 'default') return null
  if (item.from === 'env') return <small className="setting-source">{t.fromEnv(item.envName ?? '')}</small>
  if (item.from === 'unknown') return <small className="setting-source">{t.fromUnknown}</small>
  const { otherwise, otherwiseFrom } = item
  const back =
    otherwiseFrom === 'env' || otherwiseFrom === 'default' ? t.backTo[otherwiseFrom](otherwise) : t.backToUnknown
  return (
    <small className="setting-source">
      {t.fromHere}
      <button
        type="button"
        className="link-button"
        disabled={disabled}
        onClick={onReset}
        aria-label={t.backOf(back, item.label)}
      >
        {back}
      </button>
    </small>
  )
}

type SecretProps = Pick<FieldProps, 'item' | 'value' | 'onChange'> & { readonly shared: { readonly id: string } }

/** A secret is only ever said to be there: it can be replaced or taken away, never read. */
function SecretControl({ item, value, onChange, shared }: SecretProps) {
  const isSet = item.value !== ''
  const [replacing, setReplacing] = useState(false)
  const keep = () => {
    setReplacing(false)
    onChange(null)
  }
  // After saving, what was typed is the one that is set.
  useEffect(() => {
    if (value === item.value) setReplacing(false)
  }, [value, item.value])
  if (isSet && !replacing) {
    const none = value === ''
    return (
      <div className="setting-secret">
        <span {...shared} tabIndex={-1}>
          {none ? t.secretNoneNow : t.secretSet}
        </span>
        {none ? null : (
          <button type="button" className="button small" onClick={() => setReplacing(true)}>
            {t.secretReplace}
          </button>
        )}
        <button type="button" className="button small" onClick={none ? keep : () => onChange('')}>
          {none ? t.secretKeep : t.secretNone}
        </button>
      </div>
    )
  }
  return (
    <div className="setting-secret">
      <input
        className="input"
        type="password"
        {...shared}
        {...plain}
        required={replacing}
        value={value === item.value ? '' : value}
        onChange={(e) => onChange(replacing ? e.currentTarget.value : e.currentTarget.value || null)}
      />
      {replacing ? (
        <button type="button" className="button" onClick={keep}>
          {t.secretKeep}
        </button>
      ) : null}
    </div>
  )
}

/** Only what is not what the server has already. */
export const changed = (items: readonly Setting[], edits: Edits): Record<string, string> =>
  Object.fromEntries(
    Object.entries(edits).filter(([id, value]) => items.find((i) => i.id === id)?.value !== value),
  ) as Record<string, string>

type FormProps = {
  readonly title: string
  readonly lead?: string
  readonly items: readonly Setting[]
  readonly onSaved: (now: Listing) => void
  /** What belongs below a field, by setting. */
  readonly below?: Partial<Record<SettingId, ReactNode>>
  readonly onLeave?: (id: SettingId, value: string) => void
}

/** The settings of one page in one form: saved together, since some only make sense together. */
export function SettingsForm({ title, lead, items, onSaved, below, onLeave }: FormProps) {
  const id = useId()
  const [edits, setEdits] = useState<Edits>({})
  const saving = useSaving(onSaved)
  const form = useFirstWrong(saving.errors)
  const changes = changed(items, edits)
  const drop = () => setEdits({})
  const field = (item: Setting) => (
    <SettingField
      key={item.id}
      item={item}
      value={edits[item.id] ?? item.value}
      saving={saving}
      onChange={(value) =>
        setEdits(({ [item.id]: _, ...rest }) => (value === null ? rest : { ...rest, [item.id]: value }))
      }
      onReset={() =>
        void saving
          .save({ changes: { [item.id]: null } })
          .then((ok) => (ok ? setEdits(({ [item.id]: _, ...rest }) => rest) : undefined))
      }
      {...(onLeave ? { onBlur: (value: string) => onLeave(item.id, value) } : {})}
    >
      {below?.[item.id]}
    </SettingField>
  )
  const advanced = items.filter((i) => i.advanced)
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {lead ? <p className="lead">{lead}</p> : null}
      <form
        className="account-form"
        ref={form}
        aria-labelledby={`${id}-title`}
        onSubmit={(e) => {
          e.preventDefault()
          void saving.save({ changes }).then((ok) => (ok ? drop() : undefined))
        }}
      >
        {items.filter((i) => !i.advanced).map(field)}
        {advanced.length ? (
          <details className="setting-advanced">
            <summary>{t.advanced}</summary>
            <div>{advanced.map(field)}</div>
          </details>
        ) : null}
        <Confirm saving={saving} onSaved={drop} />
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={saving.busy || !Object.keys(changes).length}>
            {t.save}
          </button>
        </div>
      </form>
    </section>
  )
}

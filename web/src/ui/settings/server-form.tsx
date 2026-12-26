import { Button, ConfirmDialog, Notice, Select, Textarea, Input as TextInput } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Input, Output } from '../../api/contract'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { Fold, SettingRow, SwitchRow } from '../parts'
import { useUnsaved } from '../unsaved'
import { Section, useReading } from './parts'
import { TimeZonePicker } from './TimeZonePicker'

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
  const reading = useReading(useCallback(async () => setListing(await api.call('admin.server_settings', {})), []))
  return { listing, setListing, reading }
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
    /** What this page can tell by itself that the server would not take. */
    refuse: (wrong: Readonly<Record<string, string>>) => setErrors(wrong),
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
    <Notice key={p} tone="warning">
      {p}
    </Notice>
  ))
}

/** What saving would do, before it is done. */
export function Confirm({ saving, onSaved }: { saving: Saving; onSaved: () => void }) {
  const { asked } = saving
  // What stays on screen while the dialog fades out.
  const [last, setLast] = useState<Warnings>([])
  useEffect(() => {
    if (asked) setLast(asked.warnings)
  }, [asked])
  return (
    <ConfirmDialog
      open={asked !== null}
      onOpenChange={(open) => (open ? undefined : saving.disagree())}
      title={t.confirmTitle}
      description={(asked?.warnings ?? last).map((w) => (
        <span key={w.id} className="setting-warning">
          {w.text}
        </span>
      ))}
      confirm={t.confirm}
      danger
      onConfirm={() => void saving.agree().then((ok) => (ok ? onSaved() : undefined))}
    />
  )
}

/** What was changed and not saved, at the lower edge for as long as there is something. */
export function SaveBar({
  save,
  busy,
  kept = false,
  onDrop,
}: {
  save: string
  busy: boolean
  /** It is kept elsewhere for now, so nothing is lost by leaving. */
  kept?: boolean
  onDrop: () => void
}) {
  const [question] = useUnsaved(!kept)
  return (
    <div className="settings-save">
      {question}
      <p role="status">{t.unsaved}</p>
      <Button disabled={busy} onClick={onDrop}>
        {t.drop}
      </Button>
      <Button type="submit" variant="primary" busy={busy}>
        {save}
      </Button>
    </div>
  )
}

type FieldProps = {
  readonly item: Setting
  readonly value: string
  readonly onChange: (value: string | null) => void
  readonly saving: Saving
  /** Back to what it is without this page. */
  readonly onReset: () => void
  /** A switch counts at once. Without this it waits with the rest of its form. */
  readonly onSwitch?: (value: string) => Promise<unknown>
  readonly onBlur?: (value: string) => void
  /** Shown below the setting. */
  readonly children?: ReactNode
}

const plain = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } as const

/** One setting: its name, where its value comes from, and the control its kind asks for. */
export function SettingField({ item, value, onChange, saving, onReset, onSwitch, onBlur, children }: FieldProps) {
  const error = saving.errors[item.id]
  const says = t.hints(
    [item.help, item.kind === 'origins' ? t.onePerLine : null, item.applies].flatMap((said) => said || []),
  )
  const hint =
    says || item.from !== 'default' ? (
      <>
        {says}
        <Source item={item} disabled={saving.busy} onReset={onReset} />
      </>
    ) : null
  const change = (next: string | null) => {
    if (error) saving.clear(item.id)
    onChange(next)
  }
  if (item.kind === 'switch')
    return (
      <>
        <SwitchRow
          title={item.label}
          hint={hint}
          checked={value === 'on'}
          disabled={saving.busy}
          onChange={(on) => (onSwitch ?? change)(on ? 'on' : 'off')}
        />
        {children}
      </>
    )
  return (
    <>
      <SettingRow title={item.label} hint={hint}>
        {(tied) => {
          const shared: Shared = {
            ...tied,
            name: item.id,
            'aria-invalid': error ? (true as const) : undefined,
            'aria-errormessage': error ? `${tied.id}-error` : undefined,
          }
          return (
            <div className="setting-control" data-kind={item.kind}>
              <Control item={item} value={value} onChange={change} shared={shared} {...(onBlur ? { onBlur } : {})} />
              {error ? (
                <p className="aina-error" id={`${tied.id}-error`}>
                  {error}
                </p>
              ) : null}
            </div>
          )
        }}
      </SettingRow>
      {children}
    </>
  )
}

type Shared = {
  readonly id: string
  readonly name: string
  readonly 'aria-describedby': string | undefined
  readonly 'aria-invalid': true | undefined
  readonly 'aria-errormessage': string | undefined
}
type ControlProps = Pick<FieldProps, 'item' | 'value' | 'onChange' | 'onBlur'> & { readonly shared: Shared }

function Control({ item, value, onChange, onBlur, shared }: ControlProps) {
  switch (item.kind) {
    case 'secret':
      return <SecretControl item={item} value={value} onChange={onChange} shared={shared} />
    case 'choice':
      return (
        <Select {...shared} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
          {item.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      )
    case 'timezone':
      return <TimeZonePicker tied={shared} value={value} none={t.timezoneOfServer} onChange={onChange} />
    case 'origins':
      return (
        <Textarea
          {...shared}
          {...plain}
          autoComplete="off"
          rows={2}
          value={value.replaceAll(',', '\n')}
          onChange={(e) => onChange(e.currentTarget.value.replaceAll('\n', ','))}
        />
      )
    case 'number':
      return isSize(item) ? (
        <SizeControl label={item.label} value={value} onChange={onChange} shared={shared} />
      ) : (
        <span className="setting-number">
          <TextInput
            {...shared}
            {...plain}
            autoComplete="off"
            inputMode="numeric"
            value={value}
            onChange={(e) => onChange(e.currentTarget.value)}
          />
          {item.unit}
        </span>
      )
    default:
      return (
        <TextInput
          {...shared}
          {...plain}
          autoComplete="off"
          {...(item.kind === 'url' ? { inputMode: 'url' as const } : {})}
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
          onBlur={(e) => onBlur?.(e.currentTarget.value)}
        />
      )
  }
}

/** The server keeps sizes in whole megabytes, which nobody thinks in once there are thousands of them. */
const isSize = (item: Setting) => item.unit === 'MB'
type Size = { readonly written: string; readonly unit: 'MB' | 'GB' }
const sizeOf = (mb: string): Size => {
  const gb = Number(mb) / 1024
  return gb >= 1 && Number(gb.toFixed(2)) === gb ? { written: String(gb), unit: 'GB' } : { written: mb, unit: 'MB' }
}
/** As the server keeps it. What is no number stays as it was typed, for the form to refuse. */
const mbOf = ({ written, unit }: Size): string => {
  const n = Number(written)
  return written.trim() && Number.isFinite(n) ? String(Math.round(unit === 'GB' ? n * 1024 : n)) : written
}
const sayMb = (mb: number) => {
  const { written, unit } = sizeOf(String(mb))
  return `${written} ${unit}`
}

function SizeControl({
  label,
  value,
  onChange,
  shared,
}: Pick<ControlProps, 'value' | 'onChange' | 'shared'> & { label: string }) {
  const [entered, setEntered] = useState(() => sizeOf(value))
  // The server's own value is back after a reset, or after what was entered was dropped.
  const size = mbOf(entered) === value ? entered : sizeOf(value)
  const enter = (next: Size) => {
    setEntered(next)
    onChange(mbOf(next))
  }
  return (
    <span className="setting-number">
      <TextInput
        {...shared}
        {...plain}
        autoComplete="off"
        inputMode="decimal"
        value={size.written}
        onChange={(e) => enter({ ...size, written: e.currentTarget.value })}
      />
      <Select
        aria-label={t.unitOf(label)}
        value={size.unit}
        onChange={(e) => enter({ ...size, unit: e.currentTarget.value === 'GB' ? 'GB' : 'MB' })}
      >
        <option value="MB">MB</option>
        <option value="GB">GB</option>
      </Select>
    </span>
  )
}

/** Where the value comes from, and the way back when it was changed here. */
function Source({ item, disabled, onReset }: { item: Setting; disabled: boolean; onReset: () => void }) {
  if (item.from === 'default') return null
  if (item.from === 'env')
    return (
      <span className="setting-source">
        {t.fromEnv(item.envName ?? '')}
        {item.kind === 'number' ? <span>{t.standard(item.standard)}</span> : null}
      </span>
    )
  if (item.from === 'unknown') return <span className="setting-source">{t.fromUnknown}</span>
  const { otherwise, otherwiseFrom } = item
  const back =
    otherwiseFrom === 'env' || otherwiseFrom === 'default' ? t.backTo[otherwiseFrom](otherwise) : t.backToUnknown
  return (
    <span className="setting-source">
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
    </span>
  )
}

/** A secret is only ever said to be there: it can be replaced or taken away, never read. */
function SecretControl({ item, value, onChange, shared }: ControlProps) {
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
        <output {...shared} tabIndex={-1}>
          {none ? t.secretNoneNow : t.secretSet}
        </output>
        {none ? null : <Button onClick={() => setReplacing(true)}>{t.secretReplace}</Button>}
        <Button variant="ghost" onClick={none ? keep : () => onChange('')}>
          {none ? t.secretKeep : t.secretNone}
        </Button>
      </div>
    )
  }
  return (
    <div className="setting-secret">
      <TextInput
        type="password"
        {...shared}
        {...plain}
        {...noAutofill}
        autoComplete="new-password"
        required={replacing}
        value={value === item.value ? '' : value}
        onChange={(e) => onChange(replacing ? e.currentTarget.value : e.currentTarget.value || null)}
      />
      {replacing ? (
        <Button variant="ghost" onClick={keep}>
          {t.secretKeep}
        </Button>
      ) : null}
    </div>
  )
}

/** Only what is not what the server has already. */
export const changed = (items: readonly Setting[], edits: Edits): Record<string, string> =>
  Object.fromEntries(
    Object.entries(edits).filter(([id, value]) => items.find((i) => i.id === id)?.value !== value),
  ) as Record<string, string>

/** Sizes the server would refuse, said in the units they are entered in. */
const wrongSizes = (items: readonly Setting[], changes: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    items.flatMap((item) => {
      const value = changes[item.id]
      const { min, max } = item
      if (value === undefined || !isSize(item) || min === null || max === null) return []
      const fits = /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max
      return fits ? [] : [[item.id, t.sizeWrong(sayMb(min), sayMb(max))]]
    }),
  )

type FormProps = {
  /** What the form is, said above it, or only to who cannot see that it is all there is on its page. */
  readonly title: string
  readonly alone?: boolean
  readonly items: readonly Setting[]
  readonly onSaved: (now: Listing) => void
  /** What belongs below a field, by setting. */
  readonly below?: Partial<Record<SettingId, ReactNode>>
  readonly onLeave?: (id: SettingId, value: string) => void
}

/** The settings of one page in one form: saved together, since some only make sense together. */
export function SettingsForm({ title, alone = false, items, onSaved, below, onLeave }: FormProps) {
  const [edits, setEdits] = useState<Edits>({})
  const saving = useSaving(onSaved)
  const form = useFirstWrong(saving.errors)
  const changes = changed(items, edits)
  const drop = () => {
    saving.refuse({})
    setEdits({})
  }
  const forget = (id: SettingId) => setEdits(({ [id]: _, ...rest }) => rest)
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
        void saving.save({ changes: { [item.id]: null } }).then((ok) => (ok ? forget(item.id) : undefined))
      }
      onSwitch={(value) => saving.save({ changes: { [item.id]: value } })}
      {...(onLeave ? { onBlur: (value: string) => onLeave(item.id, value) } : {})}
    >
      {below?.[item.id]}
    </SettingField>
  )
  const advanced = items.filter((i) => i.advanced)
  return (
    <Section {...(alone ? { label: title } : { title })}>
      <form
        ref={form}
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault()
          const wrong = wrongSizes(items, changes)
          if (Object.keys(wrong).length) saving.refuse(wrong)
          else void saving.save({ changes }).then((ok) => (ok ? drop() : undefined))
        }}
      >
        {items.filter((i) => !i.advanced).map(field)}
        {advanced.length ? <Fold title={t.advanced}>{advanced.map(field)}</Fold> : null}
        <Confirm saving={saving} onSaved={drop} />
        {Object.keys(changes).length ? <SaveBar save={t.save} busy={saving.busy} onDrop={drop} /> : null}
      </form>
    </Section>
  )
}

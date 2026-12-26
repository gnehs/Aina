import { AinaIcon, Button, Checkbox, IconButton, RadioGroup } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import '../../styles/passwords.css'
import { text } from '../../text'
import { absoluteTime } from '../format'
import { sitesOf, useFields } from './fields'
import {
  asKind,
  blankRow,
  type FieldKind,
  hardToHide,
  type Item,
  type ItemValues,
  type Kind,
  maxFields,
  type Row,
  refillFor,
  rowsOf,
  rowsSent,
  sentField,
  storedOf,
  type TemplateName,
} from './item'
import { FormButtons, Problem } from './parts'

const t = text.secrets

/** Where services want a key, by the names people know. */
const places = {
  bearer: { header: 'Authorization', prefix: 'Bearer ' },
  key: { header: 'X-API-Key', prefix: '' },
} as const
type Place = keyof typeof places | 'custom'
const placeOf = (s: { header: string; prefix: string }): Place =>
  (['bearer', 'key'] as const).find(
    (p) => places[p].header.toLowerCase() === s.header.toLowerCase() && places[p].prefix === s.prefix,
  ) ?? 'custom'

/** The keyboard a phone brings up for a field that still has the name it began with. */
const keyboards: Partial<Record<TemplateName, 'tel' | 'email'>> = { phone: 'tel', email: 'email' }
const keyboardOf = (name: string) =>
  (Object.entries(keyboards) as [TemplateName, 'tel' | 'email'][]).find(([at]) => t.templates[at] === name)?.[1]

/** A dialog looks for the attribute to give its first focus to, and React's `autoFocus` leaves none. */
const marked = (input: HTMLInputElement | null) => input?.setAttribute('autofocus', '')

/**
 * A new item or a stored one. What is hidden never comes back: left empty, it stays, unless it could then go
 * somewhere it could not before.
 */
export function ItemForm({
  kind,
  item,
  asked,
  site,
  save = t.save,
  focus = true,
  onSave,
  onClose,
  onDirty,
  chosen = false,
  first,
  children,
}: {
  kind: Kind
  item: Item | null
  /** The fields it begins with, where they are not those of the kind: what an app asks for. */
  asked?: readonly Row[]
  /** Filled in where the site is already known. */
  site?: string
  save?: string
  focus?: boolean
  onSave: (values: ItemValues) => Promise<void>
  onClose?: () => void
  /** Told whether anything here differs from what the form began with. */
  onDirty?: (dirty: boolean) => void
  /** Whether something in `first` differs from how it began. */
  chosen?: boolean
  /** Asked before the name. */
  first?: ReactNode
  /** More to choose before saving. */
  children?: ReactNode
}) {
  const isKey = kind === 'key'
  const [name, setName] = useState(item?.name ?? '')
  const [rows, setRows] = useState<readonly Row[]>(() => (asked ? [...asked] : rowsOf(kind, item, t.templates)))
  const [anywhere, setAnywhere] = useState(item ? item.sites === null : kind === 'identity' && !site)
  const [sites, setSites] = useState(item?.sites?.join(', ') ?? site ?? '')
  const [agents, setAgents] = useState(item?.agents ?? true)
  const [agreed, setAgreed] = useState(item?.agreed ?? [])
  const [place, setPlace] = useState<Place>(() =>
    item?.header != null ? placeOf({ header: item.header, prefix: item.prefix ?? '' }) : 'bearer',
  )
  const [header, setHeader] = useState(item?.header ?? '')
  const [prefix, setPrefix] = useState(item?.prefix ?? '')
  const filled = JSON.stringify([name, rows, anywhere, sites, agents, agreed, place, header, prefix])
  const [began] = useState(filled)
  const dirty = chosen || filled !== began
  // Before the next key or press is looked at, which may be the Escape right after the last letter.
  useLayoutEffect(() => onDirty?.(dirty), [dirty, onDirty])
  const added = useRef(0)
  /** The rows in the order they were sent, which is how the server says which one is wrong. */
  const sent = useRef<readonly string[]>([])

  const goes = place === 'custom' ? { header: header.trim(), prefix } : places[place]
  const listed = isKey || !anywhere
  const refill = refillFor(item, {
    sites: listed ? sitesOf(sites) : null,
    ...(isKey ? goes : { header: '', prefix: '' }),
  })

  const fields = useFields(
    () => {
      const going = rowsSent(rows, item)
      sent.current = going.map((row) => row.key)
      return onSave({
        ...(item ? { secretId: item.id, agreed: agreed.map((a) => a.origin) } : {}),
        kind,
        name: name.trim(),
        sites: listed ? sitesOf(sites) : null,
        agents,
        fields: going.map(sentField),
        ...(isKey ? goes : {}),
      })
    },
    (path) => {
      const [first = '', index, what] = path.split('.')
      return first === 'fields' && index !== undefined ? `fields.${sent.current[Number(index)]}.${what}` : first
    },
  )
  const { id } = fields
  const change = (key: string, to: (row: Row) => Row) => setRows((all) => all.map((r) => (r.key === key ? to(r) : r)))
  const add = () => {
    added.current += 1
    const key = `n${added.current}`
    setRows((all) => [...all, blankRow(key)])
    requestAnimationFrame(() => document.getElementById(`${id}-fields.${key}.name`)?.focus())
  }
  const addButton = useRef<HTMLButtonElement>(null)
  const removeRow = (key: string) => {
    setRows((all) => all.filter((r) => r.key !== key))
    // The button that was pressed is gone with its field.
    addButton.current?.focus()
  }

  return (
    <form className="secret-form" aria-label={t.kinds[kind]} onSubmit={fields.submit} autoComplete="off">
      {first}
      <div className="aina-field">
        <label className="aina-label" htmlFor={`${id}-name`}>
          {t.name}
        </label>
        <input
          className="aina-input"
          required
          maxLength={64}
          {...noAutofill}
          // biome-ignore lint/a11y/noAutofocus: only when the person just asked for this form
          autoFocus={focus}
          ref={focus ? marked : undefined}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          placeholder={t.namePlaceholder[kind]}
          {...fields.field('name')}
        />
        <Problem of={fields.wrong('name')} />
      </div>

      <fieldset className="secret-fields">
        <legend className="aina-label">{t.fields}</legend>
        <p className="aina-hint">{t.fieldsHint}</p>
        {item?.refill ? <p className="secret-note">{t.refill}</p> : null}
        {rows.map((row) => (
          <FieldRow
            key={row.key}
            row={row}
            item={item}
            fields={fields}
            refill={refill}
            onChange={(to) => change(row.key, to)}
            onRemove={() => removeRow(row.key)}
          />
        ))}
        <Problem of={fields.wrong('fields')} />
        {rows.length < maxFields ? (
          <div>
            <Button ref={addButton} small onClick={add}>
              <AinaIcon name="add-circle" />
              {t.addField}
            </Button>
          </div>
        ) : null}
      </fieldset>

      {isKey ? null : (
        <RadioGroup<'listed' | 'anywhere'>
          label={t.where}
          value={anywhere ? 'anywhere' : 'listed'}
          onChange={(v) => setAnywhere(v === 'anywhere')}
          options={[
            { value: 'listed', label: t.listed },
            { value: 'anywhere', label: t.anywhere, hint: t.anywhereHint },
          ]}
        />
      )}
      {listed ? (
        <div className="aina-field">
          <label className="aina-label" htmlFor={`${id}-sites`}>
            {t.sites}
          </label>
          <input
            className="aina-input"
            required
            {...noAutofill}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            value={sites}
            onChange={(e) => setSites(e.currentTarget.value)}
            placeholder="www.example.com"
            {...fields.field('sites', true)}
          />
          <small className="aina-hint" id={`${id}-sites-hint`}>
            {t.sitesHint}
          </small>
          <Problem of={fields.wrong('sites')} />
        </div>
      ) : null}
      {anywhere && !isKey && agreed.length ? (
        <div className="aina-field">
          <span className="aina-label" id={`${id}-agreed`}>
            {t.agreed}
          </span>
          <ul className="secret-agreed" aria-labelledby={`${id}-agreed`}>
            {agreed.map((a) => (
              <li key={a.origin}>
                <span>
                  {a.origin}
                  <small>{text.joins.details([a.by, absoluteTime(a.at)].filter(Boolean))}</small>
                </span>
                <Button
                  small
                  variant="ghost"
                  aria-label={t.removeAgreed(a.origin)}
                  onClick={() => setAgreed((all) => all.filter((x) => x.origin !== a.origin))}
                >
                  {t.remove}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {isKey ? (
        <>
          <div className="aina-field">
            <label className="aina-label" htmlFor={`${id}-place`}>
              {t.place}
            </label>
            <select
              className="aina-input aina-select"
              id={`${id}-place`}
              value={place}
              onChange={(e) => {
                const v = e.currentTarget.value
                setPlace(v === 'bearer' || v === 'key' ? v : 'custom')
              }}
            >
              {(['bearer', 'key', 'custom'] as const).map((p) => (
                <option key={p} value={p}>
                  {t.places[p]}
                </option>
              ))}
            </select>
          </div>
          {place === 'custom' ? (
            <div className="secret-header">
              <input
                className="aina-input mono"
                required
                maxLength={100}
                aria-label={t.header}
                placeholder={t.header}
                {...noAutofill}
                value={header}
                onChange={(e) => setHeader(e.currentTarget.value)}
                {...fields.field('header')}
              />
              <input
                className="aina-input mono"
                maxLength={50}
                aria-label={t.prefix}
                placeholder={t.prefix}
                {...noAutofill}
                value={prefix}
                onChange={(e) => setPrefix(e.currentTarget.value)}
                {...fields.field('prefix')}
              />
              <Problem of={fields.wrong('header')} />
              <Problem of={fields.wrong('prefix')} />
            </div>
          ) : null}
          <p className="secrets-about">{t.risk}</p>
        </>
      ) : null}

      <Checkbox checked={agents} onChange={(e) => setAgents(e.currentTarget.checked)}>
        {t.agents}
      </Checkbox>
      {children}
      <FormButtons busy={fields.busy} save={save} {...(onClose ? { onClose } : {})} />
    </form>
  )
}

/** One field: what it is called, who reads it, what it holds. */
function FieldRow({
  row,
  item,
  fields,
  refill,
  onChange,
  onRemove,
}: {
  row: Row
  item: Item | null
  fields: ReturnType<typeof useFields>
  refill: 'sites' | 'header' | null
  onChange: (to: (row: Row) => Row) => void
  onRemove: () => void
}) {
  const isKey = row.role === 'key'
  const stored = storedOf(item, row)
  const hidden = row.kind === 'hidden'
  const called = row.name.trim()
  // What is stored as hidden has to be typed to go anywhere else, or to be read.
  const again = stored?.kind === 'hidden' && (hidden ? refill : 'text')
  const weak = hidden && hardToHide(row.value)
  const at = (what: string) => `fields.${row.key}.${what}`
  const keyboard = keyboardOf(called)
  const notes = [
    again ? { id: `${fields.id}-${row.key}-again`, words: t.again[again] } : null,
    weak ? { id: `${fields.id}-${row.key}-weak`, words: t.weak } : null,
  ].filter((n) => n !== null)
  const value = fields.field(at('value'))
  return (
    <div className="secret-field" data-field={called}>
      <div className="secret-field-head">
        <input
          className="aina-input secret-field-name"
          aria-label={t.fieldName}
          placeholder={t.fieldName}
          required={row.value !== ''}
          maxLength={64}
          {...noAutofill}
          value={row.name}
          onChange={(e) => {
            const { value } = e.currentTarget
            onChange((r) => ({ ...r, name: value }))
          }}
          {...fields.field(at('name'))}
        />
        <select
          className="aina-input aina-select secret-field-kind"
          aria-label={t.kindOf(called)}
          disabled={isKey}
          value={row.kind}
          onChange={(e) => {
            const kind: FieldKind = e.currentTarget.value === 'text' ? 'text' : 'hidden'
            onChange((r) => asKind(r, kind, item))
          }}
          {...fields.field(at('kind'))}
        >
          <option value="text">{t.fieldKinds.text}</option>
          <option value="hidden">{t.fieldKinds.hidden}</option>
        </select>
      </div>
      <div className="secret-field-content">
        <input
          className={hidden ? 'aina-input mono' : 'aina-input'}
          type={hidden ? 'password' : 'text'}
          aria-label={t.contentOf(called)}
          // It is kept in the password manager, not filled in by the browser's own: nor is it the login to Aina.
          {...noAutofill}
          autoComplete={hidden ? 'new-password' : 'off'}
          autoCapitalize={hidden || row.role === 'username' ? 'none' : undefined}
          autoCorrect="off"
          spellCheck={false}
          inputMode={hidden ? undefined : keyboard}
          required={(isKey && !stored) || Boolean(again)}
          minLength={isKey ? 8 : undefined}
          maxLength={isKey ? 8_000 : 1_000}
          placeholder={again ? t.fillAgain : stored && hidden ? t.kept : undefined}
          value={row.value}
          onChange={(e) => {
            const { value } = e.currentTarget
            onChange((r) => ({ ...r, value }))
          }}
          {...value}
          aria-describedby={
            [value['aria-describedby'], ...notes.map((n) => n.id)].filter(Boolean).join(' ') || undefined
          }
        />
        {isKey ? null : (
          <IconButton label={t.removeField(called)} title={t.removeField(called)} onClick={onRemove}>
            <AinaIcon name="trash-bin-minimalistic" />
          </IconButton>
        )}
      </div>
      {notes.map((n) => (
        <p key={n.id} id={n.id} className="secret-note">
          {n.words}
        </p>
      ))}
      <Problem of={fields.wrong(at('name'))} />
      <Problem of={fields.wrong(at('kind'))} />
      <Problem of={fields.wrong(at('value'))} />
    </div>
  )
}

import { useState } from 'react'
import type { Input, Output } from '../../api/contract'
import { text } from '../../text'
import { sitesOf, useFields } from './fields'
import { FormButtons, NameField, Problem, SitesField } from './parts'

export type Key = Extract<Output<'secrets.mine'>['secrets'][number], { kind: 'key' }>
export type KeyValues = Input<'secrets.save_mine'>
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

export function KeyForm({
  secret,
  focus = true,
  onSave,
  onClose,
}: {
  secret: Key | null
  focus?: boolean
  onSave: (values: KeyValues) => Promise<void>
  onClose: () => void
}) {
  const [place, setPlace] = useState<Place>(secret ? placeOf(secret) : 'bearer')
  const fields = useFields((form) => {
    const said = (name: string) => String(form.get(name) ?? '')
    const value = said('value')
    return onSave({
      ...(secret ? { secretId: secret.id } : {}),
      name: said('name').trim(),
      sites: sitesOf(said('sites')),
      ...(place === 'custom' ? { header: said('header').trim(), prefix: said('prefix') } : places[place]),
      ...(value ? { value } : {}),
    })
  })
  const { id } = fields
  return (
    <form className="secret-form" aria-label={t.kinds.key} onSubmit={fields.submit} autoComplete="off">
      <NameField fields={fields} name={secret?.name} focus={focus} placeholder={t.namePlaceholder} />
      <div className="aina-field">
        <label className="aina-label" htmlFor={`${id}-value`}>
          {t.value}
        </label>
        <input
          className="aina-input mono"
          type="password"
          required={!secret?.readable}
          minLength={8}
          maxLength={8_000}
          // A password manager would take it for the reader's login to Aina.
          autoComplete="new-password"
          placeholder={secret?.readable ? t.valueKept : undefined}
          {...fields.field('value')}
        />
        <Problem of={fields.wrong('value')} />
      </div>
      <SitesField fields={fields} sites={secret?.sites.join(', ')} hint={t.sitesHint} />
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
            autoComplete="off"
            defaultValue={secret?.header}
            {...fields.field('header')}
          />
          <input
            className="aina-input mono"
            maxLength={50}
            aria-label={t.prefix}
            placeholder={t.prefix}
            autoComplete="off"
            defaultValue={secret?.prefix}
            {...fields.field('prefix')}
          />
          <Problem of={fields.wrong('header')} />
          <Problem of={fields.wrong('prefix')} />
        </div>
      ) : null}
      <p className="secrets-about">{t.risk}</p>
      <FormButtons busy={fields.busy} save={t.save} onClose={onClose} />
    </form>
  )
}

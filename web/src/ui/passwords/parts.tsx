import { Button } from '@aina/ui'
import { text } from '../../text'
import type { useFields } from './fields'

const t = text.secrets
type Fields = ReturnType<typeof useFields>

export function Problem({ of }: { of: ReturnType<Fields['wrong']> }) {
  return of ? (
    <small className="aina-error" id={of.id} role="alert">
      {of.message}
    </small>
  ) : null
}

/** What both kinds are called by. */
export function NameField({
  fields,
  name,
  focus,
  placeholder,
}: {
  fields: Fields
  name: string | undefined
  focus: boolean
  placeholder: string
}) {
  return (
    <div className="aina-field">
      <label className="aina-label" htmlFor={`${fields.id}-name`}>
        {t.name}
      </label>
      <input
        className="aina-input"
        required
        maxLength={64}
        autoComplete="off"
        // biome-ignore lint/a11y/noAutofocus: only when the person just asked for this form
        autoFocus={focus}
        defaultValue={name}
        placeholder={placeholder}
        {...fields.field('name')}
      />
      <Problem of={fields.wrong('name')} />
    </div>
  )
}

export function SitesField({ fields, sites, hint }: { fields: Fields; sites: string | undefined; hint: string }) {
  return (
    <div className="aina-field">
      <label className="aina-label" htmlFor={`${fields.id}-sites`}>
        {t.sites}
      </label>
      <input
        className="aina-input"
        required
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        defaultValue={sites}
        placeholder="www.example.com"
        {...fields.field('sites', true)}
      />
      <small className="aina-hint" id={`${fields.id}-sites-hint`}>
        {hint}
      </small>
      <Problem of={fields.wrong('sites')} />
    </div>
  )
}

export function FormButtons({ busy, save, onClose }: { busy: boolean; save: string; onClose?: () => void }) {
  return (
    <div className="form-actions">
      <Button type="submit" small variant="primary" disabled={busy}>
        {save}
      </Button>
      {onClose ? (
        <Button small variant="ghost" onClick={onClose}>
          {t.cancel}
        </Button>
      ) : null}
    </div>
  )
}

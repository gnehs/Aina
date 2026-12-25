import type { ReactNode } from 'react'
import '../../styles/passwords.css'
import type { Input, Output } from '../../api/contract'
import { text } from '../../text'
import { sitesOf, useFields } from './fields'
import { FormButtons, NameField, Problem, SitesField } from './parts'

export type Login = Extract<Output<'secrets.mine'>['secrets'][number], { kind: 'login' }>
export type LoginValues = Input<'secrets.save_my_login'>
const t = text.secrets

/** A username and a password for another site. The password never comes back: left empty, it stays. */
export function LoginForm({
  secret,
  sites,
  save = t.save,
  focus = true,
  onSave,
  onClose,
  children,
}: {
  secret: Login | null
  /** Filled in where the site is already known. */
  sites?: string
  save?: string
  focus?: boolean
  onSave: (values: LoginValues) => Promise<void>
  onClose?: () => void
  /** More to choose before saving. */
  children?: ReactNode
}) {
  const fields = useFields((form) => {
    const said = (name: string) => String(form.get(name) ?? '')
    // Not trimmed: a space may be part of it.
    const password = said('password')
    return onSave({
      ...(secret ? { secretId: secret.id } : {}),
      name: said('name').trim(),
      sites: sitesOf(said('sites')),
      username: said('username'),
      ...(password ? { password } : {}),
    })
  })
  return (
    <form className="secret-form" aria-label={t.kinds.login} onSubmit={fields.submit} autoComplete="off">
      <NameField fields={fields} name={secret?.name} focus={focus} placeholder={t.loginNamePlaceholder} />
      <div className="aina-field">
        <label className="aina-label" htmlFor={`${fields.id}-username`}>
          {t.username}
        </label>
        <input
          className="aina-input"
          required
          maxLength={300}
          // Another site's: what the browser has for Aina does not belong here.
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          defaultValue={secret?.username ?? undefined}
          {...fields.field('username')}
        />
        <Problem of={fields.wrong('username')} />
      </div>
      <div className="aina-field">
        <label className="aina-label" htmlFor={`${fields.id}-password`}>
          {t.password}
        </label>
        <input
          className="aina-input mono"
          type="password"
          required={!secret?.readable}
          minLength={6}
          maxLength={1_000}
          // A password manager would take it for the reader's login to Aina.
          autoComplete="new-password"
          placeholder={secret?.readable ? t.valueKept : undefined}
          {...fields.field('password')}
        />
        <Problem of={fields.wrong('password')} />
      </div>
      <SitesField fields={fields} sites={sites ?? secret?.sites.join(', ')} hint={t.loginSitesHint} />
      {children}
      <FormButtons busy={fields.busy} save={save} {...(onClose ? { onClose } : {})} />
    </form>
  )
}

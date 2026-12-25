/** Which login an app signs in with at one address (docs/decisions/65). */
import { Button } from '@aina/ui'
import { type FormEvent, useId, useState } from 'react'
import { api } from '../../../api/client'
import { reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { LoginForm, type LoginValues } from '../../passwords/LoginForm'
import type { Act } from './Connections'
import { Stale } from './Moved'
import type { AppStore, Connection } from './store'

const t = text.app.connect
const l = t.login

export function Login({
  store,
  connection: c,
  login,
  owner,
  busy,
  act,
  host,
}: {
  store: AppStore
  connection: Connection
  login: NonNullable<Connection['login']>
  owner: boolean
  busy: boolean
  act: Act
  host: string
}) {
  const id = useId()
  const [replacing, setReplacing] = useState(false)
  /** null: whichever there is something to show of, the form when there is nothing to choose. */
  const [adding, setAdding] = useState<boolean | null>(null)
  const [where, setWhere] = useState<'project' | 'mine'>('project')
  const shared = login.of === 'project'
  const set = login.state === 'set'
  if (shared && !owner) return <p>{set ? l.set.shared : l.none}</p>

  const target = { projectId: store.projectId, nodeId: store.nodeId, name: c.name }
  const done = () => {
    setReplacing(false)
    setAdding(null)
  }
  const choose = (secretId: (typeof login.choices)[number]['id']) =>
    act(() => api.call('apps.set_connection_login', { ...target, detail: c.detail, secretId }))
  const remove =
    login.state === 'none' ? null : (
      <Button
        small
        variant="ghost"
        disabled={busy}
        aria-label={text.joins.labelled(t.remove, t.called(host, c.name))}
        onClick={() =>
          void act(() =>
            api.call('apps.remove_connection_login', { ...target, whose: shared ? 'shared' : 'mine' }),
          ).then(done, reportFailure)
        }
      >
        {t.remove}
      </Button>
    )

  const chosen = login.choices.find((o) => o.id === login.chosen)
  const said = set ? (
    <>
      <p>{shared ? l.set.shared : l.set.yours}</p>
      {chosen ? (
        <p className="app-login-chosen">
          <strong>{chosen.name}</strong>
          {chosen.username !== null ? <span className="app-version-meta">{chosen.username}</span> : null}
        </p>
      ) : null}
    </>
  ) : null
  // Only the owner opens an address, and choosing does.
  const waits = !owner && c.reach !== 'open'
  if ((set && !replacing) || waits) {
    return (
      <>
        {said}
        {waits ? <p>{c.reach === 'closed' ? t.ownerClosed : l.notYet}</p> : null}
        <div className="app-actions">
          {set && !waits ? (
            <Button
              small
              aria-label={text.joins.labelled(l.replace, t.called(host, c.name))}
              onClick={() => setReplacing(true)}
            >
              {l.replace}
            </Button>
          ) : null}
          {remove}
        </div>
      </>
    )
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const picked = new FormData(e.currentTarget).get('login')
    const found = login.choices.find((o) => o.id === picked)
    if (found) void choose(found.id).then(done, reportFailure)
  }
  const save = async (values: LoginValues) => {
    const { id: secretId } =
      shared && where === 'project'
        ? await api.call('secrets.save_project_login', { projectId: store.projectId, ...values })
        : await api.call('secrets.save_my_login', values)
    // It is saved by now: what keeps it from being chosen is not a field's fault.
    await choose(secretId).catch(async (error) => {
      reportFailure(error)
      await store.load()
    })
    done()
  }
  const form = adding ?? login.choices.length === 0
  const cancel = replacing ? () => done() : null
  return (
    <>
      {login.state === 'stale' ? (
        <Stale
          id={`${id}-stale`}
          url={c.url}
          wasFor={login.wasFor}
          words={{ changed: l.changed, was: l.was, again: l.again(host), same: l.stale }}
        />
      ) : null}
      {/* What choosing does, said right where it is done. */}
      <p id={`${id}-consent`}>{l.consent[login.of](host)}</p>
      {owner && c.reach !== 'open' ? <p>{l.opensByChoosing[c.reach]}</p> : null}
      {form ? (
        <>
          <p className="app-login-add">{login.choices.length ? l.add : l.addFirst(host)}</p>
          <LoginForm
            secret={null}
            sites={host}
            save={l.saveAndUse}
            // Shown by itself, it is not what the person asked for just now.
            focus={adding === true}
            onSave={save}
            {...(login.choices.length ? { onClose: () => setAdding(false) } : cancel ? { onClose: cancel } : {})}
          >
            {shared ? (
              <fieldset className="app-key-may">
                <legend className="aina-label">{l.where}</legend>
                {(['project', 'mine'] as const).map((w) => (
                  <label key={w}>
                    <input type="radio" name="where" checked={where === w} onChange={() => setWhere(w)} />
                    {l.in[w]}
                  </label>
                ))}
              </fieldset>
            ) : null}
          </LoginForm>
          {remove ? <div className="app-actions">{remove}</div> : null}
        </>
      ) : (
        <form onSubmit={submit}>
          <fieldset className="app-key-may app-login-choices" aria-describedby={`${id}-consent`}>
            <legend className="aina-label">{l.choose}</legend>
            {login.choices.map((o) => (
              <label key={o.id}>
                <input type="radio" name="login" value={o.id} required disabled={o.username === null} />
                <span>
                  {o.name}
                  <small className="app-version-meta">
                    {o.username ?? text.secrets.unreadable}
                    {shared ? ` · ${l.in[o.in]}` : null}
                  </small>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="app-actions">
            <Button small type="submit" variant="primary" disabled={busy}>
              {l.use}
            </Button>
            <Button small onClick={() => setAdding(true)}>
              {l.add}
            </Button>
            {cancel ? (
              <Button small variant="ghost" onClick={cancel}>
                {t.cancel}
              </Button>
            ) : null}
            {remove}
          </div>
        </form>
      )}
    </>
  )
}

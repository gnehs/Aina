/** Which item of the password manager an app signs in with at one address (docs/decisions/65). */
import { Button } from '@aina/ui'
import { type FormEvent, useCallback, useId, useState } from 'react'
import { api } from '../../../api/client'
import { reportFailure } from '../../../state/feedback'
import { openSettings } from '../../../state/router'
import { text } from '../../../text'
import { ItemForm } from '../../passwords/ItemForm'
import { askedRows, type ItemValues } from '../../passwords/item'
import { PasswordsLink } from '../../passwords/PasswordsLink'
import { useAfterPasswords } from '../../passwords/useAfterPasswords'
import type { Act } from './Connections'
import { recommended } from './connections-need'
import { Stale } from './Moved'
import type { AppStore, Connection } from './store'

const t = text.app.connect
const l = t.login

/** `username` and `password` are the words of aina.json: people know them by their fields' names. */
export const called = (field: string) =>
  field === 'username' || field === 'password' ? text.secrets.templates[field] : field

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
  // What an item lacked may have been added in a password manager, which lies over this.
  useAfterPasswords(useCallback(() => void store.load().catch(reportFailure), [store]))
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

  const offered = recommended(c)?.item.id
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
  const asked = askedRows(login.fields, text.secrets.templates)
  const save = async (values: ItemValues) => {
    const { id: secretId } =
      shared && where === 'project'
        ? await api.call('secrets.save_project', { projectId: store.projectId, ...values })
        : await api.call('secrets.save_mine', values)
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
      <p>{l.wants(text.joins.list(login.fields.map(called)))}</p>
      <p id={`${id}-consent`}>{l.consent[login.of](host)}</p>
      {owner && c.reach !== 'open' ? <p>{l.opensByChoosing[c.reach]}</p> : null}
      {form ? (
        <>
          <p className="app-login-add">{login.choices.length ? l.add : l.addFirst(host)}</p>
          <ItemForm
            // Only a login has a username and a password of its own.
            kind={asked.some((f) => f.role) ? 'login' : 'custom'}
            item={null}
            asked={asked}
            site={host}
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
          </ItemForm>
          {remove ? <div className="app-actions">{remove}</div> : null}
        </>
      ) : (
        <form onSubmit={submit}>
          <fieldset className="app-key-may app-login-choices" aria-describedby={`${id}-consent`}>
            <legend className="aina-label">{l.choose}</legend>
            {login.choices.map((o) => {
              const lacks = o.missing === null || o.missing.length > 0
              return (
                <div key={o.id} className="app-login-choice">
                  <label>
                    <input
                      type="radio"
                      name="login"
                      value={o.id}
                      required
                      disabled={lacks}
                      defaultChecked={o.id === offered && !lacks}
                    />
                    <span>
                      {o.name}
                      <small className="app-version-meta">
                        {text.joins.details(
                          [text.secrets.kinds[o.kind], o.username, shared ? l.in[o.in] : null].filter(
                            (x) => x !== null,
                          ),
                        )}
                      </small>
                    </span>
                  </label>
                  {lacks ? (
                    <p className="app-login-lacks">
                      <span>
                        {o.missing ? l.missing(text.joins.list(o.missing.map(called))) : text.secrets.unreadable}
                      </span>
                      {o.in === 'project' ? (
                        <PasswordsLink projectId={store.projectId}>{l.fill}</PasswordsLink>
                      ) : (
                        <button
                          type="button"
                          className="link-button"
                          aria-label={l.fillOf(o.name)}
                          onClick={() => openSettings('secrets')}
                        >
                          {l.fill}
                        </button>
                      )}
                    </p>
                  ) : null}
                </div>
              )
            })}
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

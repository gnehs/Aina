/** A service an APP's server side calls: whose key or login it goes with, and what people give it. */

import { Button } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { api } from '../../../api/client'
import { failureOf, reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { shownAddress } from '../../format'
import { hostOf } from './connections-need'
import { Login } from './Login'
import { Address, Stale } from './Moved'
import type { AppStore, Connection, Connections } from './store'

const t = text.app.connect

/** Runs an action on the app, then reads the app and its connections again. */
export type Act = (work: () => Promise<unknown>) => Promise<void>

export function keptTitle(kept: Connections['kept']): string {
  const whats = new Set(kept.map((k) => k.what))
  return t.kept.title[whats.size > 1 ? 'both' : whats.has('login') ? 'login' : 'key']
}

/** Keys and logins left from connections the app no longer declares: they can only be taken back. */
export function Kept({
  store,
  kept,
  busy,
  act,
}: {
  store: AppStore
  kept: Connections['kept']
  busy: boolean
  act: Act
}) {
  const id = useId()
  return (
    <div className="app-kept">
      <h4>{keptTitle(kept)}</h4>
      <p className="app-version-meta">{t.kept.lead}</p>
      <ul className="app-connections">
        {kept.map((k) => {
          const target = { projectId: store.projectId, nodeId: store.nodeId, name: k.name }
          const about = `${id}-${k.what}-${k.kept}-${k.name}`
          return (
            <li
              key={`${k.what} ${k.kept} ${k.name}`}
              className="app-connection"
              data-kept={`${k.kept} ${k.name}`}
              data-what={k.what}
            >
              <p>
                <Address url={k.url} />
              </p>
              <p className="app-version-meta">{t.name(k.name)}</p>
              {k.liveUses ? <p id={about}>{t.kept.liveUses}</p> : null}
              <div className="app-actions">
                <p>{t.kept.what[k.what][k.kept]}</p>
                <Button
                  small
                  disabled={busy}
                  aria-describedby={k.liveUses ? about : undefined}
                  aria-label={text.joins.labelled(
                    t.remove,
                    `${t.kept.what[k.what][k.kept]} ${t.called(hostOf(k.url), k.name)}`,
                  )}
                  onClick={() => {
                    const action = k.what === 'login' ? 'apps.remove_connection_login' : 'apps.remove_connection_key'
                    void act(() => api.call(action, { ...target, whose: k.kept })).catch(reportFailure)
                  }}
                >
                  {t.remove}
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

type Props = { store: AppStore; connection: Connection; owner: boolean; busy: boolean; act: Act }

/** One connection, under the address it goes to. `shared`: other services go to the same address. */
export function Service({ store, connection: c, shared, owner, busy, act }: Props & { shared: boolean }) {
  const host = hostOf(c.url)
  return (
    <div className="app-connection" data-connection={c.name}>
      {shared ? (
        <p className="app-connection-title">
          {t.name(c.name)}
          <span className="badge">{c.write ? t.writes : t.reads}</span>
        </p>
      ) : null}
      {c.login ? <p className="app-version-meta">{t.login.by[c.login.of]}</p> : null}
      {c.key ? <p className="app-version-meta">{t.keys[c.key.of]}</p> : null}
      {c.key ? <p className="app-version-meta">{t.header(c.key.header, c.key.prefix)}</p> : null}
      {c.blocked ? <p className="app-version-meta">{t.blocked}</p> : null}
      {c.live ? (
        <p className="app-version-meta">{t.live(shownAddress(c.live.url), c.live.write, c.live.reach === 'open')}</p>
      ) : null}
      {c.key ? <Key store={store} connection={c} owner={owner} busy={busy} act={act} host={host} /> : null}
      {c.login ? (
        <Login store={store} connection={c} login={c.login} owner={owner} busy={busy} act={act} host={host} />
      ) : null}
    </div>
  )
}

/** Whether there is a key, and the field to paste one into. What was pasted is never shown again. */
function Key({ store, connection: c, owner, busy, act, host }: Props & { host: string }) {
  const id = useId()
  const [replacing, setReplacing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const shared = c.key?.of === 'project'
  const state = shared ? c.sharedKey : c.yourKey
  const set = state === 'set' || state === 'read_only'
  if (shared && !owner) return <p>{set ? t.set.shared : t.none.shared}</p>

  const whose = shared ? 'shared' : 'mine'
  const target = { projectId: store.projectId, nodeId: store.nodeId, name: c.name }
  // A key can always be taken back, wherever it may go now.
  const remove =
    state && state !== 'none' ? (
      <Button
        small
        variant="ghost"
        disabled={busy}
        aria-label={text.joins.labelled(t.remove, t.called(host, c.name))}
        onClick={() =>
          void act(() => api.call('apps.remove_connection_key', { ...target, whose })).catch(reportFailure)
        }
      >
        {t.remove}
      </Button>
    ) : null

  const said: ReactNode = set ? (
    <p>
      {shared ? t.set.shared : t.set.yours}
      {c.write ? t.may[state === 'read_only' ? 'read' : 'write'] : null}
    </p>
  ) : null
  // Only the owner opens an address, and pasting does.
  const waits = !owner && c.reach !== 'open'
  if ((set && !replacing) || waits) {
    return (
      <>
        {said}
        {waits ? <p>{c.reach === 'closed' ? t.ownerClosed : t.notYet}</p> : null}
        <div className="app-actions">
          {set && !waits ? (
            <Button
              small
              aria-label={text.joins.labelled(t.replace, t.called(host, c.name))}
              onClick={() => setReplacing(true)}
            >
              {t.replace}
            </Button>
          ) : null}
          {remove}
        </div>
      </>
    )
  }

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const input = {
      ...target,
      detail: c.detail,
      value: String(data.get('value') ?? ''),
      write: data.get('may') === 'write',
    }
    setProblem(null)
    try {
      await act(() => api.call('apps.set_connection_key', input))
      form.reset()
      setReplacing(false)
    } catch (error) {
      const failure = failureOf(error)
      if (failure.code !== 'invalid') return reportFailure(error)
      setProblem(failure.issues?.[0]?.message ?? failure.message)
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)} autoComplete="off">
      {state === 'stale' && c.keyWasFor !== null ? (
        <Stale
          id={`${id}-stale`}
          url={c.url}
          wasFor={c.keyWasFor}
          words={{
            changed: t.changed,
            was: t.moved.was,
            again: t.moved.paste(host),
            same: t.stale(shownAddress(c.keyWasFor)),
          }}
        />
      ) : null}
      {/* What pasting does, said right where it is done. */}
      <p>{t.consent[shared ? 'project' : 'each'](host)}</p>
      {owner && c.reach !== 'open' ? <p>{t.opensByPasting[c.reach]}</p> : null}
      <div className="aina-field">
        <label className="aina-label" htmlFor={id}>
          {shared ? t.sharedKey(host) : t.yourKey(host)}
        </label>
        <input
          className="aina-input mono"
          id={id}
          name="value"
          type="password"
          required
          minLength={8}
          maxLength={8_000}
          // A password manager would take it for the reader's login to Aina.
          {...noAutofill}
          autoComplete="new-password"
          aria-invalid={problem !== null || undefined}
          aria-describedby={[problem && `${id}-problem`, state === 'stale' && `${id}-stale`, `${id}-hint`]
            .filter(Boolean)
            .join(' ')}
        />
        {problem ? (
          <small className="aina-error" id={`${id}-problem`} role="alert">
            {problem}
          </small>
        ) : null}
        <small className="aina-hint" id={`${id}-hint`}>
          {text.joins.passage([t.narrow(host), t.onlyHere])}
        </small>
      </div>
      {c.write ? (
        <fieldset className="app-key-may" aria-describedby={`${id}-may`}>
          <legend className="aina-label">{t.mayTitle}</legend>
          <label>
            <input type="radio" name="may" value="read" defaultChecked />
            {t.mayRead}
          </label>
          <label>
            <input type="radio" name="may" value="write" />
            {t.mayWrite}
          </label>
          <small className="aina-hint" id={`${id}-may`}>
            {t.mayWarning}
          </small>
        </fieldset>
      ) : null}
      <div className="app-actions">
        <Button small type="submit" variant="primary" disabled={busy}>
          {t.save}
        </Button>
        {replacing ? (
          <Button small variant="ghost" onClick={() => setReplacing(false)}>
            {t.cancel}
          </Button>
        ) : null}
        {remove}
      </div>
    </form>
  )
}

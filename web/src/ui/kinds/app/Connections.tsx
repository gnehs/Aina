/** A service an APP's server side calls: whose key it goes with, and the keys people paste. */
import { Button } from '@aina/ui'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { api } from '../../../api/client'
import { failureOf, reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { shownAddress } from '../../format'
import { hostOf, movedFrom } from './connections-need'
import type { AppStore, Connection, Connections } from './store'

const t = text.app.connect

/** Runs an action on the app, then reads the app and its connections again. */
export type Act = (work: () => Promise<unknown>) => Promise<void>

/** An address, with its host as what is read first. `https://` goes without saying (format.ts). */
export function Address({ url }: { url: string }) {
  const host = hostOf(url)
  return (
    <code className="app-connection-address">
      {shownAddress(url).slice(0, -host.length)}
      <strong>{host}</strong>
    </code>
  )
}

/** Keys left from connections the app no longer declares: they can only be taken back. */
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
      <h4>{t.kept.title}</h4>
      <p className="app-version-meta">{t.kept.lead}</p>
      <ul className="app-connections">
        {kept.map((k) => {
          const target = { projectId: store.projectId, nodeId: store.nodeId, name: k.name }
          const about = `${id}-${k.kept}-${k.name}`
          return (
            <li key={`${k.kept} ${k.name}`} className="app-connection" data-kept={`${k.kept} ${k.name}`}>
              <p>
                <Address url={k.url} />
              </p>
              <p className="app-version-meta">{t.name(k.name)}</p>
              {k.liveUses ? <p id={about}>{t.kept.liveUses}</p> : null}
              <div className="app-actions">
                <p>{t.kept.what[k.kept]}</p>
                <Button
                  small
                  disabled={busy}
                  aria-describedby={k.liveUses ? about : undefined}
                  aria-label={text.joins.labelled(
                    t.remove,
                    `${t.kept.what[k.kept]} ${t.called(hostOf(k.url), k.name)}`,
                  )}
                  onClick={() =>
                    void act(() => api.call('apps.remove_connection_key', { ...target, whose: k.kept })).catch(
                      reportFailure,
                    )
                  }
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

/** One connection, under the address it goes to. */
export function Service({ store, connection: c, owner, busy, act }: Props) {
  const host = hostOf(c.url)
  return (
    <div className="app-connection" data-connection={c.name}>
      <p className="app-connection-title">
        {t.name(c.name)}
        <span className="badge">{c.write ? t.writes : t.reads}</span>
      </p>
      <p className="app-version-meta">{t.keys[c.key?.of ?? 'none']}</p>
      {c.key ? <p className="app-version-meta">{t.header(c.key.header, c.key.prefix)}</p> : null}
      {c.blocked ? <p className="app-version-meta">{t.blocked}</p> : null}
      {c.live ? (
        <p className="app-version-meta">{t.live(shownAddress(c.live.url), c.live.write, c.live.reach === 'open')}</p>
      ) : null}
      {c.key ? <Key store={store} connection={c} owner={owner} busy={busy} act={act} host={host} /> : null}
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
  const was = movedFrom(c)
  return (
    <form onSubmit={(e) => void submit(e)} autoComplete="off">
      {state === 'stale' && c.keyWasFor !== null ? (
        <div id={`${id}-stale`}>
          {was ? (
            <div className="callout warning app-moved">
              <p>{t.changed}</p>
              <dl>
                <dt>{t.moved.was}</dt>
                <dd>
                  <Address url={was} />
                </dd>
                <dt>{t.moved.now}</dt>
                <dd>
                  <Address url={c.url} />
                </dd>
              </dl>
              <p>{t.moved.paste(host)}</p>
            </div>
          ) : (
            <p>{t.stale(shownAddress(c.keyWasFor))}</p>
          )}
        </div>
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

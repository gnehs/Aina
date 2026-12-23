/** The 「連接」 of an APP's details: where it may call, with whose key, and the keys people paste. */
import { Button } from '@aina/ui'
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../../api/client'
import { failureOf, reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { type AppStore, type Connection, type Connections, useAppState } from './store'

const t = text.app.connect

type Act = (work: () => Promise<Connections>) => Promise<void>

export function ConnectionsSection({ store, owner }: { store: AppStore; owner: boolean }) {
  const { connections, toConnections } = useAppState(store)
  const [busy, setBusy] = useState(false)
  const section = useRef<HTMLElement>(null)
  const shown = Boolean(connections?.connections.length)
  useEffect(() => {
    if (!toConnections || !shown) return
    section.current?.focus()
    store.say({ toConnections: false })
  }, [toConnections, shown, store])
  if (!connections?.connections.length) return null

  const act: Act = async (work) => {
    setBusy(true)
    try {
      store.connected(await work())
    } finally {
      setBusy(false)
    }
  }
  return (
    <section ref={section} tabIndex={-1} aria-labelledby="app-connect">
      <h3 id="app-connect" className="block-title">
        {t.title}
      </h3>
      <ul className="app-connections">
        {connections.connections.map((c) => (
          <Row key={c.name} store={store} connection={c} owner={owner} busy={busy} act={act} />
        ))}
      </ul>
    </section>
  )
}

type RowProps = { store: AppStore; connection: Connection; owner: boolean; busy: boolean; act: Act }

function Row({ store, connection: c, owner, busy, act }: RowProps) {
  const target = { projectId: store.projectId, nodeId: store.nodeId, name: c.name }
  const kind = c.key?.of ?? 'none'
  const press = (work: () => Promise<Connections>) => void act(work).catch(reportFailure)
  const pastes = c.key?.of === 'each' || (c.key?.of === 'project' && owner)
  const state = c.key?.of === 'each' ? c.yourKey : c.sharedKey
  const whose = c.key?.of === 'project' ? 'shared' : 'mine'
  // A key can always be taken back, agreed to or not.
  const remove =
    pastes && state && state !== 'none' ? (
      <Button
        small
        variant="ghost"
        disabled={busy}
        aria-label={`${t.remove}：${c.name}`}
        onClick={() => press(() => api.call('apps.remove_connection_key', { ...target, whose }))}
      >
        {t.remove}
      </Button>
    ) : null
  return (
    <li className="app-connection" data-connection={c.name}>
      <p className="app-connection-name">
        {c.name}
        <span className="badge">{c.write ? t.writes : t.reads}</span>
      </p>
      <p>
        <code>{c.url}</code>
      </p>
      <p className="app-version-meta">{t.keys[kind]}</p>
      {c.key ? <p className="app-version-meta">{t.header(c.key.header, c.key.prefix)}</p> : null}
      {c.closed ? <p className="app-version-meta">{t.closed}</p> : null}
      {c.live ? <p className="app-version-meta">{t.live(c.live.url, c.live.write, c.live.agreed)}</p> : null}
      {/* Said to whoever is about to agree: the owner, and then whoever pastes a key. */}
      {(owner && !c.agreed) || (c.agreed && pastes && state !== 'set') ? (
        <p>{t.consent[kind](new URL(c.url).host, c.write)}</p>
      ) : null}
      {!c.agreed ? (
        <>
          {owner ? null : <p>{t.waitingOwner}</p>}
          {owner || remove ? (
            <div className="app-actions">
              {owner ? (
                <Button
                  small
                  variant="primary"
                  disabled={busy}
                  aria-label={`${t.agree}：${c.name}`}
                  onClick={() => press(() => api.call('apps.agree_connection', { ...target, detail: c.detail }))}
                >
                  {t.agree}
                </Button>
              ) : null}
              {remove}
            </div>
          ) : null}
        </>
      ) : (
        <>
          {c.key ? (
            <Key store={store} connection={c} pastes={pastes} busy={busy} act={act}>
              {remove}
            </Key>
          ) : null}
          <div className="app-actions">
            <p className="app-version-meta">{t.agreed}</p>
            {owner ? (
              <Button
                small
                variant="ghost"
                disabled={busy}
                aria-label={`${t.withdraw}：${c.name}`}
                onClick={() => press(() => api.call('apps.withdraw_connection', target))}
              >
                {t.withdraw}
              </Button>
            ) : null}
          </div>
        </>
      )}
    </li>
  )
}

/** Whether there is a key, and the field to paste one into. What was pasted is never shown again. */
function Key({
  store,
  connection: c,
  pastes,
  busy,
  act,
  children,
}: Omit<RowProps, 'owner'> & { pastes: boolean; children: ReactNode }) {
  const id = useId()
  const [replacing, setReplacing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const shared = c.key?.of === 'project'
  const state = shared ? c.sharedKey : c.yourKey
  if (!pastes) return <p>{state === 'set' || state === 'read_only' ? t.set.shared : t.none.shared}</p>

  if (state === 'set' && !replacing) {
    return (
      <>
        <p>{shared ? t.set.shared : t.set.yours}</p>
        <div className="app-actions">
          <Button small aria-label={`${t.replace}：${c.name}`} onClick={() => setReplacing(true)}>
            {t.replace}
          </Button>
          {children}
        </div>
      </>
    )
  }
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const value = String(new FormData(form).get('value') ?? '')
    const target = { projectId: store.projectId, nodeId: store.nodeId, name: c.name, detail: c.detail }
    setProblem(null)
    try {
      await act(() => api.call('apps.set_connection_key', { ...target, value }))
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
      {state === 'stale' ? <p>{t.stale}</p> : null}
      {state === 'read_only' ? <p>{t.readOnly}</p> : null}
      <div className="aina-field">
        <label className="aina-label" htmlFor={id}>
          {shared ? t.sharedKey(c.name) : t.yourKey(c.name)}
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
          aria-describedby={problem ? `${id}-problem ${id}-hint` : `${id}-hint`}
        />
        {problem ? (
          <small className="aina-error" id={`${id}-problem`} role="alert">
            {problem}
          </small>
        ) : null}
        <small className="aina-hint" id={`${id}-hint`}>
          {t.narrow(c.name, c.write)}
          {t.onlyHere}
        </small>
      </div>
      <div className="app-actions">
        <Button small type="submit" variant="primary" disabled={busy}>
          {t.save}
        </Button>
        {replacing ? (
          <Button small variant="ghost" onClick={() => setReplacing(false)}>
            {t.cancel}
          </Button>
        ) : null}
        {children}
      </div>
    </form>
  )
}

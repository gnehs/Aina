/** The 「連接」 of an APP's details: where it may call, with whose key, and the keys people paste. */
import { Button } from '@aina/ui'
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../../api/client'
import { failureOf, reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { changedAt, hostOf, moveAsks, movedFrom } from './connections-need'
import { type AppStore, type Connection, type Connections, useAppState, type Version } from './store'

const t = text.app.connect

type Act = (work: () => Promise<Connections>) => Promise<void>

export function ConnectionsSection({ store, owner }: { store: AppStore; owner: boolean }) {
  const { connections, toConnections } = useAppState(store)
  const [busy, setBusy] = useState(false)
  const section = useRef<HTMLElement>(null)
  const shown = Boolean(connections?.connections.length || connections?.kept.length)
  useEffect(() => {
    if (!toConnections || !shown) return
    section.current?.focus()
    store.say({ toConnections: false })
  }, [toConnections, shown, store])
  if (!connections || !shown) return null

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
      {connections.connections.length ? (
        <ul className="app-connections">
          {connections.connections.map((c) => (
            <Row key={c.name} store={store} connection={c} owner={owner} busy={busy} act={act} />
          ))}
        </ul>
      ) : null}
      {connections.kept.length ? <Kept store={store} kept={connections.kept} busy={busy} act={act} /> : null}
    </section>
  )
}

/** An address, with its host as what is read first. */
function Address({ url }: { url: string }) {
  const host = hostOf(url)
  return (
    <code className="app-connection-address">
      {url.slice(0, -host.length)}
      <strong>{host}</strong>
    </code>
  )
}

/** Keys and consent left from connections the app no longer declares: they can only be taken back. */
function Kept({ store, kept, busy, act }: Omit<RowProps, 'connection' | 'owner'> & { kept: Connections['kept'] }) {
  const id = useId()
  return (
    <div className="app-kept">
      <h4>{t.kept.title}</h4>
      <p className="app-version-meta">{t.kept.lead}</p>
      <ul className="app-connections">
        {kept.map((k) => {
          const target = { projectId: store.projectId, nodeId: store.nodeId, name: k.name }
          const press = k.kept === 'consent' ? t.withdraw : t.remove
          const work = () =>
            k.kept === 'consent'
              ? api.call('apps.withdraw_connection', target)
              : api.call('apps.remove_connection_key', { ...target, whose: k.kept })
          return (
            <li key={`${k.kept} ${k.name}`} className="app-connection" data-kept={`${k.kept} ${k.name}`}>
              <p>
                <Address url={k.url} />
              </p>
              <p className="app-version-meta">{t.name(k.name)}</p>
              {k.liveUses ? <p id={`${id}-${k.kept}-${k.name}`}>{t.kept.liveUses}</p> : null}
              <div className="app-actions">
                <p>{t.kept.what[k.kept]}</p>
                <Button
                  small
                  disabled={busy}
                  aria-describedby={k.liveUses ? `${id}-${k.kept}-${k.name}` : undefined}
                  aria-label={`${press}：${t.kept.what[k.kept]} ${t.called(hostOf(k.url), k.name)}`}
                  onClick={() => void act(work).catch(reportFailure)}
                >
                  {press}
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

type MovedProps = { id: string; was: string; now: string; asks: ReturnType<typeof moveAsks> }

/** Said right where someone agrees or pastes: only they can tell whether the new address is theirs. */
function Moved({ id, was, now, asks }: MovedProps) {
  return (
    <div className="callout warning app-moved" id={id}>
      <dl>
        <dt>{t.moved.was}</dt>
        <dd>
          <Address url={was} />
        </dd>
        <dt>{t.moved.now}</dt>
        <dd>
          <Address url={now} />
        </dd>
      </dl>
      {asks ? <p>{t.moved[asks](hostOf(now))}</p> : null}
    </div>
  )
}

/** Where it leads, what may be done there and with whose key: all that agreeing is about. */
function Facts({
  connection: c,
  children,
}: {
  connection: Pick<Connection, 'name' | 'url' | 'write' | 'key'>
  children?: ReactNode
}) {
  return (
    <>
      <p className="app-connection-title">
        <Address url={c.url} />
        <span className="badge">{c.write ? t.writes : t.reads}</span>
        {children}
      </p>
      <p className="app-version-meta">{t.name(c.name)}</p>
      <p className="app-version-meta">{t.keys[c.key?.of ?? 'none']}</p>
      {c.key ? <p className="app-version-meta">{t.header(c.key.header, c.key.prefix)}</p> : null}
    </>
  )
}

/** The address is the same, and something else about it is not. */
function Before({ id, was }: { id: string; was: NonNullable<ReturnType<typeof changedAt>> }) {
  const header = was.key ? t.header(was.key.header, was.key.prefix) : ''
  return <p id={id}>{t.agreedBefore(was.write, t.keys[was.key?.of ?? 'none'], header)}</p>
}

/** What a version connects to, as its owner is asked before it goes live. */
export function AskedConnections({ connections }: { connections: Version['connects'] }) {
  const id = useId()
  return (
    <ul className="app-connections app-connections-asked">
      {connections.map((c) => {
        const { agreedBefore: before } = c
        const changed = changedAt(c)
        const at = `${id}-${c.name}`
        return (
          <li key={c.name} className="app-connection" data-connection={c.name}>
            <Facts connection={c}>{c.agreed ? null : <span className="app-uses-added">{t.notAgreed}</span>}</Facts>
            <p>{t.consent[c.key?.of ?? 'none'](hostOf(c.url), c.write)}</p>
            {before && before.url !== c.url ? <Moved id={at} was={before.url} now={c.url} asks="agree" /> : null}
            {changed ? <Before id={at} was={changed} /> : null}
          </li>
        )
      })}
    </ul>
  )
}

type RowProps = { store: AppStore; connection: Connection; owner: boolean; busy: boolean; act: Act }

function Row({ store, connection: c, owner, busy, act }: RowProps) {
  const target = { projectId: store.projectId, nodeId: store.nodeId, name: c.name }
  const kind = c.key?.of ?? 'none'
  const host = hostOf(c.url)
  const called = t.called(host, c.name)
  const id = useId()
  const was = movedFrom(c)
  const { agreedBefore: before } = c
  const changed = changedAt(c)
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
        aria-label={`${t.remove}：${called}`}
        onClick={() => press(() => api.call('apps.remove_connection_key', { ...target, whose }))}
      >
        {t.remove}
      </Button>
    ) : null
  return (
    <li className="app-connection" data-connection={c.name}>
      <Facts connection={c} />
      {c.closed ? <p className="app-version-meta">{t.closed}</p> : null}
      {c.live ? <p className="app-version-meta">{t.live(c.live.url, c.live.write, c.live.agreed)}</p> : null}
      {/* Said to whoever is about to agree: the owner, and then whoever pastes a key. */}
      {(owner && !c.agreed) || (c.agreed && pastes && state !== 'set') ? <p>{t.consent[kind](host, c.write)}</p> : null}
      {!c.agreed ? (
        <>
          {owner ? null : <p>{t.waitingOwner}</p>}
          {was ? (
            <Moved id={id} was={was} now={c.url} asks={moveAsks(c, owner)} />
          ) : owner && changed ? (
            <Before id={id} was={changed} />
          ) : null}
          {owner || remove ? (
            <div className="app-actions">
              {owner ? (
                <Button
                  small
                  variant="primary"
                  disabled={busy}
                  aria-describedby={was || before ? id : undefined}
                  aria-label={`${t.agree}：${called}`}
                  onClick={() => press(() => api.call('apps.agree_connection', { ...target, detail: c.detail }))}
                >
                  {t.agree}
                </Button>
              ) : null}
              {owner && before ? (
                <Button
                  small
                  variant="ghost"
                  disabled={busy}
                  aria-label={`${t.withdrawBefore}：${called}`}
                  onClick={() => press(() => api.call('apps.withdraw_connection', target))}
                >
                  {t.withdrawBefore}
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
                aria-label={`${t.withdraw}：${called}`}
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
  const host = hostOf(c.url)
  const was = movedFrom(c)
  if (!pastes) return <p>{state === 'set' || state === 'read_only' ? t.set.shared : t.none.shared}</p>

  if (state === 'set' && !replacing) {
    return (
      <>
        <p>{shared ? t.set.shared : t.set.yours}</p>
        <div className="app-actions">
          <Button small aria-label={`${t.replace}：${t.called(host, c.name)}`} onClick={() => setReplacing(true)}>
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
      {was ? (
        <Moved id={`${id}-moved`} was={was} now={c.url} asks="paste" />
      ) : state === 'stale' ? (
        <p>{t.stale}</p>
      ) : null}
      {state === 'read_only' ? <p>{t.readOnly}</p> : null}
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
          aria-describedby={[problem && `${id}-problem`, was && `${id}-moved`, `${id}-hint`].filter(Boolean).join(' ')}
        />
        {problem ? (
          <small className="aina-error" id={`${id}-problem`} role="alert">
            {problem}
          </small>
        ) : null}
        <small className="aina-hint" id={`${id}-hint`}>
          {t.narrow(host, c.write)}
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

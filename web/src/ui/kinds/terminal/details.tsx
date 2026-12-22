import './terminal.css'
import { Bot, Pause, Play, X } from 'lucide-react'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { reportFailure } from '../../../state/feedback'
import { useRoute } from '../../../state/router'
import { text } from '../../../text'
import { absoluteTime, relativeTime } from '../../format'
import { Confirm } from '../../share/parts'
import { isAllowed, keyOf, type Refused as RefusedOne } from './blocked'
import { type Inside, type TerminalView, tabsOf, useTerminal, useTerminalState } from './live'
import { siteOf, siteSets } from './sites'

const t = text.terminal

/** What the terminal adds to the details column: everything that is not on the screen itself. */
export default function Details() {
  const route = useRoute()
  return route.name === 'node' ? <OfProject projectId={route.projectId} /> : null
}
function OfProject({ projectId }: { projectId: ProjectId }) {
  const view = useTerminal(projectId)
  return view ? <Body view={view} /> : null
}

type Change = (work: () => Promise<unknown>) => Promise<boolean>

function Body({ view }: { view: TerminalView }) {
  const { desk, picked, blocked } = useTerminalState(view)
  const [busy, setBusy] = useState(false)
  const inside = desk?.inside
  if (!inside || desk.problem) return null
  const change: Change = async (work) => {
    setBusy(true)
    try {
      await work()
      return true
    } catch (error) {
      reportFailure(error)
      return false
    } finally {
      setBusy(false)
    }
  }
  const parts = { inside, view, busy, change }
  const tabs = new Set(tabsOf(inside, picked))
  const older = inside.commands.filter((c) => !tabs.has(c))
  return (
    <div className="terminal-details">
      <Agents {...parts} />
      <Sites {...parts} />
      <Refused {...parts} blocked={blocked} />
      <Addresses {...parts} />
      <Part title={t.folder}>
        {inside.limits ? <p>{t.usage(inside.usage, inside.limits)}</p> : null}
        {inside.otherShells ? <p>{t.otherShells(inside.otherShells)}</p> : null}
        <p className="muted">{t.folderNote}</p>
        {desk.kind === 'macos' ? <p className="muted">{t.macNote}</p> : null}
        {inside.usage.memoryMb > 0 ? <StopAll {...parts} /> : null}
      </Part>
      {older.length ? (
        <Part title={t.older}>
          <ul className="terminal-older">
            {older.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => view.pick(c.id)}>
                  <code>{t.tabName(c)}</code>
                  <span className="muted">
                    {t.status(c)}，
                    <time dateTime={c.startedAt} title={absoluteTime(c.startedAt)}>
                      {relativeTime(c.startedAt)}
                    </time>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Part>
      ) : null}
    </div>
  )
}
type Parts = { inside: Inside; view: TerminalView; busy: boolean; change: Change }

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  )
}

/** Also ends what a command left behind on purpose, which has no tab of its own to stop it from. */
function StopAll({ view, busy, change }: Parts) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <button type="button" className="button small ghost" disabled={busy} onClick={() => setAsking(true)}>
        {t.stopAll}
      </button>
      <Confirm
        open={asking}
        title={t.stopAllTitle}
        body={t.stopAllBody}
        confirm={t.stopAll}
        danger
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false)
          void change(() => api.call('terminal.stop', { projectId: view.projectId, id: null }))
        }}
      />
    </>
  )
}

function Agents({ inside, view, busy, change }: Parts) {
  if (!inside.agents.length) return null
  return (
    <Part title={t.agents}>
      <ul className="terminal-list">
        {inside.agents.map((a) => (
          <li key={a.agentId}>
            <Bot size={16} strokeWidth={1.75} aria-hidden="true" />
            <span className="terminal-list-name">
              {t.agentName(a.name, a.owner)}
              {a.paused ? <span className="muted">{t.paused}</span> : null}
            </span>
            {a.mayPause ? (
              <button
                type="button"
                className="icon-button"
                aria-label={a.paused ? t.resumeOf(a.name) : t.pauseOf(a.name)}
                title={a.paused ? t.resume : t.pause}
                disabled={busy}
                onClick={() =>
                  void change(() =>
                    api.call('terminal.pause', { projectId: view.projectId, agentId: a.agentId, paused: !a.paused }),
                  )
                }
              >
                {a.paused ? (
                  <Play size={16} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Pause size={16} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </Part>
  )
}

function Sites({ inside, view, busy, change }: Parts) {
  const id = useId()
  const { projectId } = view
  const { sites, mayAllow } = inside
  const set = (site: string, allowed: boolean) => api.call('terminal.set_site', { projectId, site, allowed })
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const site = String(new FormData(form).get('site') ?? '')
    if (await change(() => set(site, true))) form.reset()
  }
  const missing = siteSets.filter((s) => s.sites.some((x) => !sites.includes(x)))
  return (
    <Part title={t.sites}>
      {sites.length ? (
        <ul className="terminal-list">
          {sites.map((site) => (
            <li key={site}>
              <span className="terminal-list-name">{site}</span>
              {mayAllow ? (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t.forbid(site)}
                  title={t.forbid(site)}
                  disabled={busy}
                  onClick={() => void change(() => set(site, false))}
                >
                  <X size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t.noSites}</p>
      )}
      {mayAllow ? (
        <>
          <form className="terminal-add" onSubmit={(e) => void add(e)}>
            <label className="visually-hidden" htmlFor={id}>
              {t.addSite}
            </label>
            <input
              className="input"
              id={id}
              name="site"
              required
              maxLength={300}
              placeholder="example.com"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputMode="url"
              enterKeyHint="done"
              aria-describedby={`${id}-note`}
            />
            <button type="submit" className="button small" disabled={busy}>
              {t.allow}
            </button>
          </form>
          {missing.length ? (
            <fieldset className="terminal-sets" aria-label={t.commonSites}>
              {missing.map((s) => (
                <button
                  key={s.name}
                  type="button"
                  className="button small ghost"
                  title={s.sites.join('、')}
                  disabled={busy}
                  onClick={() =>
                    void change(async () => {
                      for (const site of s.sites) await set(site, true)
                    })
                  }
                >
                  {t.addSet(s.name)}
                </button>
              ))}
            </fieldset>
          ) : null}
          <p className="muted" id={`${id}-note`}>
            {t.sitesNote}
          </p>
        </>
      ) : (
        <p className="muted">{t.ownerDecides}</p>
      )}
    </Part>
  )
}

/** One that is let through stays, marked, so that the others do not move under the button just pressed. */
function Refused({ inside, blocked, view, busy, change }: Parts & { blocked: readonly RefusedOne[] }) {
  if (!blocked.length) return null
  return (
    <Part title={t.blocked}>
      <ul className="terminal-list">
        {blocked.map((b) => {
          const site = siteOf(b)
          const allowed = isAllowed(inside.sites, b)
          return (
            <li key={keyOf(b)}>
              <span className="terminal-list-name">
                {site}
                <span className="muted">{allowed ? t.allowedNow : t.blockedWhy[b.why](b.count)}</span>
              </span>
              {b.why === 'not_listed' && inside.mayAllow && !allowed ? (
                <button
                  type="button"
                  className="button small"
                  aria-label={t.allowOf(site)}
                  disabled={busy}
                  onClick={() =>
                    void change(() => api.call('terminal.set_site', { projectId: view.projectId, site, allowed: true }))
                  }
                >
                  {t.allow}
                </button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </Part>
  )
}

function Addresses({ inside, view, busy, change }: Parts) {
  if (!inside.addresses.length) return null
  return (
    <Part title={t.addresses}>
      <ul className="terminal-list">
        {inside.addresses.map((a) => {
          const name = t.address(a.host, a.ports)
          return (
            <li key={a.id}>
              {inside.mayAllow ? (
                <label className="check-row compact">
                  <input
                    type="checkbox"
                    checked={a.allowed}
                    disabled={busy}
                    onChange={(e) => {
                      const allowed = e.currentTarget.checked
                      void change(() =>
                        api.call('terminal.set_address', { projectId: view.projectId, addressId: a.id, allowed }),
                      )
                    }}
                  />
                  <span>{name}</span>
                </label>
              ) : (
                <span className="terminal-list-name">{name}</span>
              )}
            </li>
          )
        })}
      </ul>
      {inside.mayAllow ? <p className="muted">{t.addressesNote}</p> : null}
    </Part>
  )
}

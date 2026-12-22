import '../styles/auth.css'
import '../styles/sharing.css'
import '../styles/connect.css'
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react'
import { api } from '../api/client'
import type { Input, Output } from '../api/contract'
import type { Project, ProjectId } from '../domain'
import { connectProject, forgetConnectProject, setConnectCode, useConnectCode } from '../state/connect'
import { failureOf, reportFailure } from '../state/feedback'
import { settingsPaths } from '../state/router'
import { useWorkspace } from '../state/workspace'
import { text } from '../text'
import { absoluteTime, relativeTime } from './format'
import { expiryChoices, type GrantRole, maxRoleIn, RoleSelect } from './share/parts'

type Connection = Output<'agents.open_connection'>
type Agent = Output<'agents.list'>['agents'][number]

const pollMs = 2000

/**
 * Where a person decides on an agent that asked to be connected (docs/decisions/18). The agent's link
 * leads here; what it asks for is read by its code, once the person is logged in.
 */
export default function ConnectPage() {
  const code = useConnectCode()
  const [found, setFound] = useState<Connection | null>(null)
  const [missing, setMissing] = useState(false)

  /** true when the request is still there for this person. `quiet`: nobody asked, and it is asked again soon. */
  const load = useCallback(
    async ({ quiet = false } = {}): Promise<boolean> => {
      if (code === null) return false
      try {
        setFound(await api.call('agents.open_connection', { code }))
        setMissing(false)
        return true
      } catch (error) {
        if (failureOf(error).code !== 'not_found') {
          if (!quiet) reportFailure(error)
          return true
        }
        setMissing(true)
        setConnectCode(null)
        return false
      }
    },
    [code],
  )

  useEffect(() => {
    if (code === null) return
    setFound(null)
    void load()
  }, [code, load])

  /** The agent picks its token up within seconds of the approval. */
  const waiting = found?.stage === 'approved'
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void load({ quiet: true }), pollMs)
    return () => clearInterval(timer)
  }, [waiting, load])

  if (code === null) return <AskCode missing={missing ? (waiting ? 'late' : 'gone') : null} />
  if (found === null) {
    return (
      <Card>
        <p className="muted" role="status" aria-busy="true">
          {text.boot.loading}
        </p>
      </Card>
    )
  }
  if (found.stage === 'waiting') return <Decide key={found.code} asked={found} onDecided={setFound} reload={load} />
  return <Decided found={found} />
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <main className="login">
      <div className="login-card connect-card">{children}</div>
    </main>
  )
}

/** The page changes under the person, so what it says now is read out and is where the keyboard goes on. */
function Heading({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <h1 className="login-title connect-title" ref={ref} tabIndex={-1}>
      {children}
    </h1>
  )
}

function AskCode({ missing }: { missing: 'gone' | 'late' | null }) {
  const id = useId()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const typed = String(new FormData(e.currentTarget).get('code') ?? '').trim()
    if (typed) setConnectCode(typed)
  }
  return (
    <Card>
      <Heading>{missing ? text.connect.missing[missing].title : text.connect.codeTitle}</Heading>
      <p className="login-lead">{missing ? text.connect.missing[missing].body : text.connect.codeLead}</p>
      <form className="form auth-form" onSubmit={submit}>
        <div className="field">
          <label className="field-label" htmlFor={`${id}-code`}>
            {text.connect.code}
          </label>
          <input
            className="input connect-code-input"
            id={`${id}-code`}
            name="code"
            required
            maxLength={40}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            placeholder="XXXX-XXXX"
          />
        </div>
        <button type="submit" className="button primary wide">
          {text.connect.codeSubmit}
        </button>
      </form>
      <a className="connect-link" href="/">
        {text.connect.open}
      </a>
    </Card>
  )
}

/** Both are the agent's own words, so each stays in its own direction whatever script it is in. */
function AgentLabel({ name, system }: { name: string; system: string }) {
  return (
    <strong className="connect-name">
      <bdi>{name}</bdi> on <bdi>{system}</bdi>
    </strong>
  )
}

/** Projects this person may let an agent into. The server decides again; this only leaves out what it refuses. */
const shareable = (p: Project) => p.lifecycle !== 'retired' && (p.role === 'owner' || p.memberAgents)

/** The same name however it is typed: full width, half width, large and small letters. */
const sameName = (a: string, b: string) =>
  a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase()

function Decide({
  asked,
  onDecided,
  reload,
}: {
  asked: Connection
  onDecided: (c: Connection) => void
  reload: () => Promise<boolean>
}) {
  const id = useId()
  const me = useWorkspace((s) => s.me)
  const projects = useWorkspace((s) => s.projects)
  const [agents, setAgents] = useState<readonly Agent[]>([])
  const [existing, setExisting] = useState(false)
  const [agentId, setAgentId] = useState<Agent['id'] | null>(null)
  const [name, setName] = useState(asked.name)
  const [from] = useState(() => connectProject(me?.id ?? ''))
  const [roles, setRoles] = useState<ReadonlyMap<ProjectId, GrantRole>>(
    () => new Map(projects.filter((p) => p.id === from && shareable(p)).map((p) => [p.id, 'view'])),
  )
  const [browser, setBrowser] = useState(false)
  const [canCreate, setCanCreate] = useState(false)
  const [days, setDays] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.call('agents.list', {}).then((r) => setAgents(r.agents), reportFailure)
  }, [])

  const namesake = agents.find((a) => sameName(a.name, name))
  const chosen = existing ? (agents.find((a) => a.id === agentId) ?? namesake ?? agents[0]) : undefined
  const inAlready = new Set<string>(chosen?.grants.map((g) => g.projectId))
  const offered = projects.filter((p) => shareable(p) && !inAlready.has(p.id))
  const picked = offered.flatMap((p) => {
    const role = roles.get(p.id)
    return role ? [{ projectId: p.id, role }] : []
  })
  const mayBrowse = picked.some((g) => g.role !== 'view')
  const cameFrom = offered.find((p) => p.id === from)

  const setRole = (projectId: ProjectId, role: GrantRole | null) => {
    const next = new Map(roles)
    if (role) next.set(projectId, role)
    else next.delete(projectId)
    setRoles(next)
  }

  const decide = async (work: () => Promise<Connection>) => {
    setBusy(true)
    try {
      onDecided(await work())
      forgetConnectProject()
    } catch (error) {
      // Not found is the request as often as a project, and only the first changes what is on screen.
      if (failureOf(error).code !== 'not_found' || (await reload())) reportFailure(error)
      setBusy(false)
    }
  }
  const connect = (e: FormEvent) => {
    e.preventDefault()
    const agent: Input<'agents.approve_connection'>['agent'] = chosen
      ? { agentId: chosen.id }
      : { name, canCreateProjects: canCreate }
    void decide(() =>
      api.call('agents.approve_connection', {
        code: asked.code,
        agent,
        grants: picked.map((g) => ({ ...g, browser: browser && g.role !== 'view' })),
        expiresAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : null,
      }),
    )
  }
  const refuse = () => void decide(() => api.call('agents.refuse_connection', { code: asked.code }))

  return (
    <Card>
      <Heading>
        <AgentLabel name={asked.name} system={asked.system} />
        {text.connect.wants}
      </Heading>
      <div className="connect-code">
        <span className="field-label">{text.connect.code}</span>
        <output>{asked.code}</output>
        <p>{text.connect.compare}</p>
      </div>
      <p className="field-hint">
        {text.connect.claimed}
        {text.connect.asked(relativeTime(asked.requestedAt), asked.ip)}
      </p>

      <form className="form connect-form" onSubmit={connect}>
        {agents.length > 0 ? (
          <fieldset className="connect-group">
            <legend className="field-label">{text.connect.connectAs}</legend>
            <label className="check-row">
              <input type="radio" name={`${id}-as`} checked={!existing} onChange={() => setExisting(false)} />
              <span>{text.connect.asNew}</span>
            </label>
            <label className="check-row">
              <input type="radio" name={`${id}-as`} checked={existing} onChange={() => setExisting(true)} />
              <span>{text.connect.asExisting}</span>
            </label>
          </fieldset>
        ) : null}

        {existing && chosen ? (
          <div className="field">
            <label className="field-label" htmlFor={`${id}-agent`}>
              {text.connect.whichAgent}
            </label>
            <select
              className="input select"
              id={`${id}-agent`}
              value={chosen.id}
              onChange={(e) => setAgentId(agents.find((a) => a.id === e.currentTarget.value)?.id ?? null)}
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {text.agents.label(a.name, a.system)}
                </option>
              ))}
            </select>
            <small className="field-hint">
              {text.connect.keeps(chosen.grants.map((g) => `${g.projectName}（${text.roles[g.role] ?? g.role}）`))}
            </small>
          </div>
        ) : (
          <div className="field">
            <label className="field-label" htmlFor={`${id}-name`}>
              {text.agents.name}
            </label>
            <input
              className="input"
              id={`${id}-name`}
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              required
              maxLength={64}
              autoComplete="off"
            />
            {namesake ? <small className="field-hint">{text.connect.namesake(namesake.name)}</small> : null}
          </div>
        )}

        <fieldset className="connect-group">
          <legend className="field-label">{existing ? text.connect.moreProjects : text.connect.projects}</legend>
          {cameFrom ? <p className="field-hint">{text.connect.preticked(cameFrom.name)}</p> : null}
          {offered.length === 0 ? <p className="muted">{text.connect.noProjects}</p> : null}
          <ul className="connect-projects">
            {offered.map((p) => {
              const role = roles.get(p.id)
              return (
                <li key={p.id}>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={role !== undefined}
                      onChange={(e) => setRole(p.id, e.currentTarget.checked ? 'view' : null)}
                    />
                    <span>{p.name}</span>
                  </label>
                  {role ? (
                    <RoleSelect
                      value={role}
                      label={text.agents.roleFor(p.name)}
                      max={maxRoleIn(p)}
                      onChange={(r) => setRole(p.id, r)}
                    />
                  ) : null}
                </li>
              )
            })}
          </ul>
        </fieldset>

        <fieldset className="connect-group">
          <legend className="field-label">{text.connect.more}</legend>
          <label className="check-row">
            <input
              type="checkbox"
              checked={browser && mayBrowse}
              disabled={!mayBrowse}
              onChange={(e) => setBrowser(e.currentTarget.checked)}
            />
            <span>
              {text.browser.allow}
              <small className="field-hint">{mayBrowse ? text.browser.allowHint : text.connect.browserNeeds}</small>
            </span>
          </label>
          {existing ? null : (
            <label className="check-row">
              <input type="checkbox" checked={canCreate} onChange={(e) => setCanCreate(e.currentTarget.checked)} />
              <span>
                {text.agents.canCreate}
                <small className="field-hint">{text.agents.canCreateHint}</small>
              </span>
            </label>
          )}
        </fieldset>

        <div className="field">
          <label className="field-label" htmlFor={`${id}-expiry`}>
            {text.agents.expiry}
          </label>
          <select
            className="input select"
            id={`${id}-expiry`}
            value={days}
            onChange={(e) => setDays(Number(e.currentTarget.value))}
          >
            {expiryChoices.map((d) => (
              <option key={d ?? 0} value={d ?? 0}>
                {d ? text.agents.expiryDays(d) : text.agents.expiryNever}
              </option>
            ))}
          </select>
        </div>

        <div className="connect-actions">
          <button type="submit" className="button primary" disabled={busy}>
            {text.connect.connect}
          </button>
          <button type="button" className="button" disabled={busy} onClick={refuse}>
            {text.connect.notMine}
          </button>
        </div>
        <p className="field-hint">{text.connect.asWhom(me?.displayName ?? '', absoluteTime(asked.expiresAt))}</p>
      </form>
    </Card>
  )
}

function Decided({ found }: { found: Connection }) {
  const { title, body } = text.connect.decided[found.stage === 'waiting' ? 'approved' : found.stage]
  return (
    <Card key={found.stage}>
      <Heading>
        {found.stage === 'refused' ? null : <AgentLabel name={found.name} system={found.system} />}
        {title}
      </Heading>
      <p className="login-lead" role="status">
        {body}
      </p>
      <div className="connect-actions">
        {found.stage === 'refused' ? null : (
          <a className="button" href={settingsPaths.agents}>
            {text.connect.manage}
          </a>
        )}
        <a className="button" href="/">
          {text.connect.open}
        </a>
      </div>
    </Card>
  )
}

import '../../styles/sharing.css'
import '../../styles/connect.css'
import { isComposing } from '@ui-sdk/core'
import { Bot, KeyRound } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { Project } from '../../domain'
import { connectProject } from '../../state/connect'
import { notify, reportFailure } from '../../state/feedback'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { Confirm, CopyField, expiryChoices, type GrantRole, grantRoles, maxRoleIn, RoleSelect } from '../share/parts'
import { AgentWake, type Wakes } from './AgentWake'

type Listing = Output<'agents.list'>
type Agent = Listing['agents'][number]
type Token = Agent['tokens'][number]
type Issued = Output<'agents.issue_token'> & { readonly agentId: string; readonly agentName: string }

const roleOf = (r: string) => text.roles[r] ?? r
/** Someone who just gave the prompt to an agent is waiting to see it here. */
const refreshMs = 5000

/**
 * The person's agents (spec §11). One is connected by giving it a prompt (docs/decisions/18); making one
 * and its token by hand is for tools that cannot follow it. A new token is shown once, with the MCP
 * address and header ready to paste.
 */
export default function AgentSettings() {
  const [listing, setListing] = useState<Listing | null>(null)
  const [wakes, setWakes] = useState<Wakes>({ agents: [], triggers: [] })
  const [issued, setIssued] = useState<Issued | null>(null)
  const reload = useCallback(async () => {
    try {
      const [agents, wake] = await Promise.all([api.call('agents.list', {}), api.call('agents.wakes', {})])
      setListing(agents)
      setWakes(wake)
    } catch (error) {
      reportFailure(error)
    }
  }, [])
  useEffect(() => {
    void reload()
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      api.call('agents.list', {}).then(setListing, () => {
        // The next one may get through; this one was not asked for.
      })
    }
    const timer = setInterval(refresh, refreshMs)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [reload])

  return (
    <>
      <ConnectAgent reload={reload} />
      {listing === null ? (
        <p className="muted">{text.agents.loading}</p>
      ) : listing.agents.length === 0 ? (
        <p className="muted">{text.agents.empty}</p>
      ) : (
        listing.agents
          .toReversed()
          .map((a) => (
            <AgentSection
              key={a.id}
              agent={a}
              wakes={wakes}
              reload={reload}
              issued={issued?.agentId === a.id ? issued : null}
              onIssued={(i) => setIssued(i && { ...i, agentId: a.id, agentName: text.agents.label(a.name, a.system) })}
            />
          ))
      )}
    </>
  )
}

/** The prompt names the address Aina is open at here, since that is one the person can open its link at. */
function ConnectAgent({ reload }: { reload: () => Promise<void> }) {
  const id = useId()
  const me = useWorkspace((s) => s.me)
  const projects = useWorkspace((s) => s.projects)
  const from = connectProject(me?.id ?? '')
  const project = projects.find((p) => p.id === from)
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.connect.title}</h2>
      <p className="lead">{text.connect.lead}</p>
      <div className="connect-steps">
        <CopyField
          label={text.connect.promptLabel}
          value={text.connect.prompt(location.origin)}
          copyLabel={text.connect.copyPrompt}
          multiline
        />
        {project ? <p className="field-hint">{text.connect.willTick(project.name)}</p> : null}
      </div>
      <details className="agent-more">
        <summary>{text.agents.byHand}</summary>
        <CreateAgent reload={reload} />
      </details>
    </section>
  )
}

function CreateAgent({ reload }: { reload: () => Promise<void> }) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formEl = e.currentTarget
    const form = new FormData(formEl)
    const name = String(form.get('name') ?? '').trim()
    if (!name) return
    setBusy(true)
    try {
      await api.call('agents.create', { name, canCreateProjects: form.get('canCreate') === 'on' })
      notify(text.agents.created(name), { type: 'success' })
      formEl.reset()
      await reload()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="account-form" onSubmit={(e) => void submit(e)}>
      <p className="field-hint">{text.agents.createLead}</p>
      <div className="field">
        <label className="field-label" htmlFor={`${id}-name`}>
          {text.agents.name}
        </label>
        <input
          className="input"
          id={`${id}-name`}
          name="name"
          required
          maxLength={64}
          autoComplete="off"
          placeholder={text.agents.namePlaceholder}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
          }}
        />
      </div>
      <label className="check-row">
        <input type="checkbox" name="canCreate" />
        <span>
          {text.agents.canCreate}
          <small className="field-hint">{text.agents.canCreateHint}</small>
        </span>
      </label>
      <div className="form-actions">
        <button type="submit" className="button primary" disabled={busy}>
          {text.agents.create}
        </button>
      </div>
    </form>
  )
}

function AgentSection({
  agent,
  wakes,
  reload,
  issued,
  onIssued,
}: {
  agent: Agent
  wakes: Wakes
  reload: () => Promise<void>
  issued: Issued | null
  onIssued: (issued: Output<'agents.issue_token'> | null) => void
}) {
  const id = useId()
  const [renaming, setRenaming] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const used = agent.tokens.reduce<string | null>(
    (last, { lastUsedAt: at }) => (at !== null && (last === null || at > last) ? at : last),
    null,
  )

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true)
    try {
      const done = await work()
      if (done) notify(done, { type: 'success' })
      await reload()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const update = (input: { name: string; canCreateProjects: boolean }) =>
    run(async () => {
      await api.call('agents.update', { agentId: agent.id, ...input })
      setRenaming(false)
      return text.agents.updated
    })

  return (
    <section className="account-section agent-section" aria-labelledby={`${id}-title`}>
      <div className="agent-head">
        <span className="item-icon" aria-hidden="true">
          <Bot size={18} strokeWidth={1.75} />
        </span>
        {renaming ? (
          <form
            className="agent-rename"
            onSubmit={(e) => {
              e.preventDefault()
              const name = String(new FormData(e.currentTarget).get('name') ?? '').trim()
              if (name) void update({ name, canCreateProjects: agent.canCreateProjects })
            }}
          >
            <input
              className="input"
              name="name"
              aria-label={text.agents.name}
              defaultValue={agent.name}
              required
              maxLength={64}
              // biome-ignore lint/a11y/noAutofocus: the person just asked to rename this agent
              autoFocus
            />
            <button type="submit" className="button small primary" disabled={busy}>
              {text.agents.save}
            </button>
            <button type="button" className="button small" onClick={() => setRenaming(false)}>
              {text.agents.cancel}
            </button>
          </form>
        ) : (
          <h2 id={`${id}-title`}>{text.agents.label(agent.name, agent.system)}</h2>
        )}
        <span className="agent-head-actions">
          {renaming ? null : (
            <button type="button" className="button small ghost" onClick={() => setRenaming(true)}>
              {text.agents.rename}
            </button>
          )}
          <button type="button" className="button small danger" disabled={busy} onClick={() => setConfirming(true)}>
            {text.agents.revoke}
          </button>
        </span>
      </div>
      <p className="lead">{used ? text.agents.tokenUsed(relativeTime(used), null) : text.agents.neverConnected}</p>
      <label className="check-row">
        <input
          type="checkbox"
          checked={agent.canCreateProjects}
          disabled={busy}
          onChange={(e) => void update({ name: agent.name, canCreateProjects: e.currentTarget.checked })}
        />
        <span>
          {text.agents.canCreate}
          <small className="field-hint">{text.agents.canCreateHint}</small>
        </span>
      </label>

      <Grants agent={agent} busy={busy} run={run} />
      <details className="agent-more">
        <summary>{text.agents.details}</summary>
        <p className="field-hint">{text.agents.since(absoluteTime(agent.createdAt))}</p>
        <Tokens agent={agent} busy={busy} run={run} onIssued={onIssued} />
      </details>
      {issued ? <IssuedToken issued={issued} onDone={() => onIssued(null)} /> : null}
      <AgentWake agent={agent} name={text.agents.label(agent.name, agent.system)} wakes={wakes} reload={reload} />

      <Confirm
        open={confirming}
        title={text.agents.revokeTitle(agent.name)}
        body={text.agents.revokeBody}
        confirm={text.agents.revokeConfirm}
        danger
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false)
          void run(async () => {
            await api.call('agents.revoke', { agentId: agent.id })
            return text.agents.revoked(agent.name)
          })
        }}
      />
    </section>
  )
}

type Run = (work: () => Promise<string | null>) => Promise<void>

function Grants({ agent, busy, run }: { agent: Agent; busy: boolean; run: Run }) {
  const id = useId()
  const projects = useWorkspace((s) => s.projects)
  const [projectId, setProjectId] = useState('')
  const [role, setRole] = useState<GrantRole>('use')
  const granted = new Set<string>(agent.grants.map((g) => g.projectId))
  const open = projects.filter((p) => !granted.has(p.id) && p.lifecycle !== 'retired')
  const chosen = open.find((p) => p.id === projectId)
  const max = chosen ? maxRoleIn(chosen) : 'develop'
  const effectiveRole = grantRoles.indexOf(role) > grantRoles.indexOf(max) ? max : role

  const set = (pid: Project['id'], name: string, r: GrantRole | null) =>
    run(async () => {
      await api.call('agents.set_grant', { agentId: agent.id, projectId: pid, role: r })
      return r === null ? text.agents.grantRemoved(name) : text.agents.granted(name)
    })

  return (
    <div className="agent-block">
      <h3 className="field-label">{text.agents.grantsTitle}</h3>
      {agent.grants.length === 0 ? (
        <p className="muted">{open.length === 0 ? text.agents.nothingToGrant : text.agents.grantsEmpty}</p>
      ) : (
        <ul className="item-list" aria-label={`${agent.name}：${text.agents.grantsTitle}`}>
          {agent.grants.map((g) => {
            const project = projects.find((p) => p.id === g.projectId)
            return (
              <li key={g.projectId} className="item">
                <span className="item-main">
                  <span className="item-title">{g.projectName}</span>
                  {g.effectiveRole === null ? (
                    <span className="item-meta">{text.agents.grantShutOut}</span>
                  ) : g.effectiveRole !== g.role ? (
                    <span className="item-meta">{text.agents.grantLimited(roleOf(g.effectiveRole))}</span>
                  ) : null}
                  {g.role === 'view' ? null : (
                    <label className="grant-browser">
                      <input
                        type="checkbox"
                        checked={g.browser}
                        disabled={busy}
                        aria-label={text.browser.allowOf(g.projectName)}
                        onChange={(e) => {
                          const allowed = e.currentTarget.checked
                          void run(async () => {
                            await api.call('agents.set_browser', { agentId: agent.id, projectId: g.projectId, allowed })
                            return (allowed ? text.browser.allowed : text.browser.disallowed)(g.projectName)
                          })
                        }}
                      />
                      {text.browser.allow}
                    </label>
                  )}
                </span>
                <span className="item-actions">
                  <RoleSelect
                    value={g.role}
                    label={text.agents.roleFor(g.projectName)}
                    disabled={busy}
                    max={project ? maxRoleIn(project) : g.role}
                    onChange={(r) => void set(g.projectId, g.projectName, r)}
                  />
                  <button
                    type="button"
                    className="button small"
                    disabled={busy}
                    aria-label={text.agents.removeGrant(g.projectName)}
                    onClick={() => void set(g.projectId, g.projectName, null)}
                  >
                    {text.share.remove}
                  </button>
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {agent.grants.some((g) => g.role !== 'view') ? <p className="field-hint">{text.browser.allowHint}</p> : null}
      {open.length === 0 ? null : (
        <form
          className="share-add-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (chosen) void set(chosen.id, chosen.name, effectiveRole).then(() => setProjectId(''))
          }}
        >
          <select
            className="input select"
            aria-label={`${agent.name}：${text.agents.project}`}
            id={`${id}-project`}
            value={projectId}
            onChange={(e) => setProjectId(e.currentTarget.value)}
          >
            <option value="">{text.agents.chooseProject}</option>
            {open.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <RoleSelect value={effectiveRole} label={`${agent.name}：${text.share.role}`} max={max} onChange={setRole} />
          <button type="submit" className="button" disabled={busy || !chosen}>
            {text.agents.grant}
          </button>
        </form>
      )}
    </div>
  )
}

function tokenScope(t: Token): string {
  if (t.projects === 'all') return text.agents.tokenAll
  return text.agents.tokenOnly(t.projects.map((p) => `「${p.name ?? text.agents.tokenUnknownProject}」`).join('、'))
}

function Tokens({
  agent,
  busy,
  run,
  onIssued,
}: {
  agent: Agent
  busy: boolean
  run: Run
  onIssued: (issued: Output<'agents.issue_token'>) => void
}) {
  const id = useId()
  const [scope, setScope] = useState<'all' | 'some'>('all')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<string | null>(null)

  const issue = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formEl = e.currentTarget
    const form = new FormData(formEl)
    const days = Number(form.get('expiry') ?? 0)
    const projects =
      scope === 'all' ? ('all' as const) : agent.grants.filter((g) => picked.has(g.projectId)).map((g) => g.projectId)
    if (projects !== 'all' && projects.length === 0) {
      setProblem(text.agents.scopePick)
      return
    }
    setProblem(null)
    await run(async () => {
      const issued = await api.call('agents.issue_token', {
        agentId: agent.id,
        name: String(form.get('name') ?? '').trim() || null,
        projects,
        expiresAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : null,
      })
      formEl.reset()
      setScope('all')
      setPicked(new Set())
      onIssued(issued)
      return null
    })
  }

  return (
    <div className="agent-block">
      <h3 className="field-label">{text.agents.tokensTitle}</h3>
      {agent.tokens.length === 0 ? (
        <p className="muted">{text.agents.tokensEmpty}</p>
      ) : (
        <ul className="item-list" aria-label={`${agent.name}：${text.agents.tokensTitle}`}>
          {agent.tokens.map((t) => {
            const name = t.name ?? text.agents.tokenUnnamed
            return (
              <li key={t.id} className="item">
                <span className="item-icon" aria-hidden="true">
                  <KeyRound size={16} strokeWidth={1.75} />
                </span>
                <span className="item-main">
                  <span className="item-title">
                    {name}
                    {t.expired ? <span className="badge danger">{text.agents.tokenExpired}</span> : null}
                  </span>
                  <span className="item-meta">
                    {tokenScope(t)} ·{' '}
                    {t.expiresAt ? text.agents.tokenExpires(absoluteTime(t.expiresAt)) : text.agents.tokenNoExpiry}
                  </span>
                  <span className="item-meta">
                    {t.lastUsedAt
                      ? text.agents.tokenUsed(relativeTime(t.lastUsedAt), t.lastUsedFrom)
                      : text.agents.tokenNeverUsed}{' '}
                    · {text.agents.tokenCreated(absoluteTime(t.createdAt))}
                  </span>
                </span>
                <span className="item-actions">
                  <button
                    type="button"
                    className="button small danger"
                    disabled={busy}
                    aria-label={text.agents.revokeTokenOf(name)}
                    onClick={() =>
                      void run(async () => {
                        await api.call('agents.revoke_token', { tokenId: t.id })
                        return text.agents.tokenRevoked
                      })
                    }
                  >
                    {text.agents.revokeToken}
                  </button>
                </span>
              </li>
            )
          })}
        </ul>
      )}

      <form className="token-form" onSubmit={(e) => void issue(e)} aria-labelledby={`${id}-issue`}>
        <h4 id={`${id}-issue`} className="field-label">
          {text.agents.issueTitle}
        </h4>
        <div className="field">
          <label className="field-label" htmlFor={`${id}-name`}>
            {text.agents.tokenName}
          </label>
          <input
            className="input"
            id={`${id}-name`}
            name="name"
            maxLength={64}
            autoComplete="off"
            placeholder={text.agents.tokenNamePlaceholder}
          />
        </div>
        <fieldset className="token-scope" aria-describedby={problem ? `${id}-problem` : undefined}>
          <legend className="field-label">{text.agents.scope}</legend>
          <label className="check-row">
            <input type="radio" name={`${id}-scope`} checked={scope === 'all'} onChange={() => setScope('all')} />
            <span>{text.agents.scopeAll}</span>
          </label>
          <label className="check-row">
            <input
              type="radio"
              name={`${id}-scope`}
              checked={scope === 'some'}
              disabled={agent.grants.length === 0}
              onChange={() => setScope('some')}
            />
            <span>
              {text.agents.scopeSome}
              {agent.grants.length === 0 ? <small className="field-hint">{text.agents.scopeNeedsGrant}</small> : null}
            </span>
          </label>
          {scope === 'some' ? (
            <div className="token-projects">
              {agent.grants.map((g) => (
                <label key={g.projectId} className="check-row">
                  <input
                    type="checkbox"
                    checked={picked.has(g.projectId)}
                    onChange={(e) => {
                      const next = new Set(picked)
                      if (e.currentTarget.checked) next.add(g.projectId)
                      else next.delete(g.projectId)
                      setPicked(next)
                    }}
                  />
                  <span>{g.projectName}</span>
                </label>
              ))}
            </div>
          ) : null}
          {problem ? (
            <p className="field-error" id={`${id}-problem`}>
              {problem}
            </p>
          ) : null}
        </fieldset>
        <div className="field">
          <label className="field-label" htmlFor={`${id}-expiry`}>
            {text.agents.expiry}
          </label>
          <select className="input select" id={`${id}-expiry`} name="expiry" defaultValue="90">
            {expiryChoices.map((d) => (
              <option key={d ?? 0} value={d ?? 0}>
                {d ? text.agents.expiryDays(d) : text.agents.expiryNever}
              </option>
            ))}
          </select>
        </div>
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={busy}>
            {text.agents.issue}
          </button>
        </div>
      </form>
    </div>
  )
}

/** The secret, once, and the ways to paste it into an AI tool: URL and header, JSON config, a CLI line. */
function IssuedToken({ issued, onDone }: { issued: Issued; onDone: () => void }) {
  const id = useId()
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    ref.current?.focus({ preventScroll: true })
  }, [])
  const header = `Authorization: Bearer ${issued.token}`
  const config = JSON.stringify(
    {
      mcpServers: {
        aina: { type: 'http', url: issued.mcpUrl, headers: { Authorization: `Bearer ${issued.token}` } },
      },
    },
    null,
    2,
  )
  const command = `claude mcp add --transport http aina ${issued.mcpUrl} --header "${header}"`
  return (
    <section ref={ref} tabIndex={-1} className="issued-token" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="issued-title">
        {text.agents.issuedTitle}：{issued.agentName}
      </h3>
      <p className="issued-warning">{text.agents.issuedOnce}</p>
      <CopyField label={text.agents.mcpUrl} value={issued.mcpUrl} copyLabel={text.agents.copyUrl} />
      <CopyField label={text.agents.header} value={header} copyLabel={text.agents.copyHeader} />
      <CopyField label={text.agents.token} value={issued.token} copyLabel={text.agents.copyToken} />
      <div>
        <CopyField label={text.agents.configJson} value={config} copyLabel={text.agents.copyConfig} multiline />
        <small className="field-hint">{text.agents.configHint}</small>
      </div>
      <CopyField label={text.agents.claudeCode} value={command} copyLabel={text.agents.copyCommand} />
      <div className="form-actions">
        <button type="button" className="button" onClick={onDone}>
          {text.agents.done}
        </button>
      </div>
    </section>
  )
}

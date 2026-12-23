import {
  AinaIcon,
  Badge,
  Button,
  Dialog,
  DialogClose,
  Field,
  Form,
  Inline,
  Input,
  List,
  ListItem,
  MenuItem,
  RadioGroup,
  Select,
} from '@aina/ui'
import '../../styles/sharing.css'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { type AgentAccess, agentAccesses, agentLimit, chosenFor, type Project, usableBy } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { AgentAvatar, Fold, faceOf, SettingRow, SwitchRow } from '../parts'
import { Confirm, CopyField, expiryChoices } from '../share/parts'
import { MoreMenu, Reading, Section, useReading } from './parts'

type Listing = Output<'agents.list'>
type Agent = Listing['agents'][number]
type Token = Agent['tokens'][number]
type Issued = Output<'agents.issue_token'> & { readonly agentId: string; readonly agentName: string }

/** Someone who just gave the prompt to an agent is waiting to see it here. */
const refreshMs = 5000

/**
 * The person's agents (spec §11). One is connected by giving it a prompt (docs/decisions/18); making one
 * and its token by hand is for tools that cannot follow it. A new token is shown once, with the MCP
 * address and header ready to paste.
 */
export default function AgentSettings() {
  const [listing, setListing] = useState<Listing | null>(null)
  const [issued, setIssued] = useState<Issued | null>(null)
  const reading = useReading(
    useCallback(async () => {
      setListing(await api.call('agents.list', {}))
    }, []),
  )
  const reload = reading.again
  useEffect(() => {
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
  }, [])

  const [connecting, setConnecting] = useState(false)
  const agents = listing?.agents.toReversed() ?? []
  if (listing === null) return <Reading of={reading} />
  if (agents.length === 0)
    return (
      <Section title={text.connect.title} lead={text.connect.lead}>
        <ConnectAgent reload={reload} />
      </Section>
    )
  return (
    <Section
      lead={text.agents.reach}
      action={
        <Button aria-expanded={connecting} onClick={() => setConnecting(!connecting)}>
          {text.agents.connectAnother}
        </Button>
      }
    >
      {connecting ? (
        <div className="agent-connect" data-aina-on="side">
          <p>{text.connect.lead}</p>
          <ConnectAgent reload={reload} />
        </div>
      ) : null}
      <ul className="agent-list">
        {agents.map((a) => (
          <AgentSection
            key={a.id}
            agent={a}
            alone={agents.length === 1}
            reload={reload}
            issued={issued?.agentId === a.id ? issued : null}
            onIssued={(i) => setIssued(i && { ...i, agentId: a.id, agentName: text.agents.label(a.name, a.system) })}
          />
        ))}
      </ul>
    </Section>
  )
}

/** The prompt names the address Aina is open at here, since that is one the person can open its link at. */
function ConnectAgent({ reload }: { reload: () => Promise<void> }) {
  return (
    <div className="agent-prompt">
      <CopyField
        label={text.connect.promptLabel}
        value={text.connect.prompt(location.origin)}
        copyLabel={text.connect.copyPrompt}
        multiline
        labelled
      />
      <div className="agent-address-only">
        <p className="aina-hint">{text.connect.addressOnly}</p>
        <CopyField
          label={text.agents.mcpUrl}
          value={`${location.origin}/mcp`}
          copyLabel={text.agents.copyUrl}
          labelled
        />
      </div>
      <Fold title={text.agents.byHand}>
        <CreateAgent reload={reload} />
      </Fold>
    </div>
  )
}

function CreateAgent({ reload }: { reload: () => Promise<void> }) {
  const submit = async (form: FormData, formEl: HTMLFormElement) => {
    const name = String(form.get('name') ?? '').trim()
    if (!name) return
    try {
      await api.call('agents.create', { name })
      notify(text.agents.created(name), { type: 'success' })
      formEl.reset()
      await reload()
    } catch (error) {
      reportFailure(error)
    }
  }
  return (
    <Form className="agent-by-hand" onSubmit={submit}>
      <Field label={text.agents.name} hint={text.agents.createLead}>
        <Input name="name" required maxLength={64} autoComplete="off" placeholder={text.agents.namePlaceholder} />
      </Field>
      <Button type="submit">{text.agents.create}</Button>
    </Form>
  )
}

function AgentSection({
  agent,
  alone,
  reload,
  issued,
  onIssued,
}: {
  agent: Agent
  /** The only one there is. It opens by itself, as there is nothing to choose from. */
  alone: boolean
  reload: () => Promise<void>
  issued: Issued | null
  onIssued: (issued: Output<'agents.issue_token'> | null) => void
}) {
  const id = useId()
  const me = useWorkspace((s) => s.me)
  const [open, setOpen] = useState(alone)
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
  /** Back to the button whose menu asked for the name, which is there again only once this is drawn. */
  const endRenaming = () => {
    flushSync(() => setRenaming(false))
    document.getElementById(`${id}-more`)?.focus()
  }
  const update = (change: { name?: string; canCreateProjects?: boolean; canBrowse?: boolean }) =>
    run(async () => {
      const { id: agentId, name, canCreateProjects, canBrowse } = agent
      await api.call('agents.update', { agentId, name, canCreateProjects, canBrowse, ...change })
      if (change.name !== undefined) endRenaming()
      return text.agents.updated
    })

  return (
    <li className="agent-section">
      <div className="agent-head" data-open={open || undefined}>
        {me ? <AgentAvatar agent={{ ...agent, owner: faceOf(me) }} size={40} beside /> : null}
        {renaming ? (
          <Form
            className="setting-rename"
            onSubmit={(form) => {
              const name = String(form.get('name') ?? '').trim()
              return name ? update({ name }) : undefined
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              // The dialog around it stays open.
              e.preventDefault()
              e.stopPropagation()
              endRenaming()
            }}
          >
            <Input
              name="name"
              aria-label={text.agents.name}
              defaultValue={agent.name}
              required
              maxLength={64}
              autoComplete="off"
              autoFocus
            />
            <Button onClick={endRenaming}>{text.agents.cancel}</Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {text.agents.save}
            </Button>
          </Form>
        ) : (
          <>
            <div className="agent-words">
              <h3>
                <button
                  type="button"
                  id={`${id}-name`}
                  className="aina-item-title"
                  aria-expanded={open}
                  aria-controls={`${id}-more-of`}
                  aria-describedby={`${id}-meta`}
                  onClick={() => setOpen(!open)}
                >
                  {agent.name}
                </button>
              </h3>
              <p className="aina-meta" id={`${id}-meta`}>
                {agent.system && agent.system !== agent.name ? `${agent.system} · ` : null}
                {used ? text.agents.tokenUsed(relativeTime(used), null) : text.agents.neverConnected}
                {agent.projectScope === 'listed' ? ` · ${text.agents.onlySome}` : null}
                {agent.personas.length ? ` · ${text.agents.personas.count(agent.personas.length)}` : null}
              </p>
            </div>
            <AinaIcon name="alt-arrow-down" className="agent-open" />
            <MoreMenu id={`${id}-more`} label={text.settings.more(agent.name)}>
              <MenuItem onSelect={() => setRenaming(true)}>
                <AinaIcon name="pen" />
                {text.agents.rename}
              </MenuItem>
              {agent.image ? (
                <MenuItem
                  onSelect={() =>
                    void run(async () => {
                      await api.call('agents.remove_avatar', { agentId: agent.id })
                      return text.agents.avatarRemoved(agent.name)
                    })
                  }
                >
                  <AinaIcon name="user-circle" />
                  {text.agents.removeAvatar}
                </MenuItem>
              ) : null}
              <MenuItem danger onSelect={() => setConfirming(true)}>
                <AinaIcon name="trash-bin-minimalistic" />
                {text.agents.revoke}
              </MenuItem>
            </MoreMenu>
          </>
        )}
      </div>
      <Personas agent={agent} busy={busy} run={run} />
      <div className="agent-more-of" id={`${id}-more-of`} hidden={!open && !issued}>
        <Reach agent={agent} reload={reload} />
        <SwitchRow
          title={text.agents.canBrowse}
          hint={text.agents.canBrowseHint}
          checked={agent.canBrowse}
          disabled={busy}
          onChange={(canBrowse) => update({ canBrowse })}
        />
        <SwitchRow
          title={text.agents.canCreate}
          hint={text.agents.canCreateHint}
          checked={agent.canCreateProjects}
          disabled={busy}
          onChange={(canCreateProjects) => update({ canCreateProjects })}
        />
        <Tokens agent={agent} busy={busy} run={run} onIssued={onIssued} />
        {issued ? <IssuedToken issued={issued} onDone={() => onIssued(null)} /> : null}
        <p className="agent-since">{text.agents.since(absoluteTime(agent.createdAt))}</p>
      </div>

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
    </li>
  )
}

type Run = (work: () => Promise<string | null>) => Promise<void>

/** How many stand under a connection before the rest are asked for. */
const fewPersonas = 5

/** The AI partners behind one connection, as a tree under it (docs/decisions/44). */
function Personas({ agent, busy, run }: { agent: Agent; busy: boolean; run: Run }) {
  const id = useId()
  const [all, setAll] = useState(false)
  const [removing, setRemoving] = useState<Agent['personas'][number] | null>(null)
  const t = text.agents.personas
  const { personas } = agent
  if (personas.length === 0) return null
  return (
    <div className="agent-tree">
      <ul id={id} aria-label={t.under(agent.name)}>
        {(all ? personas : personas.slice(0, fewPersonas)).map((p) => (
          <li key={p.id}>
            <AgentAvatar agent={p} size={28} beside />
            <div className="agent-words">
              <h4>{p.name}</h4>
              <p className="aina-meta">{text.agents.tokenUsed(relativeTime(p.lastUsedAt), null)}</p>
            </div>
            <MoreMenu label={text.settings.more(p.name)}>
              {p.image ? (
                <MenuItem
                  disabled={busy}
                  onSelect={() =>
                    void run(async () => {
                      await api.call('agents.remove_persona_avatar', { personaId: p.id })
                      return text.agents.avatarRemoved(p.name)
                    })
                  }
                >
                  <AinaIcon name="user-circle" />
                  {text.agents.removeAvatar}
                </MenuItem>
              ) : null}
              <MenuItem danger disabled={busy} onSelect={() => setRemoving(p)}>
                <AinaIcon name="trash-bin-minimalistic" />
                {text.agents.revoke}
              </MenuItem>
            </MoreMenu>
          </li>
        ))}
      </ul>
      {personas.length > fewPersonas ? (
        <button
          type="button"
          className="link-button"
          aria-expanded={all}
          aria-controls={id}
          onClick={() => setAll(!all)}
        >
          {all ? t.showFew : t.showAll(personas.length)}
        </button>
      ) : null}
      <Confirm
        open={removing !== null}
        title={text.agents.revokeTitle(removing?.name ?? '')}
        body={t.removeBody}
        confirm={text.agents.revokeConfirm}
        danger
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          setRemoving(null)
          if (!removing) return
          void run(async () => {
            await api.call('agents.remove_persona', { personaId: removing.id })
            return text.agents.revoked(removing.name)
          })
        }}
      />
    </div>
  )
}

/**
 * Which projects this agent is for, and what it may do in each (docs/decisions/45). Shown as chosen from
 * the press on; the listing follows once the server has it.
 */
function Reach({ agent, reload }: { agent: Agent; reload: () => Promise<void> }) {
  const projects = useWorkspace((s) => s.projects)
  const [asked, setAsked] = useState<{ scope?: Agent['projectScope']; access: ReadonlyMap<string, AgentAccess> }>({
    access: new Map(),
  })
  const [open, setOpen] = useState(false)
  /** What became of the list by the last change of scope made here. */
  const [became, setBecame] = useState<string | null>(null)
  const scope = asked.scope ?? agent.projectScope

  const send = async (work: () => Promise<unknown>, done?: string) => {
    try {
      await work()
      if (done) notify(done, { type: 'success' })
      await reload()
    } catch (error) {
      reportFailure(error)
    }
    setAsked({ access: new Map() })
  }
  const setScope = (next: Agent['projectScope']) => {
    setAsked((a) => ({ ...a, scope: next }))
    setBecame(agent.hasProjectList ? text.agentReach.listRestored : text.agentReach.listStarted)
    if (next === 'listed') setOpen(true)
    void send(() => api.call('agents.set_scope', { agentId: agent.id, scope: next }), text.agents.updated)
  }
  const setAccess = (p: Project, access: AgentAccess) => {
    setAsked((a) => ({ ...a, access: new Map(a.access).set(p.id, access) }))
    setBecame(null)
    void send(
      () => api.call('agents.set_project_access', { agentId: agent.id, projectId: p.id, access }),
      text.agentReach.saved(p.name),
    )
  }

  return (
    <div className="agent-reach">
      <RadioGroup
        label={text.agentReach.label}
        value={scope}
        onChange={setScope}
        options={[
          { value: 'all', label: text.agentReach.all },
          { value: 'listed', label: text.agentReach.listed },
        ]}
      />
      {scope === 'listed' ? (
        <p className="aina-hint">
          {became}
          {text.agentReach.listedHint}
        </p>
      ) : null}
      <Fold
        title={text.agentReach.projects}
        count={text.agentReach.usable(projects.filter((p) => usableBy(agent, p)).length)}
        open={open}
        onToggle={setOpen}
      >
        <p className="aina-hint">{text.agentReach.hint}</p>
        <ul className="agent-reach-list" aria-label={`${agent.name}：${text.agentReach.projects}`}>
          {projects.map((p) => {
            const limit = agentLimit(p)
            return (
              <li key={p.id}>
                <span>
                  <bdi>{p.name}</bdi>
                  {limit ? <span className="aina-hint">{text.agentReach.limit[limit]}</span> : null}
                </span>
                <select
                  className="aina-input aina-select"
                  aria-label={text.agentReach.of(p.name)}
                  value={asked.access.get(p.id) ?? chosenFor(agent, p)}
                  onChange={(e) => setAccess(p, e.currentTarget.value as AgentAccess)}
                >
                  {agentAccesses.map((a) => (
                    <option key={a} value={a}>
                      {text.agentAccess[a]}
                    </option>
                  ))}
                </select>
              </li>
            )
          })}
        </ul>
      </Fold>
    </div>
  )
}

/** Only tokens made before an agent had its own setting are for some projects. */
function tokenScope(t: Token): string | null {
  if (t.projects === 'all') return null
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
  const [issuing, setIssuing] = useState(false)
  return (
    <div className="agent-tokens">
      <SettingRow title={text.agents.tokensTitle} hint={text.agents.tokensHint}>
        {(tied) => (
          <Button {...tied} aria-label={text.agents.issue} onClick={() => setIssuing(true)}>
            {text.agents.issue}
          </Button>
        )}
      </SettingRow>
      {agent.tokens.length ? (
        <List label={`${agent.name}：${text.agents.tokensTitle}`}>
          {agent.tokens.map((t) => {
            const name = t.name ?? text.agents.tokenUnnamed
            return (
              <ListItem
                key={t.id}
                icon={<AinaIcon name="key-minimalistic" />}
                title={
                  <>
                    {name} {t.expired ? <Badge tone="danger">{text.agents.tokenExpired}</Badge> : null}
                  </>
                }
                meta={
                  <>
                    {tokenScope(t) ? `${tokenScope(t)} · ` : null}
                    {t.expiresAt ? text.agents.tokenExpires(absoluteTime(t.expiresAt)) : text.agents.tokenNoExpiry}
                    <br />
                    {t.lastUsedAt
                      ? text.agents.tokenUsed(relativeTime(t.lastUsedAt), t.lastUsedFrom)
                      : text.agents.tokenNeverUsed}{' '}
                    · {text.agents.tokenCreated(absoluteTime(t.createdAt))}
                  </>
                }
                actions={
                  <Button
                    variant="ghost"
                    danger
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
                  </Button>
                }
              />
            )
          })}
        </List>
      ) : null}
      <Dialog title={text.agents.issueTitle(agent.name)} open={issuing} onOpenChange={setIssuing}>
        <IssueToken
          agent={agent}
          run={run}
          onIssued={(issued) => {
            setIssuing(false)
            onIssued(issued)
          }}
        />
      </Dialog>
    </div>
  )
}

function IssueToken({
  agent,
  run,
  onIssued,
}: {
  agent: Agent
  run: Run
  onIssued: (issued: Output<'agents.issue_token'>) => void
}) {
  const issue = (form: FormData) => {
    const days = Number(form.get('expiry') ?? 0)
    return run(async () => {
      const issued = await api.call('agents.issue_token', {
        agentId: agent.id,
        name: String(form.get('name') ?? '').trim() || null,
        expiresAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : null,
      })
      onIssued(issued)
      return null
    })
  }

  return (
    <Form onSubmit={issue}>
      <Field label={text.agents.tokenName}>
        <Input name="name" maxLength={64} autoComplete="off" placeholder={text.agents.tokenNamePlaceholder} />
      </Field>
      <Field label={text.agents.expiry}>
        <Select name="expiry" defaultValue="90">
          {expiryChoices.map((d) => (
            <option key={d ?? 0} value={d ?? 0}>
              {d ? text.agents.expiryDays(d) : text.agents.expiryNever}
            </option>
          ))}
        </Select>
      </Field>
      <Inline end>
        <DialogClose>{text.agents.cancel}</DialogClose>
        <Button type="submit" variant="primary">
          {text.agents.issue}
        </Button>
      </Inline>
    </Form>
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
      <div>
        <h4 id={`${id}-title`}>
          {text.agents.issuedTitle}：{issued.agentName}
        </h4>
        <p>{text.agents.issuedOnce}</p>
      </div>
      <CopyField label={text.agents.mcpUrl} value={issued.mcpUrl} copyLabel={text.agents.copyUrl} />
      <CopyField label={text.agents.header} value={header} copyLabel={text.agents.copyHeader} />
      <CopyField label={text.agents.token} value={issued.token} copyLabel={text.agents.copyToken} />
      <div>
        <CopyField label={text.agents.configJson} value={config} copyLabel={text.agents.copyConfig} multiline />
        <p className="aina-hint">{text.agents.configHint}</p>
      </div>
      <CopyField label={text.agents.claudeCode} value={command} copyLabel={text.agents.copyCommand} />
      <Button onClick={onDone}>{text.agents.done}</Button>
    </section>
  )
}

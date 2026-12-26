import { Button, ButtonLink, Checkbox, Field, Form, Input, Loading, RadioGroup, Select } from '@aina/ui'
import '../styles/auth.css'
import '../styles/connect.css'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { api } from '../api/client'
import type { Input as InputOf, Output } from '../api/contract'
import { agentLimit, type Project, usableBy } from '../domain'
import { codeInAddress, goToConnect, useConnectCode } from '../state/connect'
import { failureOf, reportFailure } from '../state/feedback'
import { settingsPaths } from '../state/router'
import { watchSettled } from '../state/settled'
import { useWorkspace } from '../state/workspace'
import { text } from '../text'
import { absoluteTime, relativeTime } from './format'
import { AgentAvatar, Fold, faceOf, StrangerAvatar } from './parts'
import { expiryChoices } from './share/parts'
import { Placed } from './slot'

type Connection = Output<'agents.open_connection'>
type Agent = Output<'agents.list'>['agents'][number]

const pollMs = 2000

/**
 * Where a person decides on an agent that asked to be connected (docs/decisions/18), or a tool that sent
 * the browser here by the authorization address (docs/decisions/43). Either way the link leads here, and
 * what is asked for is read by the code in the address, once the person is logged in.
 */
export default function ConnectPage() {
  const code = useConnectCode()
  return code === null ? <AskCode missing={null} onCode={goToConnect} /> : <Requested key={code} code={code} />
}

/** The one request this address names. */
function Requested({ code }: { code: string }) {
  const [found, setFound] = useState<Connection | null>(null)
  const [missing, setMissing] = useState(false)

  /** true when the request is still there for this person. `quiet`: nobody asked, and it is asked again soon. */
  const load = useCallback(
    async ({ quiet = false } = {}): Promise<boolean> => {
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
        return false
      }
    },
    [code],
  )

  useEffect(() => {
    void load()
  }, [load])

  /** The agent picks its token up within seconds of the approval. */
  const waiting = found?.stage === 'approved' && !missing
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void load({ quiet: true }), pollMs)
    return () => clearInterval(timer)
  }, [waiting, load])

  if (missing) {
    const late = found?.returnsTo ? 'lateTool' : 'late'
    // The same code typed again goes to the address the page is at already, so it is only asked for again.
    const again = (typed: string) => {
      goToConnect(typed)
      if (codeInAddress() === code) void load()
    }
    return <AskCode missing={found?.stage === 'approved' ? late : 'gone'} onCode={again} />
  }
  if (found === null) {
    return (
      <Card>
        <Loading of="list">{text.main.loading}</Loading>
      </Card>
    )
  }
  if (found.stage === 'waiting') return <Decide key={found.code} asked={found} onDecided={setFound} reload={load} />
  return <Decided found={found} />
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <main className="entry">
      <div className="entry-paper" data-page="connect">
        {children}
      </div>
    </main>
  )
}

/** The page changes under the person, so what it says now is read out and is where the keyboard goes on. */
function Heading({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <h1 className="entry-title" ref={ref} tabIndex={-1}>
      {children}
    </h1>
  )
}

function AskCode({
  missing,
  onCode,
}: {
  missing: keyof typeof text.connect.missing | null
  onCode: (typed: string) => void
}) {
  const submit = (form: FormData) => {
    const typed = String(form.get('request') ?? '').trim()
    if (typed) onCode(typed)
  }
  return (
    <Card>
      <img className="entry-brand" src="/icon.png" alt="" width={40} height={40} />
      <Heading>{missing ? text.connect.missing[missing].title : text.connect.codeTitle}</Heading>
      <p className="entry-lead">{missing ? text.connect.missing[missing].body : text.connect.codeLead}</p>
      <Form onSubmit={submit}>
        <Field label={text.connect.code}>
          <Input
            className="connect-code-input"
            // iCloud Passwords offers one-time codes in a field named “code”.
            name="request"
            required
            maxLength={40}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            placeholder="XXXX-XXXX"
          />
        </Field>
        <Button type="submit" variant="primary" wide>
          {text.connect.codeSubmit}
        </Button>
      </Form>
      <ButtonLink href="/" variant="ghost" wide>
        {text.connect.open}
      </ButtonLink>
    </Card>
  )
}

/** Both are the agent's own words, so each stays in its own direction whatever script it is in. */
function AgentLabel({ name, system }: { name: string; system: string }) {
  return (
    <strong className="connect-name">
      <bdi>{name}</bdi>
      {system === name ? null : (
        <>
          {' on '}
          <bdi>{system}</bdi>
        </>
      )}
    </strong>
  )
}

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
  const me = useWorkspace((s) => s.me)
  const [agents, setAgents] = useState<readonly Agent[]>([])
  /** The agent of theirs this one carries on as; null for a new one. */
  const [agentId, setAgentId] = useState<Agent['id'] | null>(null)
  const [name, setName] = useState(asked.name)
  const [days, setDays] = useState(0)
  /** Which projects a new agent is for. One carried on keeps its own. */
  const [scope, setScope] = useState<'all' | 'listed'>('all')
  const [picked, setPicked] = useState<ReadonlySet<Project['id']>>(new Set())
  const [unpicked, setUnpicked] = useState(false)
  const projects = useWorkspace((s) => s.projects)
  const list = useRef<HTMLFieldSetElement>(null)
  const [busy, setBusy] = useState<'connect' | 'refuse' | null>(null)
  /** Whether a press on「連接」is taken. Nothing looks different; the attribute is for what drives the page. */
  const [settled, setSettled] = useState(false)
  const meant = useRef(false)
  const [early, setEarly] = useState(false)
  useEffect(
    () =>
      watchSettled((now) => {
        meant.current = now
        setSettled(now)
      }),
    [],
  )

  useEffect(() => {
    api.call('agents.list', {}).then((r) => setAgents(r.agents), reportFailure)
  }, [])

  const namesake = agents.find((a) => sameName(a.name, name))
  const chosen = agents.find((a) => a.id === agentId)
  const reach = () => {
    if (chosen?.projectScope === 'listed')
      return text.connect.reachKept(projects.filter((p) => usableBy(chosen, p)).length)
    return chosen || scope === 'all' ? text.connect.reach : text.connect.reachListed
  }

  const decide = async (what: typeof busy, work: () => Promise<Connection>) => {
    setBusy(what)
    try {
      onDecided(await work())
    } catch (error) {
      if (failureOf(error).code !== 'not_found' || (await reload())) reportFailure(error)
      setBusy(null)
    }
  }
  const connect = () => {
    setEarly(!meant.current)
    if (!meant.current) return
    const only = projects.filter((p) => picked.has(p.id)).map((p) => p.id)
    if (!chosen && scope === 'listed' && only.length === 0) {
      setUnpicked(true)
      list.current?.querySelector('input')?.focus()
      return
    }
    const agent: InputOf<'agents.approve_connection'>['agent'] = chosen
      ? { agentId: chosen.id }
      : { name, projects: scope === 'all' ? 'all' : only }
    return decide('connect', async () => {
      const approved = await api.call('agents.approve_connection', {
        code: asked.code,
        agent,
        expiresAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : null,
      })
      if (approved.returnUrl) location.assign(approved.returnUrl)
      return approved
    })
  }
  const refuse = () => void decide('refuse', () => api.call('agents.refuse_connection', { code: asked.code }))

  return (
    <Card>
      {me ? <StrangerAvatar asks={faceOf(me)} /> : null}
      <Heading>
        <Placed said={text.connect.wants}>
          <AgentLabel name={asked.name} system={asked.system} />
        </Placed>
      </Heading>
      {asked.returnsTo === null ? (
        <div className="connect-code">
          <output aria-label={text.connect.code}>{asked.code}</output>
          <p>{text.connect.compare}</p>
        </div>
      ) : (
        <div className="connect-code connect-back">
          <p>{text.connect.returnsTo}</p>
          <output>
            <bdi>{asked.returnsTo.host}</bdi>
            {asked.returnsTo.path === '/' ? null : <bdi className="connect-path">{asked.returnsTo.path}</bdi>}
          </output>
          <p>{text.connect.returnsToCheck}</p>
        </div>
      )}
      <p className="aina-hint">
        {/* A tool's request comes from the person's own browser, so its address would only reassure. */}
        {text.connect.asked(
          asked.returnsTo !== null,
          relativeTime(asked.requestedAt),
          asked.returnsTo === null ? asked.ip : null,
        )}
      </p>

      <Form onSubmit={connect}>
        {chosen ? (
          <p className="connect-as">
            <AgentAvatar agent={{ ...chosen, owner: me ? faceOf(me) : { id: '', name: '' } }} size={32} beside />
            <span>
              {text.connect.carriesOn(chosen.name)}
              <small className="aina-hint">{text.connect.keeps}</small>
            </span>
          </p>
        ) : (
          <div className="connect-new">
            <Field label={text.agents.name}>
              <Input
                value={name}
                onChange={(e) => setName(e.currentTarget.value)}
                required
                maxLength={64}
                autoComplete="off"
              />
            </Field>
            {namesake ? (
              <p className="aina-hint" role="status">
                <Placed said={(button) => text.connect.namesake(namesake.name, button)}>
                  <button type="button" className="connect-same" onClick={() => setAgentId(namesake.id)}>
                    {text.connect.useNamesake}
                  </button>
                </Placed>
              </p>
            ) : null}
          </div>
        )}

        {chosen ? null : (
          <>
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
              <ProjectChecks
                ref={list}
                projects={projects}
                picked={picked}
                problem={unpicked && picked.size === 0}
                onPick={setPicked}
              />
            ) : null}
          </>
        )}

        <p className="connect-reach">
          {text.joins.passage([reach(), ...(chosen?.canBrowse === false ? [] : [text.connect.reachBrowser])])}
        </p>
        {chosen?.tokens.some((t) => t.projects !== 'all') ? (
          <p className="connect-reach">{text.connect.limitedToken}</p>
        ) : null}

        <Fold title={text.connect.more}>
          <div className="connect-more">
            {agents.length > 0 ? (
              <Field label={text.connect.connectAs}>
                <Select
                  value={agentId ?? ''}
                  onChange={(e) => setAgentId(agents.find((a) => a.id === e.currentTarget.value)?.id ?? null)}
                >
                  <option value="">{text.connect.asNew}</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {text.agents.label(a.name, a.system)}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label={text.agents.expiry}>
              <Select value={days} onChange={(e) => setDays(Number(e.currentTarget.value))}>
                {expiryChoices.map((d) => (
                  <option key={d ?? 0} value={d ?? 0}>
                    {d ? text.agents.expiryDays(d) : text.agents.expiryNever}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </Fold>

        <div className="connect-actions" data-settled={settled || undefined}>
          <Button type="submit" variant="primary" wide busy={busy === 'connect'} disabled={busy === 'refuse'}>
            {text.connect.connect}
          </Button>
          <Button wide busy={busy === 'refuse'} disabled={busy === 'connect'} onClick={refuse}>
            {text.connect.notMine}
          </Button>
        </div>
        {/* In one place, so that saying it moves nothing: the card is centred, and any new line would shift the buttons. */}
        <div className="connect-under">
          <p className="aina-hint" data-behind={early || undefined}>
            {text.connect.asWhom(me?.displayName ?? '', absoluteTime(asked.expiresAt))}
          </p>
          <p className="aina-hint connect-again" role="status">
            {early ? text.connect.pressAgain : null}
          </p>
        </div>
      </Form>
    </Card>
  )
}

/** The person's projects, to pick the ones a new agent is for. */
function ProjectChecks({
  ref,
  projects,
  picked,
  problem,
  onPick,
}: {
  ref: React.Ref<HTMLFieldSetElement>
  projects: readonly Project[]
  picked: ReadonlySet<Project['id']>
  problem: boolean
  onPick: (picked: ReadonlySet<Project['id']>) => void
}) {
  const id = useId()
  return (
    <fieldset
      ref={ref}
      className="connect-projects"
      aria-label={text.agentReach.listed}
      aria-describedby={problem ? id : undefined}
    >
      {projects.map((p) => {
        const limit = agentLimit(p)
        return (
          <Checkbox
            key={p.id}
            checked={picked.has(p.id)}
            hint={limit ? text.agentReach.limit[limit] : undefined}
            onChange={(e) => {
              const next = new Set(picked)
              if (e.currentTarget.checked) next.add(p.id)
              else next.delete(p.id)
              onPick(next)
            }}
          >
            {p.name}
          </Checkbox>
        )
      })}
      {problem ? (
        <p className="aina-error" id={id} role="alert">
          {text.agentReach.pick}
        </p>
      ) : null}
    </fieldset>
  )
}

function Decided({ found }: { found: Connection }) {
  const stage = found.stage === 'waiting' ? 'approved' : found.stage
  const { title, body } =
    stage === 'approved' && found.returnsTo !== null ? text.connect.returning : text.connect.decided[stage]
  return (
    <Card key={found.stage}>
      {found.agent ? <AgentAvatar agent={found.agent} size={64} beside /> : null}
      <Heading>
        <Placed said={title}>
          <AgentLabel name={found.name} system={found.system} />
        </Placed>
      </Heading>
      <p className="entry-lead" role="status">
        {body}
      </p>
      <div className="connect-actions">
        <ButtonLink href="/" wide>
          {text.connect.open}
        </ButtonLink>
        {found.stage === 'refused' ? null : (
          <ButtonLink href={settingsPaths.agents} wide>
            {text.connect.manage}
          </ButtonLink>
        )}
      </div>
    </Card>
  )
}

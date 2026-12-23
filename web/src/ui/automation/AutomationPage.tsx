import { AinaIcon, Button } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/automation.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { can, isReadOnly, type Project } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { dataAttrs } from '../dom'
import { absoluteTime, comingTime } from '../format'
import { EmptyHero } from '../main/EmptyHero'
import { RecentChanges } from '../main/RecentChanges'
import { AgentAvatar, Fold, Waiting } from '../parts'
import { Secrets } from './Secrets'
import { SidePanel } from './SidePanel'
import { scheduleText } from './schedule'
import { TriggerDetails } from './TriggerDetails'
import { TriggerForm } from './TriggerForm'

export type Listing = Output<'automation.list'>
export type Trigger = Listing['triggers'][number]
/** Runs one change, says what came of it and shows the page as it is afterwards. Whether it worked. */
export type Act = (work: () => Promise<unknown>, done?: string) => Promise<boolean>

const t = text.automation
/** How often what ran by itself shows up. */
const againMs = 5_000

export default function AutomationPage() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'automation' ? s.projects.find((p) => p.id === route.projectId) : null,
  )
  if (!project) return null
  if (can(project, 'develop')) return <Automations key={project.id} project={project} />
  return (
    <div className="main-scroll">
      <EmptyHero title={text.main.notFound} body={text.main.notFoundBody} />
    </div>
  )
}

const PANEL = 'automation-details'
const rowId = (id: string) => `trigger-${id}`

function Automations({ project }: { project: Project }) {
  const [listing, setListing] = useState<Listing | 'failed' | null>(null)
  const [editing, setEditing] = useState<Trigger | 'new' | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const readOnly = isReadOnly(project)
  const add = useRef<HTMLButtonElement>(null)

  const load = useCallback(async () => {
    setListing(await api.call('automation.list', { projectId: project.id }))
  }, [project.id])
  const start = useCallback(() => {
    load().catch((error) => {
      setListing((was) => was ?? 'failed')
      reportFailure(error)
    })
  }, [load])
  useEffect(() => {
    start()
    const timer = setInterval(() => {
      // The next round asks again; one that failed is no news.
      if (!document.hidden) load().catch(() => {})
    }, againMs)
    return () => clearInterval(timer)
  }, [load, start])

  const act: Act = async (work, done) => {
    setBusy(true)
    try {
      await work()
      if (done) notify(done, { type: 'success' })
      await load()
      return true
    } catch (error) {
      reportFailure(error)
      return false
    } finally {
      setBusy(false)
    }
  }

  const triggers = listing && listing !== 'failed' ? listing.triggers : []
  const found = triggers.find((v) => v.id === chosen) ?? null
  // Kept while a drawer slides away with it.
  const [shown, setShown] = useState<Trigger | null>(null)
  if (found && found !== shown) setShown(found)

  if (!listing || listing === 'failed') {
    return (
      <div className="main-scroll">
        <div className="page">
          {listing ? (
            <>
              <p role="status">{t.loadFailed}</p>
              <p>
                <Button onClick={start}>{t.tryAgain}</Button>
              </p>
            </>
          ) : (
            <Waiting count={4} />
          )}
        </div>
      </div>
    )
  }
  if (editing) {
    return (
      <div className="main-scroll">
        <TriggerForm
          project={project}
          listing={listing}
          trigger={editing === 'new' ? null : editing}
          onClose={(saved) => {
            setEditing(null)
            if (!saved) return void requestAnimationFrame(() => add.current?.focus())
            setChosen(saved)
            load().then(
              () => requestAnimationFrame(() => document.getElementById(rowId(saved))?.focus()),
              reportFailure,
            )
          }}
        />
      </div>
    )
  }
  const close = () => {
    setChosen(null)
    if (chosen) document.getElementById(rowId(chosen))?.focus()
  }
  return (
    <>
      <div className="main-scroll">
        <article className="page automation" aria-labelledby="page-title">
          <div className="automation-head">
            <h1 id="page-title" className="page-title">
              {t.title}
            </h1>
            {readOnly || !triggers.length ? null : (
              <div className="automation-head-actions">
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () => api.call('automation.pause_all', { projectId: project.id, paused: !listing.paused }),
                      listing.paused ? t.resumedAll : t.pausedAll,
                    )
                  }
                >
                  <AinaIcon name={listing.paused ? 'play' : 'pause'} />
                  {listing.paused ? t.resumeAll : t.pauseAll}
                </Button>
                <Button ref={add} variant="primary" onClick={() => setEditing('new')}>
                  {t.add}
                </Button>
              </div>
            )}
          </div>

          {listing.paused || readOnly ? (
            <div className="aina-notice" data-tone="neutral">
              <p>{readOnly ? t.readOnly : t.allPaused}</p>
            </div>
          ) : null}
          {readOnly ? null : <Asks project={project} listing={listing} act={act} busy={busy} />}

          {triggers.length === 0 ? (
            <div className="automation-empty">
              <p>{t.empty}</p>
              {readOnly ? null : (
                <Button ref={add} variant="primary" onClick={() => setEditing('new')}>
                  {t.add}
                </Button>
              )}
            </div>
          ) : (
            <ul className="automation-list" aria-label={t.title}>
              {triggers.map((trigger) => (
                <TriggerRow
                  key={trigger.id}
                  project={project}
                  trigger={trigger}
                  open={chosen === trigger.id}
                  onOpen={(o) => setChosen(o ? trigger.id : null)}
                  act={act}
                  busy={busy}
                  readOnly={readOnly}
                />
              ))}
            </ul>
          )}

          {readOnly ? null : <Secrets of={project} manages={listing.manages} />}
          {listing.sites.length ? (
            <section className="block" aria-labelledby="sec-sites">
              <h2 id="sec-sites" className="automation-section">
                {t.sites}
              </h2>
              <p className="automation-about">{t.sitesHint}</p>
              <ul className="item-list" aria-labelledby="sec-sites">
                {listing.sites.map((site) => (
                  <li key={site} className="item automation-site">
                    <AinaIcon name="global" />
                    <span className="item-main">{site}</span>
                    {listing.manages ? (
                      <Button
                        small
                        variant="ghost"
                        disabled={busy}
                        aria-label={t.siteRemoveOf(site)}
                        onClick={() =>
                          void act(
                            () => api.call('automation.set_site', { projectId: project.id, site, allowed: false }),
                            t.siteRemoved(site),
                          )
                        }
                      >
                        {t.siteRemove}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <div className="block">
            <Fold title={text.history.title}>
              <RecentChanges project={project} about="automation" />
            </Fold>
          </div>
        </article>
      </div>
      <SidePanel id={PANEL} open={found !== null} title={shown?.name ?? ''} onClose={close}>
        {shown ? (
          <TriggerDetails
            key={shown.id}
            project={project}
            trigger={shown}
            act={act}
            busy={busy}
            readOnly={readOnly}
            onEdit={() => setEditing(shown)}
          />
        ) : null}
      </SidePanel>
    </>
  )
}

/** What waits for the person reading this: a yes, or a choice of what starts again. */
function Asks({ project, listing, act, busy }: { project: Project; listing: Listing; act: Act; busy: boolean }) {
  const { triggers, manages } = listing
  const sites = manages ? [...new Set(triggers.flatMap((v) => (v.siteWanted ? [v.siteWanted] : [])))] : []
  const waking = triggers.filter((v) => v.yours && v.consent === null)
  const stopped = triggers.filter((v) => v.paused === 'archived' || v.paused === 'rewound')
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const chosen = stopped.filter((v) => !left.has(v.id))
  return (
    <>
      {stopped.length ? (
        <form
          className="aina-notice automation-ask"
          data-tone="neutral"
          onSubmit={(e) => {
            e.preventDefault()
            void act(
              () =>
                api.call('automation.set_paused', {
                  projectId: project.id,
                  triggerIds: chosen.map((v) => v.id),
                  paused: false,
                }),
              t.reopened(chosen.length),
            )
          }}
        >
          <fieldset className="check-group">
            <legend>{stopped.some((v) => v.paused === 'rewound') ? t.afterRewind : t.afterArchive}</legend>
            {stopped.map((v) => (
              <label key={v.id} className="check-row compact">
                <input
                  type="checkbox"
                  checked={!left.has(v.id)}
                  onChange={(e) => {
                    const next = new Set(left)
                    if (e.currentTarget.checked) next.delete(v.id)
                    else next.add(v.id)
                    setLeft(next)
                  }}
                />
                <span>{v.name}</span>
              </label>
            ))}
          </fieldset>
          <Button type="submit" small disabled={busy || chosen.length === 0}>
            {t.reopen(chosen.length)}
          </Button>
        </form>
      ) : null}
      {sites.map((site) => (
        <div key={site} className="aina-notice" data-tone="neutral">
          <p>
            {t.askSite(
              site,
              triggers.filter((v) => v.siteWanted === site).map((v) => v.name),
            )}
          </p>
          <Button
            small
            disabled={busy}
            aria-label={t.allowSiteOf(site)}
            onClick={() =>
              void act(
                () => api.call('automation.set_site', { projectId: project.id, site, allowed: true }),
                t.siteAllowed(site),
              )
            }
          >
            {t.allow}
          </Button>
        </div>
      ))}
      {waking.map((v) => (
        <WakeAsk key={v.id} trigger={v} act={act} busy={busy} />
      ))}
    </>
  )
}

/** Someone wants to wake one of the reader's agents. Shown in the project and among the agent's settings. */
export function WakeAsk({
  trigger,
  act,
  busy,
  from,
}: {
  trigger: Trigger
  act: Act
  busy: boolean
  from?: string | undefined
}) {
  if (trigger.action.kind !== 'wake') return null
  const answer = (allowed: boolean) =>
    void act(
      () => api.call('agents.allow_wake', { triggerId: trigger.id, allowed }),
      allowed ? t.wakeAllowed : t.wakeRefused,
    )
  return (
    <div className="aina-notice automation-ask" data-tone="neutral">
      {trigger.action.agent ? <AgentAvatar agent={trigger.action.agent} size={40} beside /> : null}
      <div>
        <p>{t.askWake(trigger.savedBy.name, trigger.name, agentOf(trigger.action) ?? '', from)}</p>
        <p>{whenOf(trigger)}</p>
        <blockquote>{trigger.action.message}</blockquote>
      </div>
      <span className="item-actions">
        <Button small disabled={busy} onClick={() => answer(true)}>
          {t.allow}
        </Button>
        <Button small variant="ghost" disabled={busy} onClick={() => answer(false)}>
          {t.refuse}
        </Button>
      </span>
    </div>
  )
}

export const whenOf = ({ source }: Trigger) =>
  source.kind === 'cron' ? scheduleText(source.cron, source.timezone) : t.sources.webhook

/** null for an agent the reader is not told of. */
const agentOf = (action: Extract<Trigger['action'], { kind: 'wake' }>) =>
  action.name === null ? null : text.agents.label(action.name, action.system)

export const whatOf = ({ action }: Trigger) =>
  action.kind === 'wake' ? t.wakes(agentOf(action)) : t.calls(action.method, URL.parse(action.url)?.host ?? action.url)

const pausedCodes: readonly string[] = ['paused', 'project_paused']
/** Someone was asked and has not said yet: nothing is wrong. */
const askedCodes: readonly string[] = ['needs_consent', 'needs_site']

/** What keeps it from running, or what went wrong the last time. That it is switched off, its switch says. */
export function Trouble({ trigger }: { trigger: Trigger }) {
  const { standing, lastRun, yours } = trigger
  if (standing && pausedCodes.includes(standing.code)) return null
  const asked = standing !== null && askedCodes.includes(standing.code)
  const words = standing
    ? standing.code === 'agent_no_address' && yours
      ? t.noAddress
      : standing.message
    : lastRun?.state === 'failed' && lastRun.problem
      ? t.lastFailed(absoluteTime(lastRun.endedAt ?? lastRun.createdAt), lastRun.problem.message)
      : null
  if (words === null) return null
  return (
    <span className="automation-trouble" {...dataAttrs({ 'data-asked': asked })}>
      <AinaIcon name={asked ? 'clock-circle' : 'danger-circle'} />
      <span>{words}</span>
    </span>
  )
}

/** What it is, when it runs next, and whether it is on. The rest is beside the list. */
function TriggerRow({
  project,
  trigger,
  open,
  onOpen,
  act,
  busy,
  readOnly,
}: {
  project: Project
  trigger: Trigger
  open: boolean
  onOpen: (open: boolean) => void
  act: Act
  busy: boolean
  readOnly: boolean
}) {
  const { source, action, standing, paused } = trigger
  const [next] = source.kind === 'cron' && !standing ? source.next : []
  return (
    <li className="automation-item" {...dataAttrs({ 'data-open': open, 'data-off': paused !== null })}>
      <AinaIcon name={source.kind === 'cron' ? 'alarm' : 'bolt'} />
      <span className="automation-words">
        <button
          type="button"
          id={rowId(trigger.id)}
          className="automation-name"
          aria-expanded={open}
          aria-controls={open ? PANEL : undefined}
          onClick={() => onOpen(!open)}
        >
          {trigger.name}
        </button>
        <span className="automation-what">
          {whenOf(trigger)} ·{' '}
          {action.kind === 'wake' && action.agent ? <AgentAvatar agent={action.agent} size={20} beside /> : null}{' '}
          {whatOf(trigger)}
        </span>
        <Trouble trigger={trigger} />
      </span>
      {next ? <span className="automation-next">{t.next(comingTime(next))}</span> : null}
      <input
        type="checkbox"
        // biome-ignore lint/a11y/useAriaPropsForRole: a checkbox says itself whether it is checked
        role="switch"
        className="aina-switch"
        checked={paused === null}
        disabled={busy || readOnly}
        aria-label={t.enabledOf(trigger.name)}
        onChange={(e) => {
          const on = e.currentTarget.checked
          void act(
            () =>
              api.call('automation.set_paused', {
                projectId: project.id,
                triggerIds: [trigger.id],
                paused: !on,
              }),
            on ? t.resumed(trigger.name) : t.paused(trigger.name),
          )
        }}
      />
    </li>
  )
}

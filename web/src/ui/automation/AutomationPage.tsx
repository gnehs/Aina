import { Button } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/automation.css'
import { Clock, Webhook } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { can, isReadOnly, type Project } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime } from '../format'
import { EmptyHero } from '../main/EmptyHero'
import { RecentChanges } from '../main/RecentChanges'
import { AgentAvatar } from '../parts'
import { Secrets } from './Secrets'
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
  return (
    <div className="main-scroll">
      {can(project, 'develop') ? (
        <Automations key={project.id} project={project} />
      ) : (
        <EmptyHero title={text.main.notFound} body={text.main.notFoundBody} />
      )}
    </div>
  )
}

function Automations({ project }: { project: Project }) {
  const [listing, setListing] = useState<Listing | null>(null)
  const [editing, setEditing] = useState<Trigger | 'new' | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const readOnly = isReadOnly(project)
  const add = useRef<HTMLButtonElement>(null)

  const load = useCallback(async () => {
    setListing(await api.call('automation.list', { projectId: project.id }))
  }, [project.id])
  useEffect(() => {
    load().catch(reportFailure)
    const timer = setInterval(() => {
      // The next round asks again; one that failed is no news.
      if (!document.hidden) load().catch(() => {})
    }, againMs)
    return () => clearInterval(timer)
  }, [load])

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

  if (!listing) {
    return (
      <p className="page muted late" role="status">
        {text.main.loading}
      </p>
    )
  }
  if (editing) {
    return (
      <TriggerForm
        project={project}
        listing={listing}
        trigger={editing === 'new' ? null : editing}
        onClose={(saved) => {
          setEditing(null)
          if (saved) setOpen(saved)
          load().catch(reportFailure)
          requestAnimationFrame(() => add.current?.focus())
        }}
      />
    )
  }
  const { triggers } = listing
  return (
    <article className="page automation" aria-labelledby="page-title">
      <div className="automation-head">
        <h1 id="page-title" className="page-title">
          {t.title}
        </h1>
        {readOnly ? null : (
          <div className="automation-head-actions">
            {triggers.length ? (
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
                {listing.paused ? t.resumeAll : t.pauseAll}
              </Button>
            ) : null}
            <Button ref={add} variant="primary" onClick={() => setEditing('new')}>
              {t.add}
            </Button>
          </div>
        )}
      </div>

      {listing.paused ? (
        <div className="aina-notice" data-tone="neutral">
          <p>{t.allPaused}</p>
        </div>
      ) : null}
      {readOnly ? (
        <div className="aina-notice" data-tone="neutral">
          <p>{t.readOnly}</p>
        </div>
      ) : (
        <Asks project={project} listing={listing} act={act} busy={busy} />
      )}

      {triggers.length === 0 ? (
        <p className="muted">{t.empty}</p>
      ) : (
        <ul className="item-list" aria-label={t.title}>
          {triggers.map((trigger) => (
            <TriggerItem
              key={trigger.id}
              project={project}
              trigger={trigger}
              open={open === trigger.id}
              onOpen={(o) => setOpen(o ? trigger.id : null)}
              onEdit={() => setEditing(trigger)}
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
          <h2 id="sec-sites" className="block-title">
            {t.sites}
          </h2>
          <p className="aina-hint">{t.sitesHint}</p>
          <ul className="item-list" aria-labelledby="sec-sites">
            {listing.sites.map((site) => (
              <li key={site} className="item">
                <span className="item-main">
                  <span className="item-title">{site}</span>
                </span>
                {listing.manages ? (
                  <Button
                    small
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
      <details className="block">
        <summary className="block-title">{t.history}</summary>
        <RecentChanges project={project} about="automation" />
      </details>
    </article>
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

function TriggerItem({
  project,
  trigger,
  open,
  onOpen,
  onEdit,
  act,
  busy,
  readOnly,
}: {
  project: Project
  trigger: Trigger
  open: boolean
  onOpen: (open: boolean) => void
  onEdit: () => void
  act: Act
  busy: boolean
  readOnly: boolean
}) {
  const { source, action, standing, lastRun, paused } = trigger
  const Icon = source.kind === 'cron' ? Clock : Webhook
  const [next] = source.kind === 'cron' ? source.next : []
  const id = `trigger-${trigger.id}`
  return (
    <li className="automation-item">
      <div className="item">
        <span className="item-icon" aria-hidden="true">
          <Icon size={16} strokeWidth={1.75} />
        </span>
        <span className="item-main">
          <button
            type="button"
            className="automation-name"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => onOpen(!open)}
          >
            {trigger.name}
          </button>
          <span className="item-meta">
            {whenOf(trigger)} ·{' '}
            {action.kind === 'wake' && action.agent ? <AgentAvatar agent={action.agent} size={20} beside /> : null}{' '}
            {whatOf(trigger)}
          </span>
          {standing && standing.code !== 'paused' && standing.code !== 'project_paused' ? (
            <span className="item-meta automation-problem">{standing.message}</span>
          ) : lastRun?.problem && lastRun.state === 'failed' ? (
            <span className="item-meta automation-problem">
              {t.lastFailed(absoluteTime(lastRun.endedAt ?? lastRun.createdAt), lastRun.problem.message)}
            </span>
          ) : next && !standing ? (
            <span className="item-meta">{t.next(absoluteTime(next))}</span>
          ) : null}
        </span>
        <label className="check-row compact">
          <input
            type="checkbox"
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
          <span>{t.enabled}</span>
        </label>
      </div>
      {open ? (
        <div id={id} className="automation-details">
          <TriggerDetails
            project={project}
            trigger={trigger}
            act={act}
            busy={busy}
            readOnly={readOnly}
            onEdit={onEdit}
          />
        </div>
      ) : null}
    </li>
  )
}

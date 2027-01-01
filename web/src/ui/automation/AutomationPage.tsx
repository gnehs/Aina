import { AinaIcon, Button, Loading } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/automation.css'
import '../../styles/passwords.css'
import { type ComponentProps, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import { can, isReadOnly, type NodeId, type Project, type ProjectId } from '../../domain'
import { reportFailure } from '../../state/feedback'
import { hrefOf, linkAnswered, navigate, useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { storeOf } from '../kinds/app/store'
import { EmptyHero } from '../main/EmptyHero'
import { RecentChanges } from '../main/RecentChanges'
import { Fold } from '../parts'
import { PasswordsLink } from '../passwords/PasswordsLink'
import { useUnsaved } from '../unsaved'
import { SiteAsk, StoppedAsk } from './asks'
import { type Act, appOf, type Listing, type Trigger, useListing } from './listing'
import { SidePanel } from './SidePanel'
import { TriggerDetails } from './TriggerDetails'
import { TriggerForm } from './TriggerForm'
import { TriggerRow } from './TriggerRow'

const t = text.automation

export default function AutomationPage() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'automation' ? s.projects.find((p) => p.id === route.projectId) : null,
  )
  if (!project) return null
  if (can(project, 'develop')) {
    const show = route.name === 'automation' ? route.show : undefined
    return <Automations key={project.id} project={project} show={show} />
  }
  return (
    <div className="main-scroll">
      <EmptyHero title={text.main.notFound} body={text.main.notFoundBody} />
    </div>
  )
}

const PANEL = 'automation-details'
const rowId = (id: string) => `trigger-${id}`

function Automations({ project, show }: { project: Project; show: string | undefined }) {
  const { listing, load, start, act, busy } = useListing(project.id)
  const [editing, setEditing] = useState<Trigger | 'new' | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const readOnly = isReadOnly(project)
  const add = useRef<HTMLButtonElement>(null)

  const listed = listing !== null && listing !== 'failed'
  const triggers = listing && listing !== 'failed' ? listing.triggers : []
  const about = triggers.find((v) => v.id === show)
  const askedApp = about ? appOf(about) : null
  // A notification leads here: what it is about opens, here or at its app. One that is gone leaves the list.
  useEffect(() => {
    if (!show || !listed) return
    if (askedApp) return openAtApp(project.id, askedApp, show, { replace: true })
    setChosen(show)
    linkAnswered()
  }, [show, listed, askedApp, project.id])

  // One that was given another app is that app's from then on.
  const found = triggers.find((v) => v.id === chosen && appOf(v) === null) ?? null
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
            <Loading of="list" count={4}>
              {text.main.loading}
            </Loading>
          )}
        </div>
      </div>
    )
  }
  if (editing) {
    return (
      <div className="main-scroll">
        <FormPage
          project={project}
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
                  open={found?.id === trigger.id}
                  name={
                    <Name
                      project={project}
                      trigger={trigger}
                      open={found?.id === trigger.id}
                      onOpen={(o) => setChosen(o ? trigger.id : null)}
                    />
                  }
                  act={act}
                  busy={busy}
                  readOnly={readOnly}
                />
              ))}
            </ul>
          )}

          <p className="block automation-about">
            {t.keysAre}
            <PasswordsLink projectId={project.id}>{text.secrets.title}</PasswordsLink>
          </p>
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

/** To its page in the details of the app it runs (kinds/app/Automations.tsx). */
function openAtApp(projectId: ProjectId, nodeId: NodeId, trigger: string, how?: { replace: true }) {
  storeOf(projectId, nodeId).openWith({ page: 'trigger', trigger })
  navigate({ name: 'node', projectId, nodeId }, how)
}

/** One that runs an app leads to that app. Any other opens beside the list. */
function Name({
  project,
  trigger,
  open,
  onOpen,
}: {
  project: Project
  trigger: Trigger
  open: boolean
  onOpen: (open: boolean) => void
}) {
  const app = appOf(trigger)
  if (app)
    return (
      <a
        id={rowId(trigger.id)}
        className="automation-name"
        // In a tab of its own this page opens first, and leads on to the app.
        href={hrefOf({ name: 'automation', projectId: project.id, show: trigger.id })}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return
          e.preventDefault()
          openAtApp(project.id, app, trigger.id)
        }}
      >
        {trigger.name}
      </a>
    )
  return (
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
  )
}

/** The form in place of the list. Going anywhere else asks first. */
function FormPage(form: Omit<ComponentProps<typeof TriggerForm>, 'app' | 'onDirty'>) {
  const [dirty, setDirty] = useState(false)
  const [question] = useUnsaved(dirty)
  return (
    <div className="page automation-form">
      {question}
      <h1 className="page-title">{form.trigger ? t.form.editTitle : t.form.newTitle}</h1>
      <TriggerForm {...form} app={null} onDirty={setDirty} />
    </div>
  )
}

/** What waits for the person reading this: a yes, or a choice of what starts again. */
function Asks({ project, listing, act, busy }: { project: Project; listing: Listing; act: Act; busy: boolean }) {
  const { triggers, manages } = listing
  const sites = manages ? [...new Set(triggers.flatMap((v) => (v.siteWanted ? [v.siteWanted] : [])))] : []
  const stopped = triggers.filter((v) => v.paused === 'archived' || v.paused === 'rewound')
  return (
    <>
      {stopped.length ? <StoppedAsk projectId={project.id} stopped={stopped} act={act} busy={busy} /> : null}
      {sites.map((site) => (
        <SiteAsk
          key={site}
          projectId={project.id}
          site={site}
          names={triggers.filter((v) => v.siteWanted === site).map((v) => v.name)}
          act={act}
          busy={busy}
        />
      ))}
    </>
  )
}

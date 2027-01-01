import { AinaIcon, Badge } from '@aina/ui'
import { useEffect } from 'react'
import './app.css'
import { canSeeHistory, type Project } from '../../../domain'
import { text } from '../../../text'
import { stuckIn, type Trigger } from '../../automation/listing'
import { relativeTime } from '../../format'
import { DetailsAction } from '../../main/Details'
import { useDrillDown } from '../../main/detailsPages'
import { leaveDetails, openHistory } from '../../overlays'
import { ActorAvatar } from '../../parts'
import { AccessPage } from './AccessPage'
import { AutomationPages, useAppAutomations } from './Automations'
import { type AccessControl, useAccess } from './access'
import { addressOf, startOf } from './address'
import { DevPage, ErrorsPage } from './Dev'
import { OpenLink, useChoosing } from './parts'
import { ReachPage } from './ReachPage'
import { reachOfApp } from './reach'
import { isOffline, needsLook } from './standing'
import { reachNeed, versionsNeed } from './status'
import { type AppStore, type Opened, type Page, pageAbove, useAppState, useOpened } from './store'
import { BuildProblems, VersionsPage } from './Versions'

const t = text.app

/** The details of an app: a first page that only says how things stand, and a page for each row of it. */
export default function Details() {
  const opened = useOpened()
  return opened ? <Body key={opened.store.nodeId} {...opened} /> : null
}

function Body({ store, project, developer, owner }: Opened) {
  const { app, connections, preview, page, trigger } = useAppState(store)
  const automations = useAppAutomations(store, developer)
  const choosing = useChoosing(store)
  const access = useAccess(store)
  const { root, go } = useDrillDown<Page>(page, (to) => store.say({ page: to }), pageAbove)

  const reach = app ? reachOfApp(app, preview, connections) : null
  const reachShown = !!reach && (reach.rows.length > 0 || reach.kept.length > 0)
  // What a page was about can go while it is shown: a right is taken back, or what it listed is gone.
  const gone =
    !!app &&
    page !== null &&
    !{
      access: owner,
      // Until the connections are read, what they would list is not known.
      reach: reachShown || (app.connects && !connections),
      versions: developer,
      automation: automations.shown || (developer && !automations.ready),
      trigger: developer && (!automations.ready || automations.triggers.some((v) => v.id === trigger)),
      dev: developer,
      errors: developer && app.runtimeErrors.length > 0,
    }[page]
  useEffect(() => {
    if (gone) store.say({ page: pageAbove(page) })
  }, [gone, page, store])

  if (!app) return null
  const { live, latest, building } = app
  return (
    <div className="details-pages app-details" ref={root}>
      {/* How a build went is said whichever page is open, and shown on the one about versions. */}
      {developer ? (
        <div role="status" className={page === 'versions' && latest && !latest.ok ? undefined : 'visually-hidden'}>
          {building || !latest ? null : !latest.ok ? (
            <p className="app-failed-title">
              {needsLook(app)
                ? t.needsLook(app.live !== null)
                : isOffline(app)
                  ? t.standing.offline
                  : t.failed(latest.issues.length)}
            </p>
          ) : latest.number ? (
            t.built(latest.number)
          ) : null}
        </div>
      ) : null}
      {page === null ? (
        <First
          store={store}
          project={project}
          developer={developer}
          owner={owner}
          access={access}
          go={go}
          reach={reachShown ? reach : null}
          live={live}
          automations={automations.shown ? automations.triggers : null}
        />
      ) : page === 'access' && owner && access ? (
        <AccessPage control={access} store={store} />
      ) : page === 'reach' ? (
        <ReachPage store={store} owner={owner} />
      ) : page === 'versions' && developer ? (
        <>
          <BuildProblems store={store} />
          <VersionsPage store={store} owner={owner} choosing={choosing} />
        </>
      ) : (page === 'automation' || page === 'trigger') && developer ? (
        <AutomationPages store={store} project={project} automations={automations} page={page} go={go} />
      ) : page === 'dev' && developer ? (
        <DevPage store={store} onErrors={() => go('errors')} />
      ) : page === 'errors' && developer ? (
        <ErrorsPage store={store} />
      ) : null}
      {choosing.dialogs}
    </div>
  )
}

/** How things stand, one line each. What is to be done is said in place of the line's words. */
function First({
  store,
  project,
  developer,
  owner,
  access,
  go,
  reach,
  live,
  automations,
}: {
  store: AppStore
  project: Project
  developer: boolean
  owner: boolean
  access: AccessControl | null
  go: (page: Page) => void
  /** null: the app connects to nothing. */
  reach: ReturnType<typeof reachOfApp> | null
  live: NonNullable<ReturnType<AppStore['get']>['app']>['live']
  /** null: it has none, and nothing that could run by itself. */
  automations: readonly Trigger[] | null
}) {
  const { app, connections, preview } = useAppState(store)
  if (!app) return null
  const connect = reach ? reachNeed(reach.rows, connections, owner) : null
  const versions = developer ? versionsNeed(app) : null
  const errors = app.runtimeErrors.length
  const stuck = stuckIn(automations ?? [])
  const asks = owner && access?.access.asksForMore
  return (
    <>
      {live ? (
        <section className="app-live" aria-labelledby="app-live">
          <h3 id="app-live" className="app-version-name">
            {t.version(live.number ?? 0)} <Badge tone="success">{t.live}</Badge>
            {developer && preview?.buildId === live.buildId ? <Badge tone="accent">{t.previewingNow}</Badge> : null}
          </h3>
          <p className="app-version-meta app-version-by">
            {live.actor ? <ActorAvatar actor={live.actor} /> : null}
            <span>{t.meta(live.by, relativeTime(live.at))}</span>
          </p>
          <OpenLink href={startOf(addressOf(app, null) ?? '')}>{t.openInTab}</OpenLink>
        </section>
      ) : (
        <section className="app-live" aria-labelledby="app-live">
          <h3 id="app-live" className="app-version-name">
            {developer || access?.access.level !== 'private' ? t.standing.notLive : t.standing.closed}
          </h3>
        </section>
      )}
      <ul className="details-actions">
        {access ? (
          <DetailsAction
            row="access"
            icon={<AinaIcon name="users-group-rounded" />}
            label={t.access.title}
            value={asks ? t.row.asksForMore : t.access.levels[access.access.level]}
            warn={asks}
            more={owner}
            onPress={owner ? () => go('access') : undefined}
          />
        ) : null}
        {reach ? (
          <DetailsAction
            row="reach"
            icon={<AinaIcon name="global" />}
            label={t.reach.title}
            value={connect ? t.row[connect] : t.row.count(reach.rows.length || reach.kept.length)}
            warn={connect !== null}
            more
            onPress={() => go('reach')}
          />
        ) : null}
        {developer ? (
          <>
            <DetailsAction
              row="versions"
              icon={<AinaIcon name="layers" />}
              label={t.page.versions}
              value={
                !versions
                  ? app.versions.length
                    ? t.row.count(app.versions.length)
                    : t.row.none
                  : versions.state === 'waiting'
                    ? (owner ? t.row.waitsForYou : t.row.waits)(versions.number)
                    : t.row[versions.state]
              }
              warn={versions !== null && versions.state !== 'building'}
              more
              onPress={() => go('versions')}
            />
            {automations ? (
              <DetailsAction
                row="automation"
                icon={<AinaIcon name="bolt" />}
                label={t.page.automation}
                value={stuck ? t.row.stuck(stuck) : automations.length ? t.row.count(automations.length) : undefined}
                warn={stuck > 0}
                more
                onPress={() => go('automation')}
              />
            ) : null}
            <DetailsAction
              row="dev"
              icon={<AinaIcon name="code" />}
              label={t.page.dev}
              value={errors ? t.row.errors(errors) : undefined}
              warn={errors > 0}
              more
              onPress={() => go('dev')}
            />
          </>
        ) : null}
        {canSeeHistory(project) ? (
          <DetailsAction
            icon={<AinaIcon name="history" />}
            label={text.history.title}
            more
            onPress={() => leaveDetails(() => openHistory({ projectId: project.id, nodeId: store.nodeId }))}
          />
        ) : null}
      </ul>
    </>
  )
}

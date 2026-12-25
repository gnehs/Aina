import { AinaIcon } from '@aina/ui'
import { useEffect, useLayoutEffect, useRef } from 'react'
import './app.css'
import { canSeeHistory, type Project } from '../../../domain'
import { text } from '../../../text'
import { relativeTime } from '../../format'
import { DetailsAction } from '../../main/Details'
import { leaveDetails, openHistory } from '../../overlays'
import { ActorAvatar } from '../../parts'
import { AccessPage } from './AccessPage'
import { type AccessControl, useAccess } from './access'
import { addressOf, startOf } from './address'
import { DevPage, ErrorsPage } from './Dev'
import { OpenLink, useChoosing } from './parts'
import { ReachPage } from './ReachPage'
import { reachOfApp } from './reach'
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
  const { app, connections, preview, page } = useAppState(store)
  const choosing = useChoosing(store)
  const access = useAccess(store)
  const { root, go } = usePages(store, page)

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
      dev: developer,
      errors: developer && app.runtimeErrors.length > 0,
    }[page]
  useEffect(() => {
    if (gone) store.say({ page: null })
  }, [gone, store])

  if (!app) return null
  const { live, latest, building } = app
  return (
    <div className="app-details" ref={root}>
      {/* How a build went is said whichever page is open, and shown on the one about versions. */}
      {developer ? (
        <div role="status" className={page === 'versions' && latest && !latest.ok ? undefined : 'visually-hidden'}>
          {building || !latest ? null : !latest.ok ? (
            <p className="app-failed-title">{t.failed(latest.issues.length)}</p>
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
      ) : page === 'dev' && developer ? (
        <DevPage store={store} onErrors={() => go('errors')} />
      ) : page === 'errors' && developer ? (
        <ErrorsPage store={store} />
      ) : null}
      {choosing.dialogs}
    </div>
  )
}

/**
 * Going from page to page in the one column: a page starts at its top, and the way back returns to where the
 * first was scrolled to, with the focus on the row that was pressed.
 */
function usePages(store: AppStore, page: Page | null) {
  const root = useRef<HTMLDivElement>(null)
  const scrolled = useRef(new Map<Page | null, number>())
  const was = useRef(page)
  const box = () => root.current?.closest('.panel-body')
  useLayoutEffect(() => {
    const from = was.current
    was.current = page
    if (from === page) return
    const back = from !== null && pageAbove(from) === page
    const scroller = root.current?.closest('.panel-body')
    if (scroller) scroller.scrollTop = back ? (scrolled.current.get(page) ?? 0) : 0
    if (back) root.current?.querySelector<HTMLElement>(`[data-row="${from}"]`)?.focus({ preventScroll: true })
  }, [page])
  const go = (to: Page) => {
    scrolled.current.set(page, box()?.scrollTop ?? 0)
    store.say({ page: to })
  }
  return { root, go }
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
}) {
  const { app, connections, preview } = useAppState(store)
  if (!app) return null
  const connect = reach ? reachNeed(reach.rows, connections, owner) : null
  const versions = developer ? versionsNeed(app) : null
  const errors = app.runtimeErrors.length
  const asks = owner && access?.access.asksForMore
  return (
    <>
      {live ? (
        <section className="app-live" aria-labelledby="app-live">
          <h3 id="app-live" className="app-version-name">
            {t.version(live.number ?? 0)} <span className="badge">{t.live}</span>
            {developer && preview?.buildId === live.buildId ? <span className="badge">{t.previewingNow}</span> : null}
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

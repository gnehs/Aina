/**
 * The home page (docs/decisions/90): what waits for the person, the pages they pinned and the ones this browser
 * opened last. It is drawn once what it shows is first here, and what was read stays while it is read again.
 */
import '../main/home.css'
import './start.css'
import { AinaIcon, Button, Loading } from '@aina/ui'
import { useEffect } from 'react'
import { refreshHome, useHome } from '../../state/home'
import { dismissNotices, refreshNotices, useNotices } from '../../state/notices'
import { changesRoute, hrefOf, navigate } from '../../state/router'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { Errors } from './Errors'
import { Pins } from './Pins'
import { Recent } from './Recent'
import { Waiting } from './Waiting'

export default function StartPage() {
  const { notices, failed } = useNotices()
  const home = useHome()
  const revision = useWorkspace((s) => s.revision)
  const projects = useWorkspace((s) => s.projects)
  useFollowed(home.home?.watch)
  // What was done here shows at once, and what another device pinned when this page is looked at again.
  useEffect(() => {
    void revision
    void projects
    void refreshNotices()
    void refreshHome()
    const again = () => document.visibilityState === 'visible' && void refreshHome()
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [revision, projects])

  if ((!notices && !failed) || (!home.home && !home.failed)) {
    return (
      <div className="page start">
        <Loading of="cards" count={4}>
          {text.main.loading}
        </Loading>
      </div>
    )
  }

  const count = notices ? notices.waiting.length + notices.errors.length : 0
  return (
    <div className="page start">
      <h1 className="visually-hidden">{text.home.title}</h1>

      {count || failed ? (
        <section className="start-part" aria-labelledby="start-waiting">
          <div className="start-head">
            <h2 id="start-waiting">
              {text.notices.waiting} {count ? <span className="count">{count}</span> : null}
            </h2>
            {notices && notices.errors.length > 1 ? (
              <Button small variant="ghost" onClick={() => void dismissNotices(notices.errors)}>
                {text.notices.gotAll}
              </Button>
            ) : null}
          </div>
          {failed ? <Unread said={text.notices.loadFailed} again={refreshNotices} /> : null}
          {notices ? (
            <>
              <Waiting items={notices.waiting} />
              <Errors items={notices.errors} />
            </>
          ) : null}
        </section>
      ) : null}

      {home.failed ? <Unread said={text.home.loadFailed} again={refreshHome} /> : null}
      {home.home ? (
        <>
          <Pins pins={home.home.pins} />
          <Recent pages={home.home.recent} asked={home.asked} />
        </>
      ) : null}

      <a
        className="start-changes"
        href={hrefOf(changesRoute)}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return
          e.preventDefault()
          navigate(changesRoute)
        }}
      >
        {text.home.allChanges}
        <AinaIcon name="alt-arrow-right" />
      </a>
    </div>
  )
}

/**
 * Reads the home page again when something is written in a project it is about, which the one question every
 * page asks (`projects.versions`) then says.
 */
function useFollowed(watch: NonNullable<ReturnType<typeof useHome>['home']>['watch'] = []) {
  const ids = watch.map((p) => p.projectId).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: followed anew when the projects are others, not at every answer
  useEffect(() => workspace.watchClocks(watch.map((p) => p.projectId)), [ids])
  const moved = useWorkspace((s) =>
    watch
      .flatMap((p) => ((s.clocks[p.projectId] ?? 0) > p.basis ? [`${p.projectId} ${s.clocks[p.projectId]}`] : []))
      .join(),
  )
  useEffect(() => {
    if (moved) void refreshHome()
  }, [moved])
}

function Unread({ said, again }: { said: string; again: () => Promise<void> }) {
  return (
    <div className="start-unread" role="status">
      <p>{said}</p>
      <Button small onClick={() => void again()}>
        {text.main.retry}
      </Button>
    </div>
  )
}

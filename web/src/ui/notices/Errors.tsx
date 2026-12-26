/** What went wrong in all projects, the same thing as one line. Its log is where the line leads. */
import { AinaIcon, Button } from '@aina/ui'
import '../../styles/history.css'
import { noticeRules } from '../../../../server/src/core/notices'
import { dismissNotices, type ErrorNotice } from '../../state/notices'
import { hrefOf, navigate, type Route } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { storeOf } from '../kinds/app/store'

const t = text.notices

const titleOf = (e: ErrorNotice) =>
  e.what === 'automation_failed'
    ? t.automationFailed(e.name)
    : (e.what === 'build_failed' ? t.buildFailed : e.what === 'app_error' ? t.appError : t.backendFailed)(e.title)

/** What it was, in the words its log has. */
const saidOf = (e: ErrorNotice) =>
  e.what === 'backend_failed'
    ? text.joins.details([text.app.logs.errors[e.failure] ?? e.failure, e.said].filter(Boolean))
    : e.said

const placeOf = (e: ErrorNotice): Route =>
  e.what === 'automation_failed'
    ? { name: 'automation', projectId: e.projectId, show: e.triggerId }
    : { name: 'node', projectId: e.projectId, nodeId: e.nodeId }

export function Errors({ items }: { items: readonly ErrorNotice[] }) {
  const projects = useWorkspace((s) => s.projects)
  if (!items.length) return <p className="muted">{t.noErrors}</p>

  const open = (e: ErrorNotice) => {
    // The app's page shows the part of its details that has the log.
    if (e.what !== 'automation_failed') {
      storeOf(e.projectId, e.nodeId).openWith({ page: noticeRules[e.what].page })
    }
    navigate(placeOf(e))
  }

  return (
    <>
      <div className="notices-tools">
        <Button small variant="ghost" onClick={() => void dismissNotices(items)}>
          {t.gotAll}
        </Button>
      </div>
      <ul className="change-list">
        {items.map((e) => (
          <li key={`${e.projectId} ${e.item}`} className="change" data-what={e.what}>
            <AinaIcon name="danger-circle" />
            <div className="change-text">
              <p className="change-title">
                <a
                  href={hrefOf(placeOf(e))}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey) return
                    event.preventDefault()
                    open(e)
                  }}
                >
                  {titleOf(e)}
                </a>
              </p>
              <p className="change-meta">
                {projects.find((p) => p.id === e.projectId)?.name} · {t.times(e.count)} ·{' '}
                <time dateTime={e.lastAt} title={absoluteTime(e.lastAt)}>
                  {relativeTime(e.lastAt)}
                </time>
              </p>
              {saidOf(e) ? <span className="change-reason">{saidOf(e)}</span> : null}
            </div>
            <Button
              small
              variant="ghost"
              aria-label={text.joins.labelled(t.gotIt, titleOf(e))}
              onClick={() => void dismissNotices([e])}
            >
              {t.gotIt}
            </Button>
          </li>
        ))}
      </ul>
    </>
  )
}

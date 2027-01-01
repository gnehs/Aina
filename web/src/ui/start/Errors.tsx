/** What went wrong in all projects, the same thing as one card. Its log is where the card leads. */
import { AinaIcon, Button } from '@aina/ui'
import { useRef, useState } from 'react'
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

const placeOf = (e: ErrorNotice): Route =>
  e.what === 'automation_failed'
    ? { name: 'automation', projectId: e.projectId, show: e.triggerId }
    : { name: 'node', projectId: e.projectId, nodeId: e.nodeId }

/** More than this many are folded away until asked for. */
const SHOWN = 3

const keyOf = (e: ErrorNotice) => `${e.projectId} ${e.item}`

export function Errors({ items }: { items: readonly ErrorNotice[] }) {
  const projects = useWorkspace((s) => s.projects)
  const [all, setAll] = useState(false)
  /** The card someone is on stays, though newer ones have pushed it past those shown. */
  const held = useRef<string | null>(null)
  const shown = all ? items : items.filter((e, i) => i < SHOWN || keyOf(e) === held.current)

  const open = (e: ErrorNotice) => {
    // The app's page shows the part of its details that has the log.
    if (e.what !== 'automation_failed') {
      storeOf(e.projectId, e.nodeId).openWith({ page: noticeRules[e.what].page })
    }
    navigate(placeOf(e))
  }

  return (
    <>
      <ul className="start-errors">
        {shown.map((e) => (
          <li
            key={keyOf(e)}
            className="start-error"
            data-what={e.what}
            onFocus={() => {
              held.current = keyOf(e)
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) held.current = null
            }}
          >
            <AinaIcon name="danger-circle" />
            <div>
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
              <p>
                {projects.find((p) => p.id === e.projectId)?.name} · {t.times(e.count)} ·{' '}
                <time dateTime={e.lastAt} title={absoluteTime(e.lastAt)}>
                  {relativeTime(e.lastAt)}
                </time>
              </p>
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
      {items.length > shown.length ? (
        <Button className="start-errors-more" small variant="ghost" onClick={() => setAll(true)}>
          {t.moreErrors(items.length - shown.length)}
        </Button>
      ) : null}
    </>
  )
}

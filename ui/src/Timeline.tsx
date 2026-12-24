import './base.css'
import './Timeline.css'
import type { ReactNode } from 'react'
import { parts } from './date/day'
import { text } from './text'
import type { TimelineItemProps, TimelineProps } from './types'

export function Timeline({ label, children }: TimelineProps) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets
    <ol className="aina-timeline" role="list" aria-label={label}>
      {children}
    </ol>
  )
}

/** A clock shows as it is, with its date under it. A date alone shows with its weekday. Anything else is left. */
function When({ time }: { time: ReactNode }) {
  const found = typeof time === 'string' ? /^(\d{4}-\d{2}-\d{2})?[T ]?(\d{2}:\d{2})?/.exec(time) : null
  const [, day, clock] = found ?? []
  if (!day && !clock) return <span>{time}</span>
  const at = day ? parts(day) : null
  const short = at ? text.date.short(at.month, at.date) : ''
  return (
    <time dateTime={String(time)}>
      <span>{clock ?? short}</span>
      {at ? <small>{clock ? short : text.date.week(text.date.weekdays[at.weekday] ?? '')}</small> : null}
    </time>
  )
}

export function TimelineItem({ time, title, meta, icon, actions, onClick, children }: TimelineItemProps) {
  return (
    <li className="aina-event">
      {time ? (
        <div className="aina-event-time">
          <When time={time} />
        </div>
      ) : null}
      <span className="aina-event-mark" data-icon={icon ? true : undefined} aria-hidden="true">
        {icon}
      </span>
      <div className="aina-event-main">
        {onClick ? (
          <button type="button" className="aina-event-title" onClick={onClick}>
            {title}
          </button>
        ) : (
          <div className="aina-event-title">{title}</div>
        )}
        {meta ? <div className="aina-event-meta">{meta}</div> : null}
        {children}
      </div>
      {actions ? <div className="aina-event-actions">{actions}</div> : null}
    </li>
  )
}

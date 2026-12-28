import './base.css'
import './Timeline.css'
import { Children, type CSSProperties, createContext, isValidElement, type ReactNode, useContext } from 'react'
import { parts } from './date/day'
import { pageLook } from './look'
import { text } from './text'
import type { TimelineItemProps, TimelineProps } from './types'

/** Where a stop stands in its day. A stop that is not directly in the Timeline, or has no hour, knows nothing of it. */
type Place = { when?: 'past' | 'now' | 'over' | 'next'; apart?: number; past?: number; next?: number | null }
const Placed = createContext<Place>({})

/** The hour of a date and time, as the time of a stop shows it. */
const clockOf = (until: string) => /[T ](\d{2}:\d{2})/.exec(until)?.[1] ?? until
const minutesOf = (time: unknown) => {
  const [, h, m] = (typeof time === 'string' && /(?:^|[T ])(\d{2}):(\d{2})/.exec(time)) || []
  return h ? Number(h) * 60 + Number(m) : null
}

/** Six hours. What takes longer is drawn as long as that. */
const longest = 360

/**
 * With a look a day reads by its times. Where a stop says until when, a minute is as long everywhere: a stay,
 * the gap after it, and where in it the clock is now. Where none does, the stops stand evenly.
 */
export function Timeline({ label, now, children }: TimelineProps) {
  const stops = Children.toArray(children)
  const propsOf = (stop: ReactNode) => (isValidElement<Partial<TimelineItemProps>>(stop) ? stop.props : {})
  const at = stops.map((stop) => minutesOf(propsOf(stop).time))
  const scaled = stops.some((stop) => propsOf(stop).until)
  const clock = minutesOf(now)
  const current = clock === null ? -1 : at.findLastIndex((t) => t !== null && t <= clock)
  /** Done, and the next one has not begun: the clock is in the gap between them. */
  const ended = (i: number) => {
    const until = minutesOf(propsOf(stops[i]).until)
    return until !== null && clock !== null && until > (at[i] ?? 0) && until <= clock
  }
  const place = (i: number): Place => {
    const [from, next] = [at[i] ?? null, at[i + 1] ?? null]
    return {
      when: clock === null ? undefined : i < current ? 'past' : i === current ? (ended(i) ? 'over' : 'now') : 'next',
      apart: scaled && from !== null && next !== null ? Math.min(longest, next - from) : undefined,
      next,
      past: i === current && from !== null && clock !== null ? clock - from : undefined,
    }
  }
  return (
    // biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets
    <ol className="aina-timeline" role="list" aria-label={label} data-scaled={(pageLook() && scaled) || undefined}>
      {pageLook()
        ? stops.map((stop, i) => (
            <Placed key={isValidElement(stop) ? stop.key : i} value={place(i)}>
              {stop}
            </Placed>
          ))
        : children}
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

export function TimelineItem(props: TimelineItemProps) {
  const { when, apart, past, next } = useContext(Placed)
  const { time, until } = props
  if (!pageLook())
    return (
      <li className="aina-event">
        <Stop {...props} />
      </li>
    )
  const [from, to] = [minutesOf(time), minutesOf(until)]
  const stay = from !== null && to !== null ? Math.min(longest, to - from) : undefined
  const over = when === 'over'
  return (
    <li
      className="aina-moment"
      data-until={until ? '' : undefined}
      data-when={over ? 'past' : when}
      data-over={(over && next !== null) || undefined}
      style={{ '--aina-apart': apart, '--aina-stay': stay, '--aina-past': past } as CSSProperties}
    >
      <div className="aina-event">
        <Stop {...props} />
      </div>
      {/* The next one says so itself where it begins at once. */}
      {until && (to === null || to !== next) ? <span className="aina-moment-until">{clockOf(until)}</span> : null}
      {when === 'now' || (over && next !== null) ? <span className="aina-moment-now">{text.timeline.now}</span> : null}
    </li>
  )
}

function Stop({ time, until, title, meta, icon, actions, onClick, children }: TimelineItemProps) {
  return (
    <>
      {time ? (
        <div className="aina-event-time">
          <When time={time} />
          {until && !pageLook() ? <small>{until}</small> : null}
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
    </>
  )
}

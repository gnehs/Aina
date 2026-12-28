import { Badge, Button, ButtonLink, Dialog, IconButton, ListItem, Notice, toast } from '@aina/ui'
import {
  BedDouble,
  Camera,
  ChevronLeft,
  ChevronRight,
  Copy,
  Lightbulb,
  ListChecks,
  LogOut,
  MapPin,
  Plane,
  Route,
  TrainFront,
  Utensils,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { hotelMap } from './config'
import { fill } from './fill'
import { Markdown } from './Markdown'
import { reserved, splitSeat } from './say'
import { source } from './source'
import { cell, type Day, dayPath, dueOf, isDone, type Row, type Trip } from './state'
import { at, dayIdeas, type Hotel, hub, isRide, mapUrl, routeUrl, type Stop, shortDate } from './trip'
import { words } from './words'

/** 大字那一站在哪裡。 */
export function Where({ stop: s, riding }: { stop: Stop; riding: boolean }) {
  const place = isRide(s) ? (riding ? '' : s.from) : s.map
  return place ? (
    <ButtonLink small className="where" href={mapUrl(isRide(s) && s.kind !== source.kinds.flight ? hub(place) : place)}>
      <MapPin />
      {words.openMap}
    </ButtonLink>
  ) : null
}

export const MapLink = ({ query, name }: { query: string; name: string }) => (
  <ButtonLink
    small
    variant="ghost"
    className="icon-link"
    href={mapUrl(query)}
    aria-label={fill(words.seeOnGoogle, { name })}
    title={words.google}
  >
    <MapPin />
  </ButtonLink>
)

/** 還沒確認的、還沒選班次的，寫在那一站的說明下面。 */
export function StopMore({ stop: s }: { stop: Stop }) {
  const pick = isRide(s) && !s.dep
  return pick || s.status === 'open' ? (
    <div className="stop-more">
      {s.status === 'open' ? <Badge tone="warning">{source.statuses.open}</Badge> : null}
      {pick ? (
        <ButtonLink small href={routeUrl(s.from, s.to)}>
          <Route />
          {words.findTrains}
        </ButtonLink>
      ) : null}
    </div>
  ) : null
}
export const mapOf = (s: Stop) => (!isRide(s) && s.map ? <MapLink query={s.map} name={s.name} /> : undefined)

/** 標籤和值，一排短的。座位這種有字有數字的，Stat 會把字縮小，所以自己排。 */
export const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="facts">
    {items
      .filter(([, v]) => v)
      .map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
  </dl>
)
export function seatFacts(s: Stop): [string, ReactNode][] {
  const seat = splitSeat(s.seat)
  if (!seat)
    return [
      [words.seat, s.seat || s.seatKind],
      [words.booking, reserved(s)],
    ]
  return [
    [words.carLabel, fill(words.carName, { car: seat.car })],
    [words.seat, seat.seats],
  ]
}

export function Code({ label, value }: { label: string; value: string }) {
  const copy = () =>
    navigator.clipboard.writeText(value).then(
      () => toast(fill(words.copied, { label }), { type: 'success' }),
      () => toast(words.copyFailed, { type: 'error' }),
    )
  return (
    <div className="code">
      <p>{label}</p>
      <strong>{value}</strong>
      <IconButton label={fill(words.copy, { label })} onClick={copy}>
        <Copy />
      </IconButton>
    </div>
  )
}

export function Proposal({ day, ideas, main }: { day: Day; ideas: string; main?: boolean }) {
  const text = dayIdeas(ideas, day.date)
  if (!text) return null
  const inside = (
    <>
      <Lightbulb />
      {main ? words.seeIdeas : words.seeEvents}
    </>
  )
  return (
    <Dialog
      wide
      trigger={main ? <Button variant="primary">{inside}</Button> : <Button wide>{inside}</Button>}
      title={fill(words.ideasTitle, { date: shortDate(day.date), title: day.title })}
      description={words.ideasBy}
    >
      <Markdown text={text} />
    </Dialog>
  )
}

/** 這一站是什麼：吃飯、飛機、車，其他的是景點。 */
export const KindIcon = ({ stop: s }: { stop: Stop }) =>
  s.kind === source.kinds.food ? (
    <Utensils />
  ) : s.kind === source.kinds.flight ? (
    <Plane />
  ) : isRide(s) || s.kind === source.kinds.rail ? (
    <TrainFront />
  ) : (
    <Camera />
  )

/** 今天還沒過時間的退房。 */
export function checkOutOf(day: Day, days: Day[], now: number) {
  const left = days[days.indexOf(day) - 1]?.hotel
  if (left?.checkOut !== day.date) return undefined
  const by = left.outTime ? at(day.date, left.outTime) : null
  return by != null && now >= by ? undefined : left
}

/** 那天要退的和晚上住的。今天要退的在「要處理的事」，才不會被排在最後面。 */
export function NightItems({ day, days, live, go }: { day: Day; days: Day[]; live: boolean; go: (p: string) => void }) {
  const out = live ? undefined : checkOutOf(day, days, 0)
  const { hotel } = day
  return (
    <>
      {out ? (
        <ListItem
          icon={<LogOut />}
          title={out.name}
          meta={words.checkOut}
          value={out.outTime ? fill(words.until, { time: out.outTime }) : undefined}
          onClick={() => go('stay')}
        />
      ) : null}
      {hotel ? (
        <ListItem
          icon={<BedDouble />}
          title={hotel.name}
          meta={[
            hotel.checkIn === day.date ? fill(words.checkInTonight, { time: hotel.inTime }) : words.sleepHere,
            hotel.code ? `${words.orderNo}\u00a0${hotel.code}` : '',
          ]
            .filter(Boolean)
            .join(words.stop)}
          actions={hotelMap(hotel) ? <MapLink query={hotelMap(hotel)} name={hotel.name} /> : null}
          onClick={() => go('stay')}
        />
      ) : null}
    </>
  )
}
export const hasNight = (day: Day, days: Day[], live: boolean) =>
  Boolean(day.hotel || (!live && checkOutOf(day, days, 0)))

const { task } = source.columns.prep

/** 出發前：還有幾件事沒做，最早的是哪一件。 */
export function BeforeItem({ prep, go }: { prep: Row[]; go: (p: string) => void }) {
  const left = prep.filter((r) => !isDone(r)).sort((a, b) => (dueOf(a) < dueOf(b) ? -1 : 1))
  const first = left[0]
  if (!first) return null
  return (
    <ListItem
      icon={<ListChecks />}
      title={fill(words.leftToDo, { n: left.length })}
      meta={fill(dueOf(first) ? words.doFirstBy : words.doFirst, {
        date: dueOf(first) ? shortDate(dueOf(first)) : '',
        task: cell(first, task),
      })}
      actions={<ChevronRight />}
      onClick={() => go('prep')}
    />
  )
}
/** 今天要退房的、今天到期的一件一件列，之前過期的合成一列，才不會把今天的行程擠下去。 */
export function TodoItems({
  todo,
  out,
  day,
  live,
  go,
  brief,
}: {
  todo: Row[]
  out?: Hotel
  day: Day
  live: boolean
  go: (p: string) => void
  brief?: boolean
}) {
  const late = todo.filter((r) => dueOf(r) < day.date)
  const row = (key: string, title: string, meta: ReactNode, to = 'prep', icon = <ListChecks />) => (
    <ListItem key={key} icon={icon} title={title} meta={meta} actions={<ChevronRight />} onClick={() => go(to)} />
  )
  const [one] = late
  const leave = out ? (out.outTime ? fill(words.leaveBy, { time: out.outTime }) : words.leaveToday) : ''
  const lateToo = late.length ? fill(words.lateAmong, { n: late.length }) : ''
  const count =
    late.length === todo.length
      ? fill(words.lateCount, { n: late.length })
      : `${fill(words.toDoCount, { n: todo.length })}${lateToo}`
  // 只寫前兩件，其他的到「準備」看。
  const names = (rows: Row[]) =>
    rows
      .slice(0, 2)
      .map((r) => cell(r, task))
      .join(words.list) + (rows.length > 2 ? '…' : '')
  // 手機上只佔一列，不把今天的行程擠下去。
  if (brief && out && todo.length)
    return row('all', leave, fill(late.length === todo.length ? words.besides : words.andStill, { what: count }))
  if (brief && todo.length > 1) return row('all', count, names(todo))
  return (
    <>
      {out ? row('out', leave, out.name, 'stay', <LogOut />) : null}
      {todo
        .filter((r) => dueOf(r) === day.date)
        .map((r) => row(r.rowId, cell(r, task), live ? words.doToday : words.doBeforeDay))}
      {one && late.length === 1
        ? row(
            one.rowId,
            cell(one, task),
            <span className="late">{fill(words.expired, { date: shortDate(dueOf(one)) })}</span>,
          )
        : one
          ? row('late', fill(words.lateCount, { n: late.length }), names(late))
          : null}
    </>
  )
}

export function Around({ day, days, go }: { day: Day; days: Day[]; go: (p: string) => void }) {
  const i = days.indexOf(day)
  const [prev, next] = [days[i - 1], days[i + 1]]
  return (
    <nav className="around" aria-label={words.around}>
      {prev ? (
        <Button onClick={() => go(dayPath(prev.date))}>
          <ChevronLeft />
          {shortDate(prev.date)} {prev.title}
        </Button>
      ) : (
        <span />
      )}
      {next ? (
        <Button onClick={() => go(dayPath(next.date))}>
          {shortDate(next.date)} {next.title}
          <ChevronRight />
        </Button>
      ) : null}
    </nav>
  )
}

export const Problem = ({ trip }: { trip: Trip }) =>
  trip.problem ? <Notice tone="danger">{trip.problem.message}</Notice> : null

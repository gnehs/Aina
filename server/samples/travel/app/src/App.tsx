/*
 * 主角：這天的地圖。北海道一天去的地方少、離得遠，先看懂往哪個方向走。
 * 第一眼：接下來幾點去哪，地圖上同一個顏色的那個號碼就是它。
 * 第二眼：這天剩下的站，號碼和地圖上的一樣，按了地圖就標出來。
 */
import {
  Button,
  Card,
  DateBar,
  Divider,
  EmptyState,
  IconButton,
  List,
  ListItem,
  Loading,
  Page,
  Section,
  Stat,
  Timeline,
  TimelineItem,
} from '@aina/ui'
import { Maximize2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import './common.css'
import './app.css'
import { fill } from './fill'
import { countOf, MapPage, Missing, Pin } from './MapPage'
import { Prep, Stay, Tickets } from './pages'
import {
  Around,
  BeforeItem,
  checkOutOf,
  Facts,
  hasNight,
  KindIcon,
  mapOf,
  NightItems,
  Problem,
  Proposal,
  StopMore,
  seatFacts,
  TodoItems,
  Where,
} from './parts'
import { RouteMap } from './RouteMap'
import { bigSeat, clockFor, headline, lasts, metaOf, reserved, timeOf, titleOf, whole, zones } from './say'
import { type Day, dayPath, isDone, type Trip, todoOf, useHash, useNow, useTrip, useWide } from './state'
import { TABS, Tabs, viewOf } from './tabs'
import { focus, isPast, isRide, isTimed, longDate, type Stop, span, weekday } from './trip'
import { words } from './words'

export function App() {
  const { path, query, go } = useHash()
  const { now, pinned } = useNow(query.get('now'))
  const trip = useTrip(now)
  const wide = useWide()
  const { days, today } = trip
  const view = viewOf(path)
  const day = days.find((d) => dayPath(d.date) === path) ?? days.find((d) => d.date === today) ?? days[0]
  const mapDay = view === 'map' ? (days.find((d) => `map-${dayPath(d.date)}` === path) ?? null) : null
  const shown = view === 'map' ? mapDay : view === 'day' ? day : null
  const open = (date: string) => go(view === 'map' ? `map-${dayPath(date)}` : dayPath(date))
  // 換畫面或換天就回到最上面
  useEffect(() => void window.scrollTo({ top: 0 }), [path])

  const tabs = (
    <Tabs
      view={view}
      undone={trip.prep.filter((r) => !isDone(r)).length}
      onView={(v) =>
        go(
          v === 'day'
            ? shown
              ? dayPath(shown.date)
              : ''
            : v === 'map' && view === 'day' && day
              ? `map-${dayPath(day.date)}`
              : v,
        )
      }
    />
  )
  const nth = day ? days.indexOf(day) + 1 : 0
  return (
    <Page
      width="full"
      title={
        view === 'day' && day
          ? day.title
          : view === 'day'
            ? words.area
            : (TABS.find((t) => t.view === view)?.label ?? '')
      }
      description={
        view === 'day' && day
          ? [fill(words.dayLine, { date: longDate(day.date), n: nth }), day.note].filter(Boolean).join(words.stop)
          : undefined
      }
      nav={
        wide ? (
          <div className="rail">
            {tabs}
            {days.length ? (
              <List label={words.everyDay}>
                {days.map((d) => (
                  <ListItem
                    key={d.date}
                    icon={
                      <span className="day-no" data-tone={d.tone}>
                        {Number(d.date.slice(8))}
                      </span>
                    }
                    title={d.title}
                    meta={`${d.date === today ? words.today : fill(words.onWeekday, { w: weekday(d.date) })}${words.comma}${countOf(d)}`}
                    current={d === shown}
                    onClick={() => open(d.date)}
                  />
                ))}
              </List>
            ) : null}
          </div>
        ) : (
          tabs
        )
      }
    >
      {pinned ? (
        <p className="pinned">{fill(words.pinned, { time: query.get('now')?.replace('T', ' ') ?? '' })}</p>
      ) : null}
      <Problem trip={trip} />
      {!wide && shown ? (
        <DateBar label={words.dates} dates={days.map((d) => d.date)} value={shown.date} onChange={open} />
      ) : null}
      {trip.loading ? (
        trip.problem ? null : (
          <Loading of="cards" />
        )
      ) : view === 'tickets' ? (
        <Tickets trip={trip} now={now} go={go} />
      ) : view === 'stay' ? (
        <Stay trip={trip} />
      ) : view === 'prep' ? (
        <Prep trip={trip} />
      ) : view === 'map' ? (
        <MapPage days={days} day={mapDay} go={go} />
      ) : day ? (
        <DayView key={day.date} trip={trip} day={day} now={now} go={go} wide={wide} />
      ) : (
        <EmptyState title={words.emptyTrip} />
      )}
      {trip.loading || view === 'map' ? null : <p className="demo">{words.demo}</p>}
    </Page>
  )
}

/** 這一站在地圖上是哪個標記。 */
const markOf = (day: Day, s: Stop) => day.plan.marks.find((m) => m.kind === 'spot' && m.stops.includes(s))
const stationOf = (day: Day, s: Stop) => day.plan.marks.findLast((m) => m.kind === 'station' && m.stops.includes(s))

function DayView({
  trip,
  day,
  now,
  go,
  wide,
}: {
  trip: Trip
  day: Day
  now: number
  go: (p: string) => void
  wide: boolean
}) {
  const { days, today, prep, ideas, away } = trip
  const live = day.date === today
  const [picked, setPicked] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const map = useRef<HTMLDivElement>(null)
  const pick = (name: string) => {
    setPicked((old) => (old === name ? null : name))
    // 手機上地圖在最上面，按了清單就回去看它在哪裡。
    if (!wide) map.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  const timed = day.stops.filter((s) => s.start != null)
  const blank = day.stops.filter((s) => s.start == null)
  const done = live && Boolean(timed.length) && !focus(day.stops, now).riding && !focus(day.stops, now).next
  const past = live ? timed.filter((s) => done || isPast(s, timed, now)) : []
  const open = all || done
  const stops = open ? timed : timed.filter((s) => !past.includes(s))
  const { riding, next } = live ? focus(day.stops, now) : { riding: undefined, next: timed.find(isTimed) ?? timed[0] }
  const main = riding ?? next
  const target = main ? (markOf(day, main) ?? stationOf(day, main))?.place.name : undefined
  const shown = useMemo(() => [day], [day])
  const todo = todoOf(day, prep, live)
  const out = live ? checkOutOf(day, days, now) : undefined
  const before = away > 0 && day === days[0]

  const work =
    before || out || todo.length ? (
      <List label={words.work}>
        {before ? (
          <BeforeItem prep={prep} go={go} />
        ) : (
          <TodoItems todo={todo} out={out} day={day} live={live} go={go} brief={!wide} />
        )}
      </List>
    ) : null
  const card =
    main || live ? (
      <Next stop={main} day={day} live={live} riding={Boolean(riding)} now={now} away={before ? away : 0} />
    ) : null

  return (
    <div className="day">
      {wide ? null : card}
      {day.plan.marks.length ? (
        <div className="day-map" ref={map}>
          <RouteMap
            days={shown}
            one
            picked={picked}
            onPick={pick}
            onDay={() => {}}
            next={live ? target : undefined}
            still={!wide}
          />
          {wide ? null : (
            <IconButton label={words.bigger} className="bigger" onClick={() => go(`map-${dayPath(day.date)}`)}>
              <Maximize2 />
            </IconButton>
          )}
        </div>
      ) : null}
      <div className="day-flow" data-done={done || undefined}>
        {wide ? card : null}
        {live && !out ? null : work}
        {blank.map((s) => (
          <Card key={s.id} title={timed.length ? words.restUnplanned : words.unplanned} meta={s.note}>
            <Proposal day={day} ideas={ideas} main />
          </Card>
        ))}
        {timed.length ? (
          <Section
            title={live ? words.today : words.thisDay}
            actions={
              past.length && !done ? (
                <Button small variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
                  {fill(all ? words.hidePast : words.showPast, { n: past.length })}
                </Button>
              ) : null
            }
          >
            {stops.length ? (
              <Timeline label={words.timeline} now={live ? clockFor(timed, now) : undefined}>
                {stops.map((s) => {
                  const mark = isRide(s) ? undefined : markOf(day, s)
                  return (
                    <TimelineItem
                      key={s.id}
                      time={timeOf(s)}
                      until={s.arr || undefined}
                      icon={mark ? <Pin mark={mark} next={live && s === main} /> : <KindIcon stop={s} />}
                      title={titleOf(s)}
                      meta={metaOf(s, s === main && isTimed(s)) || undefined}
                      onClick={mark ? () => pick(mark.place.name) : undefined}
                      actions={mapOf(s)}
                    >
                      <StopMore stop={s} />
                    </TimelineItem>
                  )
                })}
              </Timeline>
            ) : null}
          </Section>
        ) : null}
        {live && !out ? work : null}
        <Missing day={day} />
        {hasNight(day, days, live) ? (
          <Section title={words.night}>
            <List label={words.night}>
              <NightItems day={day} days={days} live={live} go={go} />
            </List>
          </Section>
        ) : null}
        {blank.length ? null : <Proposal day={day} ideas={ideas} />}
        <Around day={day} days={days} go={go} />
      </div>
    </div>
  )
}

/** 接下來的時間和地方。今天才用主色，其他天只是先看這天從哪裡開始。 */
function Next({
  stop: s,
  day,
  live,
  riding,
  now,
  away,
}: {
  stop?: Stop
  day: Day
  live: boolean
  riding: boolean
  now: number
  away: number
}) {
  if (!s)
    return (
      <Card main>
        <Stat
          main
          label={words.today}
          value={words.tripDone}
          meta={day.hotel ? fill(words.backTo, { name: day.hotel.name }) : undefined}
        />
      </Card>
    )
  const ride =
    live && !riding ? day.stops.find((o) => isTimed(o) && o !== s && o.start != null && o.start > now) : undefined
  const big = headline(s)
  const label = away
    ? fill(words.leavesIn, { n: away })
    : riding
      ? fill(words.riding, { time: span((s.end ?? now) - now) })
      : live
        ? fill(words.upNext, { time: span((s.start ?? now) - now) })
        : words.startsHere
  const arrives = fill(words.arrivesAt, { time: s.arr, place: s.to })
  return (
    <Card main={live}>
      <Stat
        main
        label={label}
        value={riding ? arrives : big.value}
        meta={
          [
            riding ? '' : big.more,
            isTimed(s)
              ? [riding ? '' : `${arrives}${words.comma}${lasts(s)}`, whole(s.train), bigSeat(s), reserved(s), zones(s)]
                  .filter(Boolean)
                  .join(words.comma)
              : metaOf(s),
          ]
            .filter(Boolean)
            .join(words.stop) || undefined
        }
      />
      {s.seat ? <Facts items={seatFacts(s)} /> : null}
      {live ? <Where stop={s} riding={riding} /> : null}
      {ride ? (
        <>
          <Divider />
          <Facts items={[[words.nextRide, `${ride.dep} ${ride.train}`], ...seatFacts(ride)]} />
        </>
      ) : null}
    </Card>
  )
}

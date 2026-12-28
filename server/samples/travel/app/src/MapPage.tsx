import { Button, List, ListItem, Section } from '@aina/ui'
import { BedDouble, ChevronRight, TrainFront } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { hotelMap } from './config'
import { fill } from './fill'
import { MapLink } from './parts'
import type { Mark } from './places'
import { RouteMap } from './RouteMap'
import { type Day, dayPath } from './state'
import { isRide, longDate, shortDate } from './trip'
import { words } from './words'

export const countOf = ({ plan, stops }: Day) => {
  const n = plan.marks.filter((m) => m.kind === 'spot').length
  return n ? fill(words.placeCount, { n }) : stops.some(isRide) ? words.onlyRides : words.noPlaces
}
/** 地點自己的名字不再寫一次。英文字和中文之間空一格。 */
const noteOf = (m: Mark) =>
  m.notes
    .map((n) => (n.endsWith(` ${m.place.name}`) ? n.slice(0, -m.place.name.length - 1) : n))
    .map((n) => n.replace(/([A-Za-z0-9])(?=[\u3040-\u30ff\u4e00-\u9fff])/g, '$1 '))
    .join(words.comma)
export const Pin = ({ mark: m, next }: { mark: Mark; next?: boolean }) => (
  <span className="pin" data-kind={m.kind} data-when={next ? 'next' : undefined}>
    {m.kind === 'spot' ? m.no : m.kind === 'hotel' ? <BedDouble /> : <TrainFront />}
  </span>
)
export const Missing = ({ day }: { day: Day }) =>
  day.plan.missing.length ? (
    <p className="missing">{fill(words.missing, { names: day.plan.missing.join(words.list) })}</p>
  ) : null

/** 大張的地圖，旁邊是這天去的地方；沒選哪天時是每一天。 */
export function MapPage({ days, day, go }: { days: Day[]; day: Day | null; go: (p: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  const date = day?.date
  useEffect(() => setPicked(null), [date])
  const pick = (name: string) => setPicked((old) => (old === name ? null : name))
  const shown = useMemo(() => (day ? [day] : days), [day, days])
  const showDay = (d: string) => go(`map-${dayPath(d)}`)
  return (
    <div className="map-page">
      <div className="map-frame">
        <RouteMap days={shown} one={Boolean(day)} picked={picked} onPick={pick} onDay={showDay} />
        {day ? (
          <Button className="map-all" onClick={() => go('map')}>
            {words.wholeTrip}
          </Button>
        ) : null}
      </div>
      {day ? (
        <Section
          title={`${shortDate(day.date)} ${day.title}`}
          actions={
            <Button small variant="ghost" onClick={() => go(dayPath(day.date))}>
              {words.thisDayPlan}
              <ChevronRight />
            </Button>
          }
        >
          {day.plan.marks.length ? (
            <List label={words.thisDayPlaces}>
              {day.plan.marks.map((m) => (
                <ListItem
                  key={m.place.name}
                  icon={<Pin mark={m} />}
                  title={m.place.name}
                  meta={noteOf(m)}
                  current={picked === m.place.name}
                  onClick={() => pick(m.place.name)}
                  actions={
                    <MapLink
                      query={(m.hotel && hotelMap(m.hotel)) || m.stops.find((s) => s.map)?.map || m.place.name}
                      name={m.place.name}
                    />
                  }
                />
              ))}
            </List>
          ) : (
            <p>{words.noneThisDay}</p>
          )}
          <Missing day={day} />
        </Section>
      ) : (
        <Section title={words.everyDay}>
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
                meta={`${longDate(d.date)}${words.comma}${countOf(d)}`}
                actions={<ChevronRight />}
                onClick={() => showDay(d.date)}
              />
            ))}
          </List>
        </Section>
      )}
    </div>
  )
}

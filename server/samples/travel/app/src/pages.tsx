import { database } from '@aina/sdk'
import {
  Badge,
  Card,
  Checkbox,
  DetailList,
  DetailRow,
  Divider,
  EmptyState,
  Grid,
  List,
  ListItem,
  Section,
  Stack,
  Stat,
  toast,
} from '@aina/ui'
import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { hotelMap } from './config'
import { fill } from './fill'
import { Code, Facts, MapLink, seatFacts } from './parts'
import { bigSeat, booked, lasts, zones } from './say'
import { source } from './source'
import { cell, dayPath, dueOf, isDone, type Row, type Trip, useCanWrite, useWide } from './state'
import { longDate, nights, type Stop, shortDate, weekday } from './trip'
import { words } from './words'

const { database: DB, tables, columns } = source

type Go = (path: string) => void
const Rows = ({ items }: { items: [string, string][] }) => (
  <div className="rows">
    <DetailList>
      {items
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <DetailRow key={k} label={k}>
            {v}
          </DetailRow>
        ))}
    </DetailList>
  </div>
)

/** 訂好的一段：幾點、從哪到哪，下面是座位。 */
function RideCard({ stop: s, past, children }: { stop: Stop; past: boolean; children: ReactNode }) {
  return (
    <div className="ride" data-past={past || undefined}>
      <Card>
        {children}
        <Stat
          label={s.train || s.name}
          value={`${s.dep} ${s.from}`}
          meta={[fill(words.arrivesAt, { time: s.arr, place: s.to }), lasts(s)].filter(Boolean).join(words.comma)}
        />
        {s.seat || s.seatKind || s.status === 'booked' ? (
          <Facts items={[...seatFacts(s), [words.luggage, bigSeat(s)]]} />
        ) : null}
        {zones(s) || s.note ? <p className="ride-note">{[zones(s), s.note].filter(Boolean).join(words.stop)}</p> : null}
        {s.status === 'open' ? <Badge tone="warning">{source.statuses.open}</Badge> : null}
      </Card>
    </div>
  )
}

export function Tickets({ trip: { days, passes }, now, go }: { trip: Trip; now: number; go: Go }) {
  const wide = useWide('(min-width: 768px)')
  const rides = days.flatMap((d) => booked(d.stops).map((s) => ({ d, s })))
  const over = (s: Stop) => s.end != null && s.end <= now
  const left = rides.filter(({ s }) => !over(s))
  const past = rides.filter(({ s }) => over(s))
  const card = ({ d, s }: (typeof rides)[number]) => (
    <RideCard key={s.id} stop={s} past={over(s)}>
      <button type="button" className="to-day" onClick={() => go(dayPath(d.date))}>
        {longDate(d.date)}
        <span>{d.title}</span>
        <ChevronRight />
      </button>
    </RideCard>
  )
  if (!rides.length && !passes.length) return <EmptyState title={words.noTickets} />
  return (
    <>
      {passes.map((p) => {
        const c = columns.passes
        const count = cell(p, c.count)
        const code = cell(p, c.code)
        return (
          <Card key={p.rowId}>
            <Grid size="large">
              <Stack>
                <Stat
                  label={[cell(p, c.name), count ? fill(words.sheetCount, { n: count }) : '']
                    .filter(Boolean)
                    .join(words.comma)}
                  value={fill(words.range, {
                    a: shortDate(cell(p, c.start).slice(0, 10)),
                    b: shortDate(cell(p, c.end).slice(0, 10)),
                  })}
                />
                {code ? <Code label={words.passCode} value={code} /> : null}
              </Stack>
              <details className="pass-more" open={wide || undefined}>
                <summary>{words.passMore}</summary>
                <Rows items={[c.collect, c.bring, c.covers, c.excludes, c.note].map((k) => [k, cell(p, k)])} />
              </details>
            </Grid>
          </Card>
        )
      })}
      {left.length ? <div className="rides">{left.map(card)}</div> : null}
      {past.length ? (
        <Section title={words.ridden}>
          <div className="rides">{past.map(card)}</div>
        </Section>
      ) : null}
    </>
  )
}

export function Stay({ trip: { hotels, today } }: { trip: Trip }) {
  if (!hotels.length) return <EmptyState title={words.noStays} />
  return (
    <Grid size="large">
      {[...hotels.filter((h) => h.checkOut > today), ...hotels.filter((h) => h.checkOut <= today)].map((h) => {
        const here =
          h.checkIn === today
            ? words.tonight
            : h.checkOut === today
              ? words.leavingToday
              : h.checkIn < today && today < h.checkOut
                ? words.hereNow
                : ''
        const price = h.price == null ? '' : `¥${h.price.toLocaleString(words.lang)}`
        return (
          <div className="hotel" key={h.id} data-tone={h.tone} data-past={h.checkOut < today || undefined}>
            <Card>
              <div className="hotel-head">
                <p>{[h.city, fill(words.nights, { n: nights(h) }), here].filter(Boolean).join(words.comma)}</p>
                <h2>{h.name}</h2>
                {hotelMap(h) ? <MapLink query={hotelMap(h)} name={h.name} /> : null}
              </div>
              <div className="nights">
                <Stat
                  label={fill(words.checkInOn, { w: weekday(h.checkIn) })}
                  value={shortDate(h.checkIn)}
                  meta={h.inTime ? fill(words.from, { time: h.inTime }) : undefined}
                />
                <Stat
                  label={fill(words.checkOutOn, { w: weekday(h.checkOut) })}
                  value={shortDate(h.checkOut)}
                  meta={h.outTime ? fill(words.until, { time: h.outTime }) : undefined}
                />
              </div>
              {h.code ? (
                <Code
                  // 中文接英文字時空一格。
                  label={fill(words.siteOrder, { site: /\w$/.test(h.site) ? `${h.site} ` : h.site }).replace('  ', ' ')}
                  value={h.code}
                />
              ) : null}
              <Divider />
              <Rows
                items={[
                  [words.room, h.room],
                  [words.amount, [price, price ? h.paid : ''].filter(Boolean).join(words.comma)],
                  [words.breakfast, h.breakfast],
                  [words.cancel, h.cancel],
                  [words.remark, h.note],
                ]}
              />
            </Card>
          </div>
        )
      })}
    </Grid>
  )
}

export function Prep({ trip: { prep, refreshPrep, today } }: { trip: Trip }) {
  const canWrite = useCanWrite()
  const sorted = [...prep].sort((a, b) => (dueOf(a) < dueOf(b) ? -1 : 1))
  const toggle = (id: string, done: boolean) =>
    database(DB)
      .table(tables.prep)
      .change(id, () => ({ [columns.prep.done]: done }))
      .then(refreshPrep, (e: Error) => {
        toast(e.message, { type: 'error' })
        refreshPrep()
      })
  const item = (r: Row) => {
    const [due, done] = [dueOf(r), isDone(r)]
    const late = !done && due && due < today
    return (
      <ListItem
        key={r.rowId}
        title={
          <Checkbox
            checked={done}
            disabled={!canWrite}
            onChange={(e) => void toggle(r.rowId, e.currentTarget.checked)}
            hint={cell(r, columns.prep.note) || undefined}
          >
            {cell(r, columns.prep.task)}
          </Checkbox>
        }
        value={
          due ? (
            <span className={late || (!done && due === today) ? 'due late' : 'due'}>
              {late
                ? fill(words.expired, { date: shortDate(due) })
                : !done && due === today
                  ? words.today
                  : fill(words.until, { time: shortDate(due) })}
            </span>
          ) : undefined
        }
      />
    )
  }
  const left = sorted.filter((r) => !isDone(r))
  const done = sorted.filter(isDone)
  return (
    <>
      {left.length ? (
        <Section title={fill(words.stillLeft, { n: left.length })}>
          <div className="prep">
            <List label={words.notDone}>{left.map(item)}</List>
          </div>
        </Section>
      ) : (
        <EmptyState title={words.allDone} />
      )}
      {done.length ? (
        <Section title={words.finished}>
          <div className="prep">
            <List label={words.finished}>{done.map(item)}</List>
          </div>
        </Section>
      ) : null}
    </>
  )
}

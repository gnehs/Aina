/** 訂閱: the address at which a calendar app reads this calendar (decision 88), and what goes in it. */
import { AinaIcon, Button, ButtonLink, Checkbox, ConfirmDialog, IconButton } from '@aina/ui'
import { SheetContent, SheetDialog } from '@aina/ui/sheet'
import { DialogBackdrop, DialogClose, DialogTitle } from '@ui-sdk/react/dialog'
import { useCallback, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { Fold } from '../parts/Fold'
import { Reading, useReading } from '../settings/parts'
import { CopyField } from '../share/parts'
import '../../styles/sharing.css'
import type { CalendarOf } from './hidden'

type State = Output<'calendar.feed'>
type Feed = NonNullable<State['feed']>
type Column = Feed['tables'][number]['columns'][number]
const t = text.calendar.subscribe

const ticked = (feed: Feed, tableId: string, columnId: string, included: boolean): Feed => ({
  ...feed,
  tables: feed.tables.map((table) =>
    table.tableId === tableId
      ? { ...table, columns: table.columns.map((c) => (c.id === columnId ? { ...c, included } : c)) }
      : table,
  ),
})

export function Subscribe({ calendar, compact }: { calendar: CalendarOf; compact: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {compact ? (
        <IconButton className="cal-subscribe" label={t.button} onClick={() => setOpen(true)}>
          <AinaIcon name="link" />
        </IconButton>
      ) : (
        <Button className="cal-subscribe" small onClick={() => setOpen(true)}>
          <AinaIcon name="link" />
          {t.button}
        </Button>
      )}
      <SheetDialog open={open} onOpenChange={setOpen}>
        <DialogBackdrop className="aina-backdrop" />
        <SheetContent className="aina-dialog cal-feed" initialFocus="content">
          <DialogTitle className="aina-dialog-title">{t.title}</DialogTitle>
          <div className="aina-dialog-body">
            <Subscription calendar={calendar} />
          </div>
          <DialogClose render={<IconButton label={text.discard.close} className="aina-dialog-close" />}>
            <AinaIcon name="close" />
          </DialogClose>
        </SheetContent>
      </SheetDialog>
    </>
  )
}

/** Read each time the dialog opens. Changes go one after another, so the last answer is the latest. */
function Subscription({ calendar }: { calendar: CalendarOf }) {
  const [state, setState] = useState<State | null>(null)
  const [busy, setBusy] = useState(false)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const waiting = useRef(0)
  const of = calendar === null ? {} : { projectId: calendar }

  const read = useCallback(
    async () => setState(await api.call('calendar.feed', calendar === null ? {} : { projectId: calendar })),
    [calendar],
  )
  const reading = useReading(read)

  const send = (work: () => Promise<State>) => {
    waiting.current++
    queue.current = queue.current.then(async () => {
      try {
        const next = await work()
        if (--waiting.current === 0) setState(next)
      } catch (error) {
        waiting.current--
        reportFailure(error)
        await read().catch(reportFailure)
      }
    })
    return queue.current
  }
  /** One of the buttons, which wait for what they asked. */
  const press = async (work: () => Promise<State>) => {
    setBusy(true)
    await send(work)
    setBusy(false)
  }

  if (!state) return <Reading of={reading} />
  const { feed } = state
  if (!feed) {
    return (
      <>
        <p>{t.intro}</p>
        <Button variant="primary" busy={busy} onClick={() => void press(() => api.call('calendar.feed_open', of))}>
          {t.create}
        </Button>
      </>
    )
  }

  const chosen = feed.tables.reduce((n, table) => n + table.columns.filter((c) => c.included).length, 0)
  const include = (table: Feed['tables'][number], column: Column, included: boolean) => {
    setState({ feed: ticked(feed, table.tableId, column.id, included) })
    const source = { projectId: table.projectId, tableId: table.tableId, columnId: column.id }
    void send(() => api.call('calendar.feed_column', { ...of, of: source, included }))
  }
  const webcal = feed.apple.replace(/^https?:/, 'webcal:')

  return (
    <>
      <section className="cal-feed-way">
        <h3>{t.apple}</h3>
        <ButtonLink href={webcal} variant="primary">
          {t.addApple}
        </ButtonLink>
        <CopyField label={t.appleAddress} value={webcal} copyLabel={t.copy} labelled />
      </section>
      <section className="cal-feed-way">
        <h3>{t.other}</h3>
        <CopyField label={t.otherAddress} value={feed.other} copyLabel={t.copy} labelled />
        <p className="cal-feed-note">{t.googleWhere}</p>
      </section>
      <p className="cal-feed-note">{t.refresh(feed.limit)}</p>
      {feed.tables.length ? (
        <Fold title={t.columns} count={chosen || undefined}>
          {feed.tables.map((table) => (
            <fieldset key={table.tableId} className="cal-feed-table">
              <legend>{calendar === null ? `${table.project}・${table.title}` : table.title}</legend>
              {table.columns.map((column) => (
                <Checkbox
                  key={column.id}
                  checked={column.included}
                  onChange={(e) => include(table, column, e.target.checked)}
                >
                  {column.name}
                </Checkbox>
              ))}
            </fieldset>
          ))}
        </Fold>
      ) : null}
      <div className="cal-feed-end">
        <ConfirmDialog
          trigger={
            <Button small variant="ghost" disabled={busy}>
              {t.replace}
            </Button>
          }
          title={t.replaceTitle}
          description={t.replaceBody}
          confirm={t.replace}
          onConfirm={() => void press(() => api.call('calendar.feed_replace', of))}
        />
        <ConfirmDialog
          trigger={
            <Button small variant="ghost" danger disabled={busy}>
              {t.close}
            </Button>
          }
          title={t.closeTitle}
          description={t.closeBody}
          confirm={t.close}
          danger
          onConfirm={() => void press(() => api.call('calendar.feed_close', of))}
        />
      </div>
    </>
  )
}

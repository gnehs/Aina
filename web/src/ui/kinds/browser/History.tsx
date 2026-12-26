/** Where the person has been in their own tabs of this project's browser, by day. */
import { AinaIcon, Button, Dialog, IconButton, Inline, Input } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import { type MouseEvent, useCallback, useRef, useState } from 'react'
import type { Visit } from '../../../../../server/src/browser/protocol'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { dayOf, timeInDay } from '../../format'
import { Reading, useReading } from '../../settings/parts'
import { Confirm } from '../../share/parts'
import { SiteIcon } from './SiteIcon'
import { shownUrl } from './shown-url'
import './places.css'

const t = text.browser.history

/** Where an address is opened from a list: here, or in a new tab behind with Ctrl, Cmd or the middle button. */
export type Open = (url: string, here: boolean) => void
export const opening = (url: string, open: Open) => ({
  onClick: (e: MouseEvent) => open(url, !(e.metaKey || e.ctrlKey)),
  onAuxClick: (e: MouseEvent) => {
    if (e.button === 1) open(url, false)
  },
  // Or the middle button starts scrolling instead.
  onMouseDown: (e: MouseEvent) => {
    if (e.button === 1) e.preventDefault()
  },
})

export function SiteImage({ projectId, icon }: { projectId: ProjectId; icon: string | null }) {
  if (!icon) return <AinaIcon name="global" width={16} height={16} />
  return <SiteIcon key={icon} src={`/api/browser/icon/${projectId}/${icon}`} />
}

type Props = { projectId: ProjectId; onOpen: Open }

export function History({ open, onClose, ...props }: Props & { open: boolean; onClose: () => void }) {
  return (
    <Dialog title={t.title} wide open={open} onOpenChange={(o) => !o && onClose()}>
      <Visits {...props} />
    </Dialog>
  )
}

function Visits({ projectId, onOpen }: Props) {
  const [find, setFind] = useState('')
  const [shown, setShown] = useState<{ items: readonly Visit[]; next: number | null } | null>(null)
  const [clearing, setClearing] = useState(false)
  /** Only the answer to what was asked last counts. */
  const asked = useRef(0)
  const read = useCallback(async () => {
    const mine = ++asked.current
    const r = await api.call('browser.history', { projectId, find })
    if (mine === asked.current) setShown(r)
  }, [projectId, find])
  const reading = useReading(read)

  const more = async (before: number) => {
    const mine = ++asked.current
    try {
      const r = await api.call('browser.history', { projectId, find, before })
      if (mine === asked.current) setShown((s) => s && { items: [...s.items, ...r.items], next: r.next })
    } catch (error) {
      reportFailure(error)
    }
  }
  const list = useRef<HTMLDivElement>(null)
  const forget = (url: string, at: number) => {
    // The row goes with its button: the keyboard goes on to the one that takes its place.
    requestAnimationFrame(() => {
      const left = list.current?.querySelectorAll<HTMLButtonElement>('[data-remove]')
      left?.[Math.min(at, left.length - 1)]?.focus()
    })
    asked.current++
    setShown((s) => s && { ...s, items: s.items.filter((v) => v.url !== url) })
    void api.call('browser.forget_history', { projectId, url }).catch((error: unknown) => {
      reportFailure(error)
      void reading.again()
    })
  }
  const clear = () => {
    setClearing(false)
    void api.call('browser.forget_history', { projectId, url: null }).then(() => {
      asked.current++
      setShown({ items: [], next: null })
    }, reportFailure)
  }

  const days: { day: string; visits: { v: Visit; at: number }[] }[] = []
  for (const [at, v] of (shown?.items ?? []).entries()) {
    const day = dayOf(new Date(v.at).toISOString())
    if (days.at(-1)?.day !== day) days.push({ day, visits: [] })
    days.at(-1)?.visits.push({ v, at })
  }

  return (
    <div className="browser-history" ref={list}>
      <Input
        type="search"
        aria-label={t.search}
        placeholder={t.search}
        {...noAutofill}
        value={find}
        onChange={(e) => setFind(e.currentTarget.value)}
      />
      {!shown ? (
        <Reading of={reading} />
      ) : !shown.items.length ? (
        <p className="browser-history-empty muted" role="status">
          {find.trim() ? t.none : t.empty}
        </p>
      ) : (
        days.map(({ day, visits }) => (
          <section key={day} aria-label={day}>
            <h3>{day}</h3>
            <ul>
              {visits.map(({ v, at }) => {
                const { host, rest } = shownUrl(v.url)
                const title = v.title || host
                return (
                  <li key={v.url}>
                    <button type="button" className="browser-history-go" {...opening(v.url, onOpen)}>
                      <SiteImage projectId={projectId} icon={v.icon} />
                      <span className="browser-history-title">{title}</span>
                      <span className="browser-history-url">{host + rest}</span>
                    </button>
                    <span className="browser-history-time">{timeInDay(new Date(v.at).toISOString())}</span>
                    <IconButton
                      label={t.remove(title)}
                      title={t.remove(title)}
                      data-remove
                      onClick={() => forget(v.url, at)}
                    >
                      <AinaIcon name="close" width={16} height={16} />
                    </IconButton>
                  </li>
                )
              })}
            </ul>
          </section>
        ))
      )}
      {shown?.next != null ? <Button onClick={() => void more(shown.next as number)}>{t.more}</Button> : null}
      {shown?.items.length && !find.trim() ? (
        <Inline end>
          <Button danger onClick={() => setClearing(true)}>
            {t.clear}
          </Button>
        </Inline>
      ) : null}
      <Confirm
        open={clearing}
        title={t.clearTitle}
        body={t.clearBody}
        confirm={t.clear}
        danger
        onClose={() => setClearing(false)}
        onConfirm={clear}
      />
    </div>
  )
}

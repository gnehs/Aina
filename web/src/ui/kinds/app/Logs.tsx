/** What each run of an app's server did, for those who may develop it (docs/decisions/28). */
import { AinaIcon, Badge, Button, Dialog } from '@aina/ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../../../api/client'
import type { Output } from '../../../api/contract'
import { failureOf } from '../../../api/failure'
import type { NodeId, ProjectId } from '../../../domain'
import { language, monthStyle } from '../../../language'
import { text } from '../../../text'
import { keepOpened } from './logs-kept'

export type LogsProps = { projectId: ProjectId; nodeId: NodeId; open: boolean; onClose: () => void }

type Run = Output<'apps.logs'>['runs'][number]

const t = text.app.logs
const FIRST = 20
const MOST = 100
const POLL_MS = 4000

const moment = new Intl.DateTimeFormat(language, {
  month: monthStyle,
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

type Read = {
  readonly runs: readonly Run[]
  /** What `runs` was asked for, so that nothing is said to be empty before the answer to what is asked now. */
  readonly asked: string
}

/**
 * The runs, read again every few seconds while it is open and the page is in front. One request at a time, and
 * an answer to what is no longer asked is dropped.
 */
function useRuns(
  { projectId, nodeId, open }: LogsProps,
  failedOnly: boolean,
  limit: number,
  opened: ReadonlySet<number>,
  beforeChange: () => void,
) {
  const [read, setRead] = useState<Read | null>(null)
  const [failed, setFailed] = useState(false)
  const asked = `${failedOnly} ${limit}`
  useEffect(() => {
    if (!open) return
    let live = true
    let reading = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      if (reading) return
      clearTimeout(timer)
      if (document.visibilityState === 'visible') {
        reading = true
        try {
          const { runs } = await api.call('apps.logs', { projectId, nodeId, failedOnly, limit })
          if (live) {
            beforeChange()
            setRead((was) => ({ runs: keepOpened(was?.runs ?? [], runs, opened, failedOnly), asked }))
            setFailed(false)
          }
        } catch (error) {
          if (live) {
            setFailed(true)
            // May no longer read them: nothing of them stays.
            if (failureOf(error).code === 'not_found') setRead(null)
          }
        }
        reading = false
      }
      if (live) timer = setTimeout(() => void tick(), POLL_MS)
    }
    const wake = () => void tick()
    document.addEventListener('visibilitychange', wake)
    wake()
    return () => {
      live = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [projectId, nodeId, open, failedOnly, limit, asked, opened, beforeChange])
  return { read, failed, current: read?.asked === asked }
}

/**
 * Holds what the person is reading where it is when rows are put in above it. The browser's own anchoring is
 * turned off for this dialog, as not every browser has it.
 */
function useStay() {
  const list = useRef<HTMLUListElement>(null)
  const held = useRef<{ row: Element; top: number } | null>(null)
  const [hold] = useState(() => () => {
    const box = list.current?.closest('.aina-dialog')
    if (!box || !list.current) return
    // At the top with nothing open, what is new is what there is to see.
    if (!box.scrollTop && !list.current.querySelector('details[open]')) return
    const from = box.getBoundingClientRect().top
    const rows = [...list.current.children]
    const row =
      rows.find((r) => r.querySelector('details[open]') && r.getBoundingClientRect().bottom > from) ??
      rows.find((r) => r.getBoundingClientRect().bottom > from)
    held.current = row ? { row, top: row.getBoundingClientRect().top } : null
  })
  useLayoutEffect(() => {
    const was = held.current
    held.current = null
    const box = was?.row.closest('.aina-dialog')
    if (was && box) box.scrollTop += was.row.getBoundingClientRect().top - was.top
  })
  return { list, hold }
}

const versionOf = (run: Run) =>
  run.version === 'dev' || run.number === null
    ? t.dev
    : run.version === 'preview'
      ? t.preview(run.number)
      : text.app.version(run.number)

/** The console output of one run. What the list left out is read when the row is open. */
function Printed({ run, projectId, nodeId }: { run: Run; projectId: ProjectId; nodeId: NodeId }) {
  const [whole, setWhole] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!run.outputCut) return
    void tries
    let live = true
    setFailed(false)
    api.call('apps.logs', { projectId, nodeId, runId: run.runId, limit: 1 }).then(
      ({ runs }) => live && setWhole(runs[0]?.output ?? ''),
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [run.runId, run.outputCut, projectId, nodeId, tries])
  const output = whole ?? run.output ?? ''
  return (
    <>
      <p className="aina-label">{t.output}</p>
      {/* What the program printed is anyone's words: it is only ever text. */}
      {output ? (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls is reached with the keyboard
        <pre tabIndex={0}>{output}</pre>
      ) : run.outputCut && !failed ? (
        <p className="muted">{text.app.loading}</p>
      ) : failed ? null : (
        <p className="muted">{t.noOutput}</p>
      )}
      {failed ? (
        <p role="alert">
          {text.app.loadFailed}{' '}
          <Button small onClick={() => setTries((n) => n + 1)}>
            {text.app.retry}
          </Button>
        </p>
      ) : null}
    </>
  )
}

function Row({
  run,
  projectId,
  nodeId,
  onToggle,
}: {
  run: Run
  projectId: ProjectId
  nodeId: NodeId
  onToggle: (open: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  /** What was measured of it, which may be neither. */
  const used = [
    ...(run.cpuMs === null ? [] : [t.cpu(t.took(run.cpuMs))]),
    ...(run.memoryMb === null ? [] : [t.memory(`${run.memoryMb} MB`)]),
  ]
  const when = <time dateTime={run.at}>{moment.format(new Date(run.at))}</time>
  // Of the runs while a person had the tab, only that there were some is kept.
  if (run.note)
    return (
      <li className="app-run app-run-note">
        {when}
        <span>{run.note}</span>
      </li>
    )
  return (
    <li className="app-run" data-failed={run.error ? '' : undefined}>
      <details
        onToggle={(e) => {
          setOpen(e.currentTarget.open)
          onToggle(e.currentTarget.open)
        }}
      >
        <summary>
          <AinaIcon name="alt-arrow-right" />
          {when}
          <span className="app-run-status">
            {run.error ? (
              <>
                <AinaIcon name="danger-circle" width={14} height={14} />
                {t.errors[run.error] ?? run.error}
                {run.status === null ? null : ` ${run.status}`}
              </>
            ) : (
              (run.status ?? t.done)
            )}
          </span>
          <span className="app-run-request">{run.request === 'scheduled' ? t.scheduled : run.request}</span>
          <span className="app-run-meta">
            <span>{t.took(run.ms)}</span>
            <span>{run.who}</span>
            <Badge tone={run.version === 'live' ? 'neutral' : 'accent'}>{versionOf(run)}</Badge>
          </span>
        </summary>
        {open ? (
          <div className="app-run-more">
            {run.detail ? (
              <>
                <p className="aina-label">{t.detail}</p>
                {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls is reached with the keyboard */}
                <pre tabIndex={0}>{run.detail}</pre>
              </>
            ) : null}
            <Printed run={run} projectId={projectId} nodeId={nodeId} />
            {run.unfinished ? <p>{t.unfinished}</p> : null}
            {used.length ? <p className="muted">{text.joins.details(used)}</p> : null}
          </div>
        ) : null}
      </details>
    </li>
  )
}

export default function Logs(props: LogsProps) {
  const { projectId, nodeId, open, onClose } = props
  const [failedOnly, setFailedOnly] = useState(false)
  const [limit, setLimit] = useState(FIRST)
  const [opened] = useState(() => new Set<number>())
  const { list, hold } = useStay()
  const { read, failed, current } = useRuns(props, failedOnly, limit, opened, hold)
  // Until the answer to the box just ticked is here, what did not fail is left out of what is already there.
  const runs = (read?.runs ?? []).filter((r) => !failedOnly || r.error)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={t.title} wide>
      <div className="app-logs">
        <label className="app-logs-failed">
          <input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.currentTarget.checked)} />
          {t.failedOnly}
        </label>
        {failed ? <p role="alert">{text.app.loadFailed}</p> : null}
        <ul ref={list}>
          {runs.map((run) => (
            <Row
              key={run.runId}
              run={run}
              projectId={projectId}
              nodeId={nodeId}
              onToggle={(o) => (o ? opened.add(run.runId) : opened.delete(run.runId))}
            />
          ))}
        </ul>
        {!current && !runs.length && !failed ? <p className="muted">{text.app.loading}</p> : null}
        {current && !runs.length ? <p className="muted">{failedOnly ? t.noneFailed : t.none}</p> : null}
        {limit < MOST && (read?.runs.length ?? 0) >= limit ? (
          <Button small onClick={() => setLimit(MOST)}>
            {t.more}
          </Button>
        ) : null}
        <p className="muted app-logs-kept">{t.kept}</p>
      </div>
    </Dialog>
  )
}

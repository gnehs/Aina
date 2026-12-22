/**
 * The developer tools under the page: its console and its requests. Everything in here was written by the
 * website, so all of it is shown as plain text: never as HTML, and never as a link to press.
 */
import './devtools.css'
import { isComposing } from '@ui-sdk/core'
import { ArrowLeft, Ban, ChevronRight, CircleX, TriangleAlert, X } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type {
  ConsoleEntry,
  Content,
  DevtoolsAnswer,
  DevtoolsWant,
  From,
  Header,
  Level,
  Piece,
  RequestEntry,
} from '../../../../../server/src/browser/devtools-types'
import { text } from '../../../text'
import { fileSize } from '../../format'
import { type DevtoolsLog, type Filter, isBad, shownMessages, shownRequests } from './devtools-log'

const t = text.browser.devtools

export type Ask = (want: DevtoolsWant) => Promise<DevtoolsAnswer | null>
type View = 'console' | 'network'

const HEIGHT_KEY = 'aina-devtools-height'
const [lowest, usual, step] = [140, 280, 24]
const heightKept = () => {
  try {
    return Number(localStorage.getItem(HEIGHT_KEY)) || usual
  } catch {
    return usual
  }
}

export function DevTools({
  log,
  ask,
  control,
  full,
  visible,
  onReload,
  onClose,
}: {
  log: DevtoolsLog
  ask: Ask
  /** The person works the page, and may run code in it. */
  control: boolean
  /** No room beside the page: over it instead. */
  full: boolean
  /** The person can see this right now, and the browser can be asked. */
  visible: boolean
  onReload: () => void
  onClose: () => void
}) {
  const all = useSyncExternalStore(log.subscribe, log.get)
  const [view, setView] = useState<View>('console')
  const [level, setLevel] = useState<Level>('info')
  const [keep, setKeep] = useState(false)
  const [words, setWords] = useState('')
  const [after, setAfter] = useState({ console: 0, network: 0 })
  const [height, setHeight] = useState(heightKept)

  useEffect(() => {
    if (visible) void log.refresh()
  }, [visible, log])

  const messages = useMemo(
    () => shownMessages(all, { keep, after: after.console, text: words }, level),
    [all, keep, after.console, words, level],
  )
  const requests = useMemo(
    () => shownRequests(all, { keep, after: after.network, text: words }),
    [all, keep, after.network, words],
  )
  const errors = useMemo(() => {
    const unfiltered: Filter = { keep, after: after.console, text: '' }
    return shownMessages(all, unfiltered, 'error').reduce((n, e) => n + (e.level === 'error' ? e.times : 0), 0)
  }, [all, keep, after.console])
  const clear = () => {
    const newest = [...all.console, ...all.requests].reduce((n, e) => Math.max(n, e.n), 0)
    setAfter({ ...after, [view]: newest })
  }

  const tab = (id: View, label: string, badge = 0) => (
    <button
      type="button"
      role="tab"
      id={`devtools-${id}`}
      aria-selected={view === id}
      tabIndex={view === id ? 0 : -1}
      onClick={() => setView(id)}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const to: View = e.key === 'Home' || (e.key !== 'End' && id === 'network') ? 'console' : 'network'
        setView(to)
        document.getElementById(`devtools-${to}`)?.focus()
      }}
    >
      {label}
      {badge ? (
        <span className="devtools-badge" role="img" aria-label={t.errors(badge)}>
          {badge > 999 ? '999+' : badge}
        </span>
      ) : null}
    </button>
  )

  return (
    <section
      className="devtools"
      data-full={full || undefined}
      aria-label={t.label}
      style={full ? undefined : { flexBasis: `${height}px` }}
    >
      {full ? null : <Grip height={height} onHeight={setHeight} />}
      <header className="devtools-head">
        <div role="tablist" aria-label={t.label} className="devtools-tabs">
          {tab('console', t.console, errors)}
          {tab('network', t.network)}
        </div>
        <div className="devtools-tools">
          <input
            className="input"
            type="search"
            aria-label={t.filter}
            placeholder={t.filter}
            value={words}
            onChange={(e) => setWords(e.currentTarget.value)}
          />
          {view === 'console' ? (
            <select
              className="input"
              aria-label={t.level}
              value={level}
              onChange={(e) => setLevel(e.currentTarget.value as Level)}
            >
              {Object.entries(t.levels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          ) : null}
          <label className="devtools-keep">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.currentTarget.checked)} />
            {t.keep}
          </label>
          <button type="button" className="icon-button" aria-label={t.clear} title={t.clear} onClick={clear}>
            <Ban size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        <button type="button" className="icon-button" aria-label={t.close} title={t.close} onClick={onClose}>
          <X size={17} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </header>
      <div role="tabpanel" aria-labelledby={`devtools-${view}`} className="devtools-body">
        {view === 'console' ? (
          <Console
            entries={messages}
            empty={!all.console.length}
            flooded={all.flooded}
            ask={ask}
            control={control}
            onRan={() => void log.refresh()}
          />
        ) : (
          <Network entries={requests} filtered={words !== ''} ask={ask} onReload={control ? onReload : null} />
        )}
      </div>
    </section>
  )
}

/** The edge above: dragged, or moved with the arrow keys. The height is remembered in this browser. */
function Grip({ height, onHeight }: { height: number; onHeight: (h: number) => void }) {
  const drag = useRef<{ y: number; from: number } | null>(null)
  const move = (el: HTMLElement, h: number) => {
    const room = el.closest('.browser-main')?.clientHeight ?? 900
    const next = Math.round(Math.max(lowest, Math.min(h, room * 0.7)))
    onHeight(next)
    return next
  }
  const keep = (h: number) => {
    try {
      localStorage.setItem(HEIGHT_KEY, String(h))
    } catch {
      // Storage can be blocked; the height still holds for this visit.
    }
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a line between two parts that can be moved is no <hr>
    <div
      className="devtools-grip"
      role="separator"
      aria-orientation="horizontal"
      aria-label={t.resize}
      aria-valuemin={lowest}
      aria-valuemax={1000}
      aria-valuenow={height}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { y: e.clientY, from: e.currentTarget.parentElement?.offsetHeight ?? height }
      }}
      onPointerMove={(e) => {
        const { current: d } = drag
        if (d) move(e.currentTarget, d.from + d.y - e.clientY)
      }}
      onLostPointerCapture={() => {
        drag.current = null
        keep(height)
      }}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0
        if (!by) return
        e.preventDefault()
        keep(move(e.currentTarget, height + by))
      }}
    />
  )
}

const fromText = (from: From | null) => (from ? t.from[from.kind](from.name) : null)
/** `https://a.example/assets/app.js?v=3:12:3` → `app.js:12` */
function shortSource(source: string): string {
  const [, url = source, line = ''] = source.match(/^(.*?)(:\d+)(?::\d+)$/s) ?? []
  const path = url.replace(/[?#].*$/s, '')
  return (path.split('/').pop() || path) + line
}

/** More than this at once is slower to draw than a person reads. */
const drawn = 200

function Console({
  entries,
  empty,
  flooded,
  ask,
  control,
  onRan,
}: {
  entries: readonly ConsoleEntry[]
  empty: boolean
  flooded: boolean
  ask: Ask
  control: boolean
  onRan: () => void
}) {
  const [most, setMost] = useState(drawn)
  const list = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  // Follows what is new until the person scrolls away from it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls again when the entries change
  useLayoutEffect(() => {
    if (atEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [entries])
  const earlier = entries.length - most
  return (
    <>
      <div
        ref={list}
        className="devtools-console"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it
        tabIndex={0}
        onScroll={(e) => {
          const { scrollTop, scrollHeight, clientHeight } = e.currentTarget
          atEnd.current = scrollHeight - scrollTop - clientHeight < 24
        }}
      >
        {flooded ? <p className="devtools-note">{t.flooded}</p> : null}
        {earlier > 0 ? (
          <button type="button" className="button small ghost" onClick={() => setMost(most + drawn * 2)}>
            {t.earlier(earlier)}
          </button>
        ) : null}
        {entries.length ? (
          <ul>
            {entries.slice(-most).map((e) => (
              <Message key={e.n} entry={e} ask={ask} />
            ))}
          </ul>
        ) : (
          <p className="devtools-note">{empty ? t.emptyConsole : t.noMatch}</p>
        )}
      </div>
      {control ? <Prompt ask={ask} onRan={onRan} /> : <p className="devtools-prompt muted">{t.runNotYours}</p>}
    </>
  )
}

const Message = memo(function Message({ entry: e, ask }: { entry: ConsoleEntry; ask: Ask }) {
  const from = fromText(e.from)
  return (
    <li
      className="devtools-message"
      data-level={e.level}
      data-type={e.type}
      style={e.depth ? { paddingInlineStart: `${e.depth * 14 + 10}px` } : undefined}
    >
      <span className="devtools-mark">
        {e.level === 'error' ? (
          <CircleX size={14} strokeWidth={2} role="img" aria-label={t.levelOf.error} />
        ) : e.level === 'warning' ? (
          <TriangleAlert size={14} strokeWidth={2} role="img" aria-label={t.levelOf.warning} />
        ) : null}
      </span>
      <div className="devtools-words">
        {e.times > 1 ? (
          <span className="devtools-times" title={t.times(e.times)}>
            {e.times}
          </span>
        ) : null}
        {e.type === 'cleared' ? <em>{t.cleared}</em> : null}
        {e.type === 'result' && !e.pieces.length ? <em>{t.noResult}</em> : null}
        {e.pieces.map((p, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one message never change places
          <PieceView key={i} piece={p} ask={ask} />
        ))}
        {e.stack.length ? (
          <details className="devtools-stack">
            <summary>{t.stack}</summary>
            {e.stack.join('\n')}
          </details>
        ) : null}
      </div>
      {e.source || from ? (
        <span className="devtools-source" title={e.source ?? undefined}>
          {[from, e.source && shortSource(e.source)].filter(Boolean).join(' · ')}
        </span>
      ) : null}
    </li>
  )
})

function PieceView({ piece, ask }: { piece: Piece; ask: Ask }) {
  const { ref } = piece
  if (ref === null) return <span data-kind={piece.kind}>{piece.text}</span>
  return <ObjectView text={piece.text} kind={piece.kind} object={ref} ask={ask} />
}

type Inside = Extract<DevtoolsAnswer, { kind: 'properties' }> | 'gone'
function ObjectView({ text: said, kind, object, ask }: { text: string; kind: string; object: number; ask: Ask }) {
  const [open, setOpen] = useState(false)
  const [inside, setInside] = useState<Inside | null>(null)
  const toggle = async () => {
    setOpen(!open)
    if (open || inside) return
    const answer = await ask({ kind: 'expand', ref: object })
    setInside(answer?.kind === 'properties' ? answer : 'gone')
  }
  return (
    <span className="devtools-object">
      <button type="button" aria-expanded={open} data-kind={kind} onClick={() => void toggle()}>
        <ChevronRight size={12} strokeWidth={2.25} aria-hidden="true" />
        {said}
      </button>
      {open && inside === 'gone' ? <span className="devtools-note">{t.gone}</span> : null}
      {open && inside && inside !== 'gone' ? (
        <ul>
          {inside.properties.map((p, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: asked once, never reordered; names can repeat
            <li key={i} data-inner={p.inner || undefined}>
              <span className="devtools-name">{p.name}</span>: <PieceView piece={p.value} ask={ask} />
            </li>
          ))}
          {inside.properties.length ? null : <li className="muted">{t.noProperties}</li>}
          {inside.more ? <li className="muted">{t.moreProperties(inside.more)}</li> : null}
        </ul>
      ) : null}
    </span>
  )
}

/** Commands run before, for the arrow keys. Only for this visit: they may hold anything. */
const before: string[] = []

function Prompt({ ask, onRan }: { ask: Ask; onRan: () => void }) {
  const [code, setCode] = useState('')
  const at = useRef(before.length)
  const recall = (i: number) => {
    at.current = Math.min(before.length, Math.max(0, i))
    setCode(before[at.current] ?? '')
  }
  const run = () => {
    if (!code.trim()) return
    if (before.at(-1) !== code) before.push(code)
    at.current = before.length
    setCode('')
    void ask({ kind: 'run', code }).then(onRan)
  }
  return (
    <div className="devtools-prompt">
      <ChevronRight size={14} strokeWidth={2.25} aria-hidden="true" />
      <textarea
        aria-label={t.run}
        placeholder={t.runHint}
        value={code}
        rows={1}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        maxLength={100_000}
        onChange={(e) => setCode(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (isComposing(e)) return
          const several = code.includes('\n')
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            run()
          } else if (!several && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault()
            recall(at.current + (e.key === 'ArrowUp' ? -1 : 1))
          }
        }}
      />
    </div>
  )
}

/** The last part of an address, with its parameters, as every browser lists them. */
function nameOf(url: string): string {
  if (!URL.canParse(url)) return url
  const { protocol, host, pathname, search } = new URL(url)
  if (!/^(https?|wss?):$/.test(protocol)) return url.slice(0, 100)
  return (pathname.split('/').findLast(Boolean) ?? host) + search
}
const statusOf = (r: RequestEntry) => (r.state === 'failed' ? t.failed : (r.status ?? t.pending))
const sizeOf = (r: RequestEntry) => (r.cached ? t.cached : r.size === null ? '' : fileSize(r.size))

function Network({
  entries,
  filtered,
  ask,
  onReload,
}: {
  entries: readonly RequestEntry[]
  filtered: boolean
  ask: Ask
  onReload: (() => void) | null
}) {
  const [picked, setPicked] = useState<number | null>(null)
  const [most, setMost] = useState(drawn)
  const shown = entries.find((e) => e.n === picked)
  const earlier = entries.length - most
  if (!entries.length) {
    return (
      <div className="devtools-note">
        <p>{filtered ? t.noMatch : t.emptyNetwork}</p>
        {onReload && !filtered ? (
          <button type="button" className="button small" onClick={onReload}>
            {text.browser.reload}
          </button>
        ) : null}
      </div>
    )
  }
  return (
    <div className="devtools-network" data-detail={shown ? '' : undefined}>
      <div className="devtools-requests">
        {earlier > 0 ? (
          <button type="button" className="button small ghost" onClick={() => setMost(most + drawn * 2)}>
            {t.earlier(earlier)}
          </button>
        ) : null}
        <table>
          <thead>
            <tr>
              <th scope="col">{t.columns.name}</th>
              <th scope="col">{t.columns.status}</th>
              <th scope="col">{t.columns.type}</th>
              <th scope="col">{t.columns.size}</th>
              <th scope="col">{t.columns.time}</th>
            </tr>
          </thead>
          <tbody>
            {entries.slice(-most).map((r) => (
              <Row key={r.n} request={r} shown={r.n === picked} onPick={setPicked} />
            ))}
          </tbody>
        </table>
      </div>
      {shown ? <Detail key={shown.n} request={shown} ask={ask} onClose={() => setPicked(null)} /> : null}
    </div>
  )
}

const Row = memo(function Row({
  request: r,
  shown,
  onPick,
}: {
  request: RequestEntry
  shown: boolean
  onPick: (n: number) => void
}) {
  return (
    <tr data-bad={isBad(r) || undefined} data-shown={shown || undefined}>
      <th scope="row">
        <button type="button" aria-pressed={shown} title={r.url} onClick={() => onPick(r.n)}>
          {r.method === 'GET' ? '' : `${r.method} `}
          {nameOf(r.url)}
        </button>
      </th>
      <td title={r.failure ?? undefined}>{statusOf(r)}</td>
      <td>{r.type}</td>
      <td>{sizeOf(r)}</td>
      <td>{r.ms === null ? '' : t.ms(r.ms)}</td>
    </tr>
  )
})

type Told = Extract<DevtoolsAnswer, { kind: 'detail' }>
type Contents = Extract<DevtoolsAnswer, { kind: 'content' }>

const clock = new Intl.DateTimeFormat('zh-TW', { timeStyle: 'medium', hour12: false })

function Detail({ request: r, ask, onClose }: { request: RequestEntry; ask: Ask; onClose: () => void }) {
  const [told, setTold] = useState<Told | null>(null)
  const [contents, setContents] = useState<Contents | null>(null)
  const [asking, setAsking] = useState(false)
  // Headers come in steps, and each step changes the entry.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again when the entry changes
  useEffect(() => {
    let current = true
    void ask({ kind: 'detail', n: r.n }).then((a) => {
      if (current && a?.kind === 'detail') setTold(a)
    })
    return () => {
      current = false
    }
  }, [ask, r.n, r.seq])
  const read = async () => {
    setAsking(true)
    const a = await ask({ kind: 'content', n: r.n })
    setContents(a?.kind === 'content' ? a : { kind: 'content', request: null, response: null })
    setAsking(false)
  }
  const { facts } = t
  const rows: [string, string | null][] = [
    [facts.url, r.url],
    [facts.method, r.method],
    [facts.status, [statusOf(r), told?.statusText, r.failure].filter(Boolean).join(' ')],
    [facts.type, [r.type, r.mime].filter(Boolean).join('，')],
    [facts.from, fromText(r.from)],
    [facts.started, clock.format(r.at)],
    [facts.wait, told?.waitMs == null ? null : t.ms(told.waitMs)],
    [facts.total, r.ms === null ? null : t.ms(r.ms)],
  ]
  return (
    <div className="devtools-detail">
      <header>
        <button type="button" className="icon-button" aria-label={t.back} title={t.back} onClick={onClose}>
          <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <strong>{nameOf(r.url)}</strong>
      </header>
      <h3>{t.general}</h3>
      <dl>
        {rows.map(([name, value]) =>
          value ? (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      <h3>{t.content}</h3>
      {contents ? (
        <>
          {contents.request ? <ContentView title={t.requestContent} content={contents.request} mime="" /> : null}
          <ContentView title={t.responseContent} content={contents.response} mime={r.mime} />
        </>
      ) : (
        <button type="button" className="button small" disabled={asking || r.state === 'pending'} onClick={read}>
          {t.showContent}
        </button>
      )}
      <Headers title={t.responseHeaders} headers={told?.responseHeaders} />
      <Headers title={t.requestHeaders} headers={told?.requestHeaders} />
    </div>
  )
}

function Headers({ title, headers }: { title: string; headers: readonly Header[] | undefined }) {
  return (
    <>
      <h3>{title}</h3>
      {headers?.length ? (
        <dl>
          {headers.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : headers ? (
        <p className="muted">{t.noHeaders}</p>
      ) : null}
    </>
  )
}

function readable(body: string, mime: string): string {
  if (!/json/i.test(mime) || body.length > 200_000) return body
  try {
    return JSON.stringify(JSON.parse(body), null, 2)
  } catch {
    return body
  }
}
function ContentView({ title, content, mime }: { title: string; content: Content; mime: string }) {
  return (
    <>
      <h4>{title}</h4>
      {!content ? (
        <p className="muted">{t.noContent}</p>
      ) : 'binary' in content ? (
        <p className="muted">{t.binary(fileSize(content.binary))}</p>
      ) : (
        <>
          <pre>{readable(content.text, mime)}</pre>
          {content.cut ? <p className="muted">{t.cut}</p> : null}
        </>
      )}
    </>
  )
}

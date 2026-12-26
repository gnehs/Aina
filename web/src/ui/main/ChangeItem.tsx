/** A change as a person reads it: in the history of a project, and in the changes of all of them. */
import { AinaIcon } from '@aina/ui'
import { type ReactNode, useState } from 'react'
import { shownAgent } from '../../../../server/src/core/actor'
import type { Change } from '../../domain'
import '../../styles/history.css'
import { hrefOf, navigate } from '../../state/router'
import { nodeById, useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, timeInDay } from '../format'
import { ProjectIcon } from '../icons'
import { setPanel } from '../overlays'
import { ActorAvatar } from '../parts'
import { atMark } from '../slot'
import { changesIn, type Entry, plainBlock } from './changes'
import { describe, describeEntry, isDocChange, nodeOf, type Reading, wordsOf } from './describeChange'

type RowChange = Change['rows'][number]

/** How many blocks or cells of a change are spelled out before one asks for the rest. */
const FIRST = 3

/** The first few of a change's parts, and the others once asked for. */
function Parts<T>({
  of,
  total = of.length,
  more,
  keyOf,
  children,
}: {
  of: readonly T[]
  /** With those the server did not send. */
  total?: number
  more: (n: number) => string
  keyOf: (part: T) => string
  children: (part: T) => ReactNode
}) {
  const [all, setAll] = useState(false)
  if (!of.length) return null
  const shown = all ? of : of.slice(0, FIRST)
  const left = total - shown.length
  return (
    <>
      <ul className="change-blocks">
        {shown.map((part) => (
          <li key={keyOf(part)} className="change-block">
            {children(part)}
          </li>
        ))}
      </ul>
      {left <= 0 ? null : shown.length < of.length ? (
        <button type="button" className="change-more" onClick={() => setAll(true)}>
          {more(left)}
        </button>
      ) : (
        <span className="change-more">{more(left)}</span>
      )}
    </>
  )
}

/** A block drawn as it stands in the document: a box before a task, a dot before an item. */
function Block({ row }: { row: RowChange['after'] }) {
  const block = plainBlock(row)
  const words = wordsOf(row)
  return (
    <span className="change-words" data-mark={block?.mark ?? undefined}>
      {words || <span className="muted">{text.history.blockEmpty}</span>}
    </span>
  )
}

function Was({
  as: As = 'span',
  label,
  children,
}: {
  as?: 'ins' | 'del' | 'span'
  label: string
  children: ReactNode
}) {
  return (
    <As className="change-was">
      <span className="change-block-label">{label}</span>
      {children}
    </As>
  )
}

function DocRows({ change }: { change: Change }) {
  const t = text.history
  const rows = change.rows.filter((r) => r.table === '_aina_doc_blocks' && r.before?.md !== r.after?.md)
  const same = (r: RowChange) => JSON.stringify(plainBlock(r.before)) === JSON.stringify(plainBlock(r.after))
  return (
    <Parts of={rows} more={t.moreBlocks} keyOf={(r) => JSON.stringify(r.key)}>
      {(r) =>
        !r.before ? (
          <Was as="ins" label={t.blockAdded}>
            <Block row={r.after} />
          </Was>
        ) : !r.after ? (
          <Was as="del" label={t.blockRemoved}>
            <Block row={r.before} />
          </Was>
        ) : same(r) ? (
          <Was label={t.blockStyled}>
            <Block row={r.after} />
          </Was>
        ) : (
          <>
            <Was as="del" label={t.blockBefore}>
              <Block row={r.before} />
            </Was>
            <Was as="ins" label={t.blockAfter}>
              <Block row={r.after} />
            </Was>
          </>
        )
      }
    </Parts>
  )
}

/** A project's icon before and after it was changed. */
function ProjectIcons({ detail }: { detail: Change['detail'] }) {
  const t = text.history
  if (detail?.change !== 'icon') return null
  const drawn = (icon: string | null) => (
    <span role="img" aria-label={icon ?? t.defaultIcon} title={icon ?? t.defaultIcon}>
      <ProjectIcon project={{ icon }} />
    </span>
  )
  return (
    <span className="change-blocks">
      <Was as="del" label={t.blockBefore}>
        {drawn(detail.from)}
      </Was>
      <Was as="ins" label={t.blockAfter}>
        {drawn(detail.to)}
      </Was>
    </span>
  )
}

/** A database change's cells, each with its value before and after. */
function DatabaseCells({ detail }: { detail: Change['detail'] }) {
  const t = text.history
  const table =
    detail?.change === 'database'
      ? detail
      : detail?.change === 'database_tables' && detail.tableCount === 1 && !detail.structure.length
        ? detail.tables[0]
        : undefined
  if (!table || table.structure.length) return null
  return (
    <Parts of={table.cells} total={table.cellCount} more={t.moreCells} keyOf={(c) => `${c.row}:${c.column}`}>
      {(c) => (
        <>
          <span className="change-cell">{t.cellIn(c.row, c.column)}</span>
          <Was as="del" label={t.blockBefore}>
            {c.before || t.cellEmpty}
          </Was>
          <Was as="ins" label={t.blockAfter}>
            {c.after || t.cellEmpty}
          </Was>
        </>
      )}
    </Parts>
  )
}

/** The page a change was made on, when it was not made in Aina itself. */
const appOf = ({ via }: Change): string | null =>
  via.kind === 'app' ? text.reason.viaApp(nodeById(via.appId)?.title ?? null) : null

/** Who did it, and for an agent whose it is. */
function useWho() {
  const me = useWorkspace((s) => s.me?.id)
  return ({ actor }: Change): string => {
    if (actor.kind === 'human') return actor.name
    if (actor.kind === 'automation') return text.actor.automation(actor.source)
    const { userId, name } = actor.onBehalfOf
    const agent = shownAgent(actor)
    return text.history.agentOf(text.agents.label(agent.name, agent.system), userId === me ? null : name)
  }
}

/**
 * Why, when its author said. An agent's reason is its own claim (spec §8.3), so it stands as what it said, with
 * the model it says it is.
 */
function Reason({ change }: { change: Change }) {
  const { reason, reasonIsClaim, model } = change
  if (!reason) return null
  return (
    <span className="change-reason">
      {reasonIsClaim ? text.reason.claim(reason) : text.reason.human(reason)}
      {model ? <span className="muted"> {text.reason.model(model)}</span> : null}
    </span>
  )
}

/** The line, with the page it names as the way there. */
function Line({ entry, reading }: { entry: Entry; reading: Reading }) {
  const node = entry.kind === 'one' ? nodeOf(entry.change) : undefined
  const mark = node && node.id !== reading.page ? node.title : undefined
  const [before, title, after] = atMark(describeEntry(entry, { ...reading, mark }))
  if (!node || title === null) return before
  const route = { name: 'node', projectId: node.projectId, nodeId: node.id } as const
  return (
    <>
      {before}
      <a
        href={hrefOf(route)}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return
          e.preventDefault()
          setPanel('history', false)
          navigate(route)
        }}
      >
        {title}
      </a>
      {after}
    </>
  )
}

/** One line of the history, with who and when, and what changed spelled out. */
export function ChangeItem({
  entry: e,
  reading,
  project,
  undo,
  below,
  end,
}: {
  entry: Entry
  reading: Reading
  /** Its project, where the list is of several. */
  project?: string
  /** To take back one step of a group. */
  undo?: (c: Change) => ReactNode
  /** Under the details. */
  below?: ReactNode
  /** At the end of the row. */
  end?: ReactNode
}) {
  const who = useWho()
  const [c] = changesIn(e)
  if (!c) return null
  return (
    <li className="change">
      <ActorAvatar actor={c.actor} />
      <div className="change-text">
        <p className="change-title">
          <Line entry={e} reading={reading} />
        </p>
        <p className="change-meta">
          {project ? `${project} · ` : null}
          {[who(c), appOf(c)].filter(Boolean).join(' ')} ·{' '}
          <time dateTime={c.at} title={absoluteTime(c.at)}>
            {timeInDay(c.at)}
          </time>
        </p>
        {e.kind === 'one' ? (
          <>
            <Reason change={c} />
            {isDocChange(c) && c.detail?.change !== 'imported' ? <DocRows change={c} /> : null}
            <DatabaseCells detail={c.detail} />
            <ProjectIcons detail={c.detail} />
          </>
        ) : (
          <details className="change-steps">
            <summary>
              <AinaIcon name="alt-arrow-right" />
              {e.kind === 'uploads' ? text.history.uploads : text.history.steps(e.changes.length)}
            </summary>
            <ul>
              {e.changes.map((x) => (
                <li key={x.id}>
                  <span>{describe(x, reading)}</span>
                  {undo?.(x)}
                </li>
              ))}
            </ul>
          </details>
        )}
        {below}
      </div>
      {end}
    </li>
  )
}

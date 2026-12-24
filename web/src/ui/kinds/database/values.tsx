import { AinaIcon } from '@aina/ui'
import { isComposing } from '@ui-sdk/core'
import { createContext, type KeyboardEvent, type ReactNode, useContext } from 'react'
import type { CellValue, Column, ColumnType, Option, SummaryKind } from '../../../../../server/src/kinds/database/model'
import type { ProjectId } from '../../../domain'
import { language, monthStyle } from '../../../language'
import { text } from '../../../text'
import { FileChips, RowChips } from './linked'

const t = text.database

const typeIcons: { readonly [T in ColumnType]: ReactNode } = {
  text: <AinaIcon name="text-field" />,
  number: <AinaIcon name="hashtag" />,
  date: <AinaIcon name="calendar" />,
  bool: <AinaIcon name="check-square" />,
  select: <AinaIcon name="round-alt-arrow-down" />,
  multi: <AinaIcon name="list-check" />,
  url: <AinaIcon name="link" />,
  file: <AinaIcon name="paperclip" />,
  relation: <AinaIcon name="branching-paths-down" />,
}

export const TypeIcon = ({ type }: { type: ColumnType }) => <span className="db-type-icon">{typeIcons[type]}</span>

/** Enter that picks a character in an input method must not submit the form around the field. */
export const keepComposing = (e: KeyboardEvent) => {
  if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
}

const numberFormat = new Intl.NumberFormat(language, { maximumFractionDigits: 12 })
export const showNumber = (n: number) => numberFormat.format(n)

const weekday = new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' })
const wholeDay = new Intl.DateTimeFormat(language, {
  year: 'numeric',
  month: monthStyle,
  day: 'numeric',
  weekday: 'short',
  timeZone: 'UTC',
})
/** `2026/4/1 週三 09:30`, `Wed, Apr 1, 2026 09:30`. The stored date is read as it is written; the viewer's time zone plays no part. */
export function showDate(value: string): string {
  const [day = '', time] = value.split('T')
  const [y, m, d] = day.split('-').map(Number)
  const at = new Date(`${day}T00:00:00Z`)
  // Chinese has no space before the weekday in Intl, or puts it in brackets.
  const said = language.startsWith('zh') ? `${y}/${m}/${d} ${weekday.format(at)}` : wholeDay.format(at)
  return time ? `${said} ${time}` : said
}

export const showUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')

export function showSummary(kind: SummaryKind, value: number | null): string {
  if (value === null) return t.summary.none
  return showNumber(kind === 'avg' ? Number(value.toFixed(2)) : value)
}

export function Chip({ option }: { option: Option }) {
  return (
    <span className="db-chip" data-color={option.color}>
      {option.name}
    </span>
  )
}

/** The project whose files the cells show. */
export const InProject = createContext<ProjectId | null>(null)

function FilesHere({ value, column }: { value: CellValue | undefined; column: Column }) {
  const projectId = useContext(InProject)
  return projectId ? <FileChips projectId={projectId} value={value} column={column} /> : null
}

const optionOf = (column: Column, id: string) => column.options.find((o) => o.id === id)

/** A cell as it reads when nobody is editing it. */
export function CellContent({ value, column }: { value: CellValue | undefined; column: Column }) {
  switch (column.type) {
    case 'bool':
      return (
        <>
          <span className="db-check" data-on={value === true ? '' : undefined} aria-hidden="true">
            {value === true ? (
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                <path d="M3 8.5 6.5 12 13 4.5" />
              </svg>
            ) : null}
          </span>
          <span className="visually-hidden">{value === true ? t.checked : t.unchecked}</span>
        </>
      )
    case 'select': {
      const option = typeof value === 'string' ? optionOf(column, value) : undefined
      return option ? <Chip option={option} /> : null
    }
    case 'multi':
      return typeof value === 'object' ? (
        <span className="db-chips">
          {value.flatMap((id) => {
            const option = optionOf(column, id)
            return option ? [<Chip key={id} option={option} />] : []
          })}
        </span>
      ) : null
    case 'number':
      return typeof value === 'number' ? <span className="db-number">{showNumber(value)}</span> : null
    case 'date':
      return typeof value === 'string' ? <span className="db-text">{showDate(value)}</span> : null
    case 'url':
      return typeof value === 'string' ? <span className="db-text db-link-text">{showUrl(value)}</span> : null
    case 'relation':
      return <RowChips value={value} column={column} />
    case 'file':
      return <FilesHere value={value} column={column} />
    case 'text':
      return typeof value === 'string' ? <span className="db-text">{value}</span> : null
  }
}

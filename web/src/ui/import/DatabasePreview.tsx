import { noAutofill } from '@aina/ui/no-autofill'
import { isComposing } from '@ui-sdk/core'
import { useState } from 'react'
import { type PlainType, plainTypes } from '../../../../server/src/kinds/database/model'
import { text } from '../../text'
import { TypeIcon } from '../kinds/database/values'
import '../kinds/database/database.css'

const t = text.imports

/** A column of the file as the person wants it. */
export type ColumnDraft = {
  readonly source: number
  readonly name: string
  readonly type: PlainType
  readonly include: boolean
}

/** Why these columns cannot be imported, or null. The server has the last word on names. */
export function nameProblemOf(columns: readonly ColumnDraft[]): string | null {
  const taken = new Set<string>()
  for (const { name, include } of columns) {
    if (!include) continue
    const key = name.normalize('NFKC').trim().toLowerCase()
    if (!key) return t.nameNeeded
    if (taken.has(key)) return t.nameTwice(name.trim())
    taken.add(key)
  }
  return taken.size ? null : t.noColumns
}

/** A name is taken when the person leaves the box or presses Enter, not at every letter. */
function NameInput({
  value,
  label,
  disabled,
  onCommit,
}: {
  value: string
  label: string
  disabled: boolean
  onCommit: (name: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft)
    setDraft(null)
  }
  return (
    <input
      className="aina-input"
      {...noAutofill}
      aria-label={label}
      value={draft ?? value}
      maxLength={100}
      disabled={disabled}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return
        e.preventDefault()
        if (!isComposing(e)) commit()
      }}
    />
  )
}

export function DatabasePreview({
  columns,
  values,
  total,
  rows,
  disabled,
  onChange,
}: {
  columns: readonly ColumnDraft[]
  values: ReadonlyMap<number, readonly string[]>
  total: number
  rows: number
  disabled: boolean
  onChange: (columns: readonly ColumnDraft[]) => void
}) {
  const patch = (source: number, change: Partial<ColumnDraft>) =>
    onChange(columns.map((c) => (c.source === source ? { ...c, ...change } : c)))
  return (
    <section className="import-section">
      <h3>{t.tablePreview}</h3>
      <p className="import-muted">{t.rowCount(total, rows)}</p>
      {/** biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard has to be able to scroll the table */}
      <section className="import-scroll" tabIndex={0} aria-label={t.tablePreview}>
        <table className="import-table columns">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.source} scope="col" data-off={c.include ? undefined : ''}>
                  <span className="import-column">
                    <label className="import-include">
                      <input
                        type="checkbox"
                        checked={c.include}
                        disabled={disabled}
                        aria-label={t.include(c.name)}
                        onChange={(e) => patch(c.source, { include: e.currentTarget.checked })}
                      />
                      <NameInput
                        value={c.name}
                        label={t.columnName(c.name)}
                        disabled={disabled || !c.include}
                        onCommit={(name) => patch(c.source, { name })}
                      />
                    </label>
                    <span className="import-type">
                      <TypeIcon type={c.type} />
                      <select
                        className="aina-input aina-select"
                        aria-label={t.columnType(c.name)}
                        value={c.type}
                        disabled={disabled || !c.include}
                        onChange={(e) =>
                          patch(c.source, { type: plainTypes.find((x) => x === e.currentTarget.value) ?? 'text' })
                        }
                      >
                        {plainTypes.map((type) => (
                          <option key={type} value={type}>
                            {text.database.types[type]}
                          </option>
                        ))}
                      </select>
                    </span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, r) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows of a preview have no names
              <tr key={r}>
                {columns.map((c) => (
                  <td key={c.source} data-off={c.include ? undefined : ''}>
                    {values.get(c.source)?.[r] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </section>
  )
}

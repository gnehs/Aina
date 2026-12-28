import './base.css'
import './Table.css'
import type { CSSProperties } from 'react'
import { pageLook } from './look'
import type { TableProps } from './types'

/** Rows next to each other with the same name are one group, in the order given. */
function grouped<Item>(rows: readonly Item[], group: (item: Item) => string) {
  const groups: { name: string; rows: [Item, ...Item[]] }[] = []
  for (const row of rows) {
    const name = group(row)
    const last = groups.at(-1)
    if (last?.name === name) last.rows.push(row)
    else groups.push({ name, rows: [row] })
  }
  return groups
}

export function Table<Item>({
  label,
  columns,
  rows,
  rowKey,
  empty,
  onRowClick,
  current,
  group,
  groupTotal,
}: TableProps<Item>) {
  if (!rows.length && empty) return <>{empty}</>
  const isCurrent = (row: Item) => (current != null && current === rowKey(row)) || undefined
  const line = (row: Item) => (
    <tr
      key={rowKey(row)}
      data-open={onRowClick ? '' : undefined}
      data-current={isCurrent(row)}
      aria-current={onRowClick ? undefined : isCurrent(row)}
    >
      {columns.map((c, i) => {
        const Cell = i === 0 ? 'th' : 'td'
        return (
          <Cell
            key={c.label}
            className="aina-cell"
            scope={i === 0 ? 'row' : undefined}
            data-label={c.label}
            data-number={c.number || undefined}
          >
            {i === 0 && onRowClick ? (
              <button
                type="button"
                className="aina-row-open"
                aria-current={isCurrent(row)}
                onClick={() => onRowClick(row)}
              >
                {c.cell(row)}
              </button>
            ) : (
              c.cell(row)
            )}
          </Cell>
        )
      })}
    </tr>
  )
  return (
    <div className="aina-table-box">
      <table
        className="aina-table"
        aria-label={label}
        data-columns={columns.length}
        // biome-ignore lint/a11y/noRedundantRoles: as cards it is display: block, which takes the role away
        role="table"
        style={pageLook() ? ({ '--aina-middle': Math.max(1, columns.length - 2) } as CSSProperties) : undefined}
      >
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.label} className="aina-cell" scope="col" data-number={c.number || undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        {group ? (
          grouped(rows, group).map((g) => (
            <tbody key={rowKey(g.rows[0])}>
              <tr className="aina-row-group">
                <th colSpan={columns.length} scope="rowgroup">
                  <div>
                    {g.name}
                    {groupTotal ? <span>{groupTotal(g.rows)}</span> : null}
                  </div>
                </th>
              </tr>
              {g.rows.map(line)}
            </tbody>
          ))
        ) : (
          <tbody>{rows.map(line)}</tbody>
        )}
      </table>
    </div>
  )
}

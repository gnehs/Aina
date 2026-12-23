import './base.css'
import './Table.css'
import type { TableProps } from './types'

export function Table<Item>({ label, columns, rows, rowKey, empty }: TableProps<Item>) {
  if (!rows.length && empty) return <>{empty}</>
  return (
    <div className="aina-table-box">
      {/* biome-ignore lint/a11y/noRedundantRoles: as cards it is display: block, which takes the role away */}
      <table className="aina-table" aria-label={label} data-columns={columns.length} role="table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.label} className="aina-cell" scope="col" data-number={c.number || undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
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
                    {c.cell(row)}
                  </Cell>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

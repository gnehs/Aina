import { useState } from 'react'
import type { Output } from '../../api/contract'
import { text } from '../../text'

type Tabs = Extract<Output<'import.preview'>['preview'], { as: 'sheet' }>['tabs']
const t = text.imports

export function SheetPreview({ tabs }: { tabs: Tabs }) {
  const [name, setName] = useState<string>()
  const tab = tabs.find((x) => x.name === name) ?? tabs[0]
  if (!tab) return null
  return (
    <section className="import-section">
      <h3>{t.tabs}</h3>
      {tabs.length > 1 ? (
        <fieldset className="import-tabs">
          <legend className="visually-hidden">{t.tabs}</legend>
          {tabs.map((x) => (
            <button
              key={x.name}
              type="button"
              className="button small"
              aria-pressed={x === tab}
              onClick={() => setName(x.name)}
            >
              {x.name}
            </button>
          ))}
        </fieldset>
      ) : null}
      <p className="import-muted">
        {tab.name}：{t.tabSize(tab.rows, tab.columns)}
      </p>
      {tab.sample.length ? (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard has to be able to scroll the table
        <section className="import-scroll" tabIndex={0} aria-label={t.sheetPreview(tab.name)}>
          <table className="import-table">
            <tbody>
              {tab.sample.map((row, r) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: cells are their position
                <tr key={r}>
                  {row.map((value, c) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: cells are their position
                    <td key={c}>{value}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : (
        <p className="import-muted">{t.emptyTab}</p>
      )}
    </section>
  )
}

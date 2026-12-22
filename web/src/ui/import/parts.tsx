/** What both import dialogs show: progress, a choice of worksheet, header row and encoding. */
import { type Encoding, encodings } from '../../../../server/src/imports/shape'
import { text } from '../../text'

const t = text.imports

export function Working({ label }: { label: string }) {
  return (
    <p className="import-working" role="status">
      <progress className="import-spinner" aria-label={label} />
      {label}
    </p>
  )
}

export function EncodingSelect({ value, onChange }: { value: Encoding; onChange: (e: Encoding) => void }) {
  return (
    <label className="field">
      <span className="field-label">{t.encoding}</span>
      <select
        className="input select"
        value={value}
        onChange={(e) => onChange(encodings.find((x) => x === e.currentTarget.value) ?? 'utf-8')}
      >
        {encodings.map((x) => (
          <option key={x} value={x}>
            {t.encodings[x]}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Which worksheet and which of its rows names the columns. */
export function TableSelects({
  tabs,
  tab,
  headerRow,
  onTab,
  onHeaderRow,
}: {
  tabs: readonly { readonly name: string; readonly rows: number }[]
  tab: string
  headerRow: number | null
  onTab: (tab: string) => void
  onHeaderRow: (row: number | null) => void
}) {
  const rows = Math.min(20, tabs.find((x) => x.name === tab)?.rows ?? 20)
  const offered = Array.from({ length: Math.max(rows, headerRow ?? 1) }, (_, i) => i + 1)
  return (
    <>
      {tabs.length > 1 ? (
        <label className="field">
          <span className="field-label">{t.tab}</span>
          <select className="input select" value={tab} onChange={(e) => onTab(e.currentTarget.value)}>
            {tabs.map((x) => (
              <option key={x.name} value={x.name}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="field">
        <span className="field-label">{t.headerRow}</span>
        <select
          className="input select"
          value={headerRow ?? 0}
          onChange={(e) => onHeaderRow(Number(e.currentTarget.value) || null)}
        >
          <option value={0}>{t.headerNone}</option>
          {offered.map((n) => (
            <option key={n} value={n}>
              {t.headerAt(n)}
            </option>
          ))}
        </select>
      </label>
    </>
  )
}

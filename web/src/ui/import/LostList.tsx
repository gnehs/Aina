import type { Output } from '../../api/contract'
import { text } from '../../text'
import '../../styles/import.css'

type Lost = Output<'import.preview'>['lost']

/** What a file had that does not come along, each with how often and the first places. */
export function LostList({ lost }: { lost: Lost }) {
  const t = text.imports
  return (
    <ul className="import-lost">
      {lost.map((l) => (
        <li key={l.what}>
          <span className="import-lost-what">{l.what}</span>
          <span className="import-lost-count">{t.lostCount(l.count)}</span>
          {l.where.length ? (
            <span className="import-lost-where">{t.lostWhere(l.where.slice(0, 4), l.where.length > 4)}</span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

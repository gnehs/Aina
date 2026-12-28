import { Badge } from '@aina/ui'

import { packageChanges } from '../../../../../server/src/core/app-packages'
import type { UsedPackage } from '../../../../../server/src/core/apps'
import { text } from '../../../text'
import { fileSize } from '../../format'

const t = text.app.packages
/** Rows shown before the rest are folded away: one package often brings dozens. */
const SHOWN = 5

type Row = {
  readonly name: string
  readonly version: string
  readonly from?: string
  readonly bytes: number | null
  readonly how: string
}

function Rows({ rows, first }: { rows: readonly Row[]; first: boolean }) {
  return (
    <ul className="app-packages">
      {rows.map((r) => (
        <li key={`${r.name}@${r.version}`}>
          <span className="app-packages-name">
            {r.name} <span className="muted">{r.from ? t.fromTo(r.from, r.version) : r.version}</span>
          </span>
          {first ? null : <Badge>{r.how}</Badge>}
          <span className="app-packages-size muted">{r.bytes === null ? null : fileSize(r.bytes)}</span>
        </li>
      ))}
    </ul>
  )
}

/** Which npm packages a version brings, drops and moves to another version, against the live one's. */
export function Packages({ now, live }: { now: readonly UsedPackage[]; live: readonly UsedPackage[] | undefined }) {
  const { added, removed, changed, same } = packageChanges(live ?? [], now)
  // Added ones are often dozens, and would fold the others away.
  const rows: Row[] = [
    ...removed.map((p) => ({ name: p.name, version: p.version, bytes: null, how: t.removed })),
    ...changed.map((p) => ({ name: p.name, version: p.to, from: p.from, bytes: p.bytes, how: t.changed })),
    ...added.map((p) => ({ ...p, how: t.added })),
  ]
  if (!rows.length) return null
  const first = !live
  return (
    <>
      <p className="aina-label">{first ? t.title : t.changes}</p>
      <Rows rows={rows.slice(0, SHOWN)} first={first} />
      {rows.length > SHOWN ? (
        <details className="app-more app-packages-more">
          <summary>{t.more(rows.length - SHOWN)}</summary>
          <Rows rows={rows.slice(SHOWN)} first={first} />
        </details>
      ) : null}
      <p className="app-packages-note">{[same ? t.same(same) : null, t.risk].filter(Boolean).join('')}</p>
    </>
  )
}

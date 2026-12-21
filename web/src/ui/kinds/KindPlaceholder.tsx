import type { NodeKind } from '../../domain'
import { text } from '../../text'
import { iconOfKind } from '../icons'

export function KindPlaceholder({ kind }: { kind: NodeKind }) {
  const Icon = iconOfKind(kind)
  const empty = text.kindEmpty[kind]
  return (
    <div className="empty-state" data-kind={kind}>
      <div className="empty-icon" aria-hidden="true">
        <Icon size={28} strokeWidth={1.5} />
      </div>
      <h2>{empty.title}</h2>
      <p>{empty.body}</p>
    </div>
  )
}

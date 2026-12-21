import '../../styles/sharing.css'
import type { Change } from '../../domain'
import { actorName } from '../../state/feedback'
import { text } from '../../text'

/**
 * Why a change was made, when its author said. An agent's reason is its own claim (spec §8.3), so it
 * is labelled as such, with the surface it came through and the model it says it is.
 */
export function ChangeReason({ change }: { change: Change }) {
  if (!change.reason) return null
  const label = change.reasonIsClaim ? text.reason.claim(actorName(change.actor)) : text.reason.human
  const extra = [text.reason.via[change.via.kind], change.model ? text.reason.model(change.model) : null]
    .filter(Boolean)
    .join(' · ')
  return (
    <span className="change-reason">
      <span className="change-reason-label">{label}</span>「{change.reason}」
      {change.reasonIsClaim && extra ? <span className="muted">（{extra}）</span> : null}
    </span>
  )
}

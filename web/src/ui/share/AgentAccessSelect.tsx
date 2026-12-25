import { type AgentAccess, agentAccesses, widerThan } from '../../domain'
import { text } from '../../text'

/**
 * What one agent gets in one project, the same in 設定 and in 成員與分享 (docs/decisions/45). It shows what
 * holds: a choice that would give more than `ceiling` cannot be made.
 */
export function AgentAccessSelect({
  agent,
  project,
  value,
  ceiling,
  disabled = false,
  onChange,
}: {
  /** Names, for those who hear the control and do not see its row. */
  agent: string
  project: string
  value: AgentAccess
  ceiling: AgentAccess
  disabled?: boolean
  onChange: (access: AgentAccess) => void
}) {
  return (
    <select
      className="aina-input aina-select quiet-select"
      aria-label={text.agentReach.of(agent, project)}
      value={value}
      disabled={disabled || ceiling === 'private'}
      onChange={(e) => onChange(e.currentTarget.value as AgentAccess)}
    >
      {agentAccesses.map((a) => (
        <option key={a} value={a} disabled={widerThan(a, ceiling)} data-hint={text.agentAccessHints[a]}>
          {text.agentAccess[a]}
        </option>
      ))}
    </select>
  )
}

import { useId, useState } from 'react'
import { type AgentAccess, agentAccesses, type Project } from '../../domain'
import { notify } from '../../state/feedback'
import { workspace } from '../../state/workspace'
import { text } from '../../text'

/**
 * What a person lets agents do in this project: one setting for all of theirs, and the owner's holds for
 * everyone's (docs/decisions/41). It counts at once.
 */
export function AgentAccessChoice({ project }: { project: Project }) {
  const id = useId()
  /** Shown as chosen from the press on; the project follows once the server has it. */
  const [chosen, setChosen] = useState<AgentAccess | null>(null)
  const owner = project.role === 'owner'
  const { mine, owner: ofOwner } = project.agentAccess ?? { mine: 'write', owner: 'write' }
  const value = chosen ?? mine
  const set = async (access: AgentAccess) => {
    if (chosen) return
    setChosen(access)
    if (await workspace.setAgentAccess(project, access)) {
      notify(text.share.agentAccessSet[access], { type: 'success' })
    }
    setChosen(null)
  }
  return (
    <fieldset className="access-choice" aria-describedby={`${id}-about`}>
      <legend>{owner ? text.share.agentAccessLabel : text.share.agentAccessMine}</legend>
      <div className="aina-trough access-options">
        {agentAccesses.map((access) => (
          <label key={access} className="aina-trough-item">
            <input type="radio" name={id} value={access} checked={access === value} onChange={() => void set(access)} />
            <span>{text.agentAccess[access]}</span>
          </label>
        ))}
      </div>
      <p id={`${id}-about`}>
        {text.joins.passage([
          text.agentAccessHints[value],
          owner ? text.share.agentAccessAll : text.share.agentAccessYours,
          ...(owner || ofOwner === 'write' ? [] : [text.share.ownerLimits(text.agentAccess[ofOwner])]),
        ])}
      </p>
    </fieldset>
  )
}

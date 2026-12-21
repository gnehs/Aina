import { Bot } from 'lucide-react'
import { useId } from 'react'
import { openPage } from '../../state/pages'
import { text } from '../../text'

/** The account settings page's way to the agents page. */
export function AgentsEntry() {
  const id = useId()
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{text.agents.title}</h2>
      <p className="lead">{text.agents.settingsLead}</p>
      <div className="form-actions">
        <button type="button" className="button" onClick={() => openPage('agents')}>
          <Bot size={15} strokeWidth={1.75} aria-hidden="true" />
          {text.agents.open}
        </button>
      </div>
    </section>
  )
}

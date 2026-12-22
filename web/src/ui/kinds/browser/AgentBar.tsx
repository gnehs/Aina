/** Over an agent's tab, always: whose hands are on it, and the way to stop them. */
import { Hand, Pause, Play } from 'lucide-react'
import type { ReactNode, RefObject } from 'react'
import { text } from '../../../text'
import type { DeskAgent } from './Cards'
import { standingIcon, standingOf } from './group'
import { type ControlTo, statusOf } from './Side'
import type { Tab } from './TabIcon'

const t = text.browser

export function AgentBar({
  tab,
  agent,
  busy,
  retired,
  giveBack,
  onControl,
}: {
  tab: Tab
  agent: DeskAgent
  busy: boolean
  retired: boolean
  giveBack: RefObject<HTMLButtonElement | null>
  onControl: (to: ControlTo) => void
}) {
  const human = agent.state === 'human'
  const hint = human
    ? tab.app
      ? t.statusHint.appHuman
      : t.statusHint.human
    : agent.state === 'paused'
      ? t.statusHint.paused
      : null
  const standing = standingOf(agent)
  const Icon = standingIcon[standing]
  const button = (to: ControlTo, label: string, whole: string, icon: ReactNode) => (
    <button type="button" className="button small" disabled={busy} aria-label={whole} onClick={() => onControl(to)}>
      {icon}
      {label}
    </button>
  )
  return (
    <div className="browser-bar" data-standing={standing}>
      <span className="browser-bar-icon" aria-hidden="true">
        <Icon size={16} strokeWidth={1.75} />
      </span>
      <p className="browser-bar-text">
        <strong>{statusOf(agent)}</strong>
        {tab.app ? <span>{t.trying(tab.app, agent.name, human)}</span> : null}
        {hint ? <span className="muted">{hint}</span> : null}
      </p>
      <div className="browser-bar-actions">
        {agent.state === 'on'
          ? button('pause', t.pause, t.pauseOf(agent.name), <Pause size={15} strokeWidth={1.75} aria-hidden="true" />)
          : null}
        {agent.state === 'paused'
          ? button('resume', t.resume, t.resumeOf(agent.name), <Play size={15} strokeWidth={1.75} aria-hidden="true" />)
          : null}
        {!human && !retired
          ? button('take', t.take, t.takeOf(agent.name), <Hand size={15} strokeWidth={1.75} aria-hidden="true" />)
          : null}
        {human ? (
          <button
            type="button"
            ref={giveBack}
            className="button small primary"
            disabled={busy}
            aria-label={t.giveBackTo(agent.name)}
            onClick={() => onControl('give_back')}
          >
            {t.giveBack}
          </button>
        ) : null}
      </div>
    </div>
  )
}

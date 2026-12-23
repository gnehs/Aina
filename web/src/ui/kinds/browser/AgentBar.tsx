import { Button } from '@aina/ui'
/** Over an agent's tab, always: whose hands are on it, and the way to stop them. */
import { Hand, Pause, Play } from 'lucide-react'
import type { ReactNode, RefObject } from 'react'
import { text } from '../../../text'
import { AgentAvatar, agentFaceOf } from '../../parts'
import type { DeskAgent } from './Cards'
import { standingOf } from './group'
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
  const button = (to: ControlTo, label: string, whole: string, icon: ReactNode) => (
    <Button small disabled={busy} aria-label={whole} onClick={() => onControl(to)}>
      {icon}
      {label}
    </Button>
  )
  return (
    <div className="browser-bar" data-standing={standingOf(agent)}>
      <AgentAvatar agent={agentFaceOf(agent)} size={24} beside />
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
          <Button
            ref={giveBack}
            small
            variant="primary"
            disabled={busy}
            aria-label={t.giveBackTo(agent.name)}
            onClick={() => onControl('give_back')}
          >
            {t.giveBack}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

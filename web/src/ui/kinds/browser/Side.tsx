import { Bot, Hand, Pause, Play } from 'lucide-react'
import type { DeskState } from '../../../../../server/src/actions/browser'
import { text } from '../../../text'
import { absoluteTime, relativeTime } from '../../format'
import type { DeskAgent } from './Cards'

const t = text.browser
export type ControlTo = 'pause' | 'resume' | 'take' | 'give_back' | 'dismiss'

export const statusOf = (a: DeskAgent) =>
  a.state === 'human'
    ? t.status.human(a.name)
    : a.state === 'paused'
      ? t.status.paused(a.name)
      : a.help || a.approvals.length
        ? t.status.waiting(a.name)
        : a.acting
          ? t.status.acting(a.name)
          : t.status.idle(a.name)

/** Agents that may use the browser and are not the one on screen. */
export function AgentList({
  agents,
  busy,
  onControl,
}: {
  agents: readonly DeskAgent[]
  busy: boolean
  onControl: (agent: DeskAgent, to: ControlTo) => void
}) {
  return (
    <ul className="browser-agents">
      {agents.map((a) => (
        <li key={a.agentId}>
          <Bot size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="browser-agent-name">{statusOf(a)}</span>
          {a.state === 'on' ? (
            <button
              type="button"
              className="icon-button"
              aria-label={t.pauseOf(a.name)}
              title={t.pause}
              disabled={busy}
              onClick={() => onControl(a, 'pause')}
            >
              <Pause size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="icon-button"
              aria-label={a.state === 'human' ? t.giveBackTo(a.name) : t.resumeOf(a.name)}
              title={a.state === 'human' ? t.giveBack : t.resume}
              disabled={busy}
              onClick={() => onControl(a, a.state === 'human' ? 'give_back' : 'resume')}
            >
              {a.state === 'human' ? (
                <Hand size={16} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Play size={16} strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

export function Log({ desk }: { desk: DeskState }) {
  if (desk.log.length === 0) return <p className="muted">{t.logEmpty}</p>
  const several = desk.agents.filter((a) => a.state !== null).length > 1
  return (
    <ol className="browser-log">
      {desk.log.map((e) => {
        const agent = desk.agents.find((a) => a.agentId === e.agentId)
        return (
          <li key={e.id} data-kind={e.kind}>
            <p>{t.entry[e.kind](e.label ?? '', e.host ?? '')}</p>
            {e.reason ? <p className="browser-why">{e.reason}</p> : null}
            <p className="browser-when">
              {several && agent ? `${agent.name}，` : ''}
              {e.host && e.kind !== 'open' && e.kind !== 'refused_address' ? `${e.host}，` : ''}
              <time dateTime={e.at} title={absoluteTime(e.at)}>
                {relativeTime(e.at)}
              </time>
            </p>
          </li>
        )
      })}
    </ol>
  )
}

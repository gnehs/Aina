import { AinaIcon, IconButton } from '@aina/ui'
import type { DeskState } from '../../../../../server/src/actions/browser'
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { absoluteTime, relativeTime } from '../../format'
import { AgentAvatar, agentFaceOf, faceOf, PersonAvatar } from '../../parts'
import type { DeskAgent } from './Cards'
import { standingOf } from './group'

const t = text.browser
type Entry = DeskState['log'][number]
export type ControlTo = 'pause' | 'resume' | 'take' | 'give_back' | 'dismiss'

export const statusOf = (a: DeskAgent) => t.status[standingOf(a)](a.name)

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
          <AgentAvatar agent={agentFaceOf(a)} size={24} beside />
          <span className="browser-agent-name">{statusOf(a)}</span>
          {a.state === 'on' ? (
            <IconButton label={t.pauseOf(a.name)} title={t.pause} disabled={busy} onClick={() => onControl(a, 'pause')}>
              <AinaIcon name="pause" />
            </IconButton>
          ) : (
            <IconButton
              label={a.state === 'human' ? t.giveBackTo(a.name) : t.resumeOf(a.name)}
              title={a.state === 'human' ? t.giveBack : t.resume}
              disabled={busy}
              onClick={() => onControl(a, a.state === 'human' ? 'give_back' : 'resume')}
            >
              {a.state === 'human' ? <AinaIcon name="hand" /> : <AinaIcon name="play" />}
            </IconButton>
          )}
        </li>
      ))}
    </ul>
  )
}

/** What the agent did, and between it what the person did and what happened by itself. */
const byPerson: ReadonlySet<Entry['kind']> = new Set([
  'approved',
  'site_agreed',
  'rejected',
  'contents_agreed',
  'contents_rejected',
  'paused',
  'resumed',
  'taken',
  'returned',
  'allowed',
  'disallowed',
  'wiped',
])

export function Log({ desk }: { desk: DeskState }) {
  const me = useWorkspace((s) => s.me)
  if (desk.log.length === 0) return <p className="muted">{t.logEmpty}</p>
  return (
    <ol className="browser-log">
      {desk.log.map((e) => {
        const own = byPerson.has(e.kind)
        const agent = desk.agents.find((a) => a.agentId === e.agentId)
        return (
          <li key={e.id} data-kind={e.kind}>
            {own && me ? (
              <PersonAvatar person={faceOf(me)} size={20} beside />
            ) : agent ? (
              <AgentAvatar agent={agentFaceOf(agent)} size={20} beside />
            ) : (
              <AinaIcon name="global" width={20} height={20} />
            )}
            <div>
              <p>{t.entry[e.kind](e.label ?? '', e.host ?? '')}</p>
              {e.reason ? <p className="browser-words">{text.joins.quoted(e.reason)}</p> : null}
              <p className="browser-when">
                {text.joins.leading(
                  [own ? '' : agent?.name, e.kind === 'open' || e.kind === 'refused_address' ? '' : e.host].flatMap(
                    (x) => x || [],
                  ),
                )}
                <time dateTime={e.at} title={absoluteTime(e.at)}>
                  {relativeTime(e.at)}
                </time>
              </p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

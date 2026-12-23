import { shownAgent } from '../../../../server/src/core/actor'
import './parts.css'
import { AinaIcon } from '@aina/ui'
import { type CSSProperties, type ReactNode, useState } from 'react'
import type { AgentFace, Face, Image, PicturedActor } from '../../../../server/src/core/avatar'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { agentArt, firstOf, HALVES, hueOf, LEAF, type Leaf } from './avatar-art'

type Shown = {
  /** Pixels, the ring of an agent not counted. */
  size?: number
  /** The same name stands beside it, so a screen reader does not say it twice. */
  beside?: boolean
}

/** From this size on there is room to see whose agent it is. */
const ROOM_FOR_OWNER = 28

type Sized = CSSProperties & Record<'--size' | '--owner', string>

function Frame({
  size,
  label,
  beside,
  agent,
  owner,
  children,
}: {
  size: number
  label: string
  beside?: boolean
  agent?: boolean
  owner?: ReactNode
  children: ReactNode
}) {
  const style: Sized = { '--size': `${size}px`, '--owner': `${Math.max(14, Math.round(size * 0.42))}px` }
  return (
    <span
      className="avatar"
      data-agent={agent || undefined}
      style={style}
      {...(beside ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      <span className="avatar-picture">{children}</span>
      {owner ? <span className="avatar-owner">{owner}</span> : null}
    </span>
  )
}

/** Their own picture over the drawn one, which shows until it is there and when it never comes. */
function Picture({ id, image: came, drawn }: Image & { id: string; drawn: ReactNode }) {
  const now = useWorkspace((s) => s.faces[id])
  const image = now === undefined ? came : (now ?? undefined)
  const [missing, setMissing] = useState<string>()
  return (
    <>
      {drawn}
      {image && image !== missing ? (
        <img src={image} alt="" decoding="async" draggable={false} onError={() => setMissing(image)} />
      ) : null}
    </>
  )
}

function Person({ person }: { person: Face }) {
  const letter = firstOf(person.name)
  const hue = hueOf(person.id)
  return (
    <Picture
      {...person}
      drawn={
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <rect
            width="64"
            height="64"
            style={{ fill: `light-dark(oklch(0.9 0.055 ${hue}), oklch(0.37 0.06 ${hue}))` }}
          />
          <text
            x="32"
            y="33"
            dominantBaseline="central"
            textAnchor="middle"
            fontSize={/[A-Z0-9]/.test(letter) ? 33 : 31}
            style={{ fill: `light-dark(oklch(0.36 0.085 ${hue}), oklch(0.93 0.045 ${hue}))` }}
          >
            {letter}
          </text>
        </svg>
      }
    />
  )
}

const place = (l: Leaf) => `translate(${l.x} ${l.y}) rotate(${l.turn}) scale(${l.size})`

function Agent({ agent }: { agent: Face }) {
  const { ground, inks, arrangement, turn } = agentArt(agent.id)
  const { first, second, half, dot } = arrangement
  return (
    <Picture
      {...agent}
      drawn={
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <rect width="64" height="64" fill={ground} />
          <g transform={`rotate(${turn} 32 32)`}>
            {second.map((l) => (
              <path key={place(l)} d={LEAF} transform={place(l)} fill={inks[1]} />
            ))}
            {first.map((l) =>
              half ? (
                <g key={place(l)} transform={place(l)}>
                  <path d={HALVES[0]} fill={inks[0]} />
                  <path d={HALVES[1]} fill={inks[1]} />
                </g>
              ) : (
                <path key={place(l)} d={LEAF} transform={place(l)} fill={inks[0]} />
              ),
            )}
            {dot ? <circle cx={dot.x} cy={dot.y} r={dot.r} fill={inks[1]} /> : null}
          </g>
        </svg>
      }
    />
  )
}

/** A person. Never with a ring: that is what tells an agent apart. */
export function PersonAvatar({ person, size = 28, beside }: Shown & { person: Face }) {
  return (
    <Frame size={size} label={person.name} beside={beside}>
      <Person person={person} />
    </Frame>
  )
}

/** Small and beside its name, an agent does not have to say whose it is. */
type AgentShown =
  | (Shown & { agent: AgentFace })
  | { agent: Face; size: 16 | 20 | 24; beside: true }
  /** Listed under its own connection, which already says whose it is. */
  | { agent: Face; size: 28; beside: true }

/**
 * An agent: a grey ring, and whose it is at the lower right where there is room. Smaller than 28 the ring is
 * all that tells it from a person, so its name, an AiTag or a tooltip has to be near.
 */
export function AgentAvatar({ agent, size = 32, beside }: AgentShown) {
  const owner = 'owner' in agent ? agent.owner : null
  return (
    <Frame
      size={size}
      label={owner ? text.avatar.agent(agent.name, owner.name) : agent.name}
      beside={beside}
      agent
      owner={owner && size >= ROOM_FOR_OWNER ? <Person person={owner} /> : null}
    >
      <Agent agent={agent} />
    </Frame>
  )
}

/** An agent where people without an account can see it: neither its name nor whose it is. */
export function GuestAgentAvatar({ id, size = 20, beside }: Shown & { id: string }) {
  return (
    <Frame size={size} label={text.avatar.guest} beside={beside} agent>
      <Agent agent={{ id, name: '' }} />
    </Frame>
  )
}

/** Somebody Aina does not know yet: a plug where a picture would be, and at the lower right whom it asks. */
export function StrangerAvatar({ asks, size = 56 }: { asks: Face; size?: number }) {
  return (
    <Frame size={size} label="" beside owner={<Person person={asks} />}>
      <span className="avatar-blank">
        <AinaIcon name="plug-circle" />
      </span>
    </Frame>
  )
}

/** Who did something, beside their name. What ran by itself has no face. */
export function ActorAvatar({ actor, size = 20 }: { actor: PicturedActor; size?: number }) {
  switch (actor.kind) {
    case 'human':
      return <PersonAvatar person={{ ...actor, id: actor.userId }} size={size} beside />
    case 'agent': {
      const { onBehalfOf: owner } = actor
      // `image` is already the one of whoever is shown (actions/faces.ts).
      const agent = { ...actor, ...shownAgent(actor), owner: { ...owner, id: owner.userId } }
      return <AgentAvatar agent={agent} size={size} beside />
    }
    case 'automation':
      return (
        <Frame size={size} label="" beside>
          <span className="avatar-blank">
            <AinaIcon name="bolt" />
          </span>
        </Frame>
      )
  }
}

/** Beside the name of an agent in a list of people. */
export const AiTag = () => <span className="ai-tag">{text.avatar.tag}</span>

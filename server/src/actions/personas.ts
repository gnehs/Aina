/**
 * Several AI partners behind one connection (docs/decisions/44). A persona is a name the agent says it
 * goes by: it decides whom a person is shown and nothing about what may be done, so it is never on the
 * Actor or the Session.
 */
import type { Session } from '../core/actor'
import { fail, type Issue } from '../core/errors'
import { Picture } from '../core/picture'
import { text } from '../core/text'
import { isPast } from '../core/time'
import type { AinaDb } from '../store/aina-db'
import type { PersonaFacts } from '../store/personas'

export const personaPolicy = {
  maxPerAgent: 50,
  /** last_used_at is rewritten at most this often, as a token's is. */
  touchEveryMs: 60_000,
} as const

/**
 * Who a write says it is from. `mustName`: the caller could have said, so where the connection has
 * personas it has to. A name that is found counts as used now.
 */
export function namedPersona(
  aina: AinaDb,
  { actor }: Session,
  name: string | undefined,
  mustName: boolean,
): { readonly persona: PersonaFacts | null } | { readonly issue: Issue } {
  const refuse = (message: string) => ({ issue: { path: 'as', message } })
  if (actor.kind !== 'agent') return name === undefined ? { persona: null } : refuse(text.personas.agentsOnly)
  const names = () => aina.personas.of(actor.agentId).map((p) => p.name)
  if (name === undefined) {
    if (!mustName) return { persona: null }
    const known = names()
    return known.length ? refuse(text.personas.required(known)) : { persona: null }
  }
  const persona = aina.personas.named(actor.agentId, name)
  if (!persona) return refuse(text.personas.unknown(name, names()))
  const now = new Date()
  if (isPast(Date.parse(persona.lastUsedAt) + personaPolicy.touchEveryMs, now.getTime())) {
    aina.personas.touch(persona.id, now.toISOString())
  }
  return { persona }
}

export function createPersonas({ aina, now }: { aina: AinaDb; now: () => Date }) {
  return {
    /**
     * This connection and the personas behind it. A name, one of theirs or the connection's own, also gets
     * the picture that stands beside it. `connection` asks for the connection's own, which a persona with
     * the same name would otherwise stand in front of.
     */
    whoami({ actor }: Session, { name, connection }: { name?: string | undefined; connection?: true | undefined }) {
      if (actor.kind !== 'agent') return fail.notFound()
      const own = aina.agent(actor.agentId) ?? fail.notFound()
      const personas = aina.personas.of(actor.agentId)
      const answer = {
        connection: { id: actor.agentId, name: own.name, avatar: aina.avatars.of({ agent: actor.agentId }) !== null },
        personas: personas.map((p) => ({
          id: p.id,
          name: p.name,
          avatar: aina.avatars.of({ persona: p.id }) !== null,
        })),
      }
      if (name === undefined && !connection) return answer
      const persona = connection ? undefined : personas.find((p) => p.name === name)
      if (!connection && !persona && name !== own.name) {
        const names = personas.map((p) => p.name)
        return fail.invalid([{ path: 'name', message: text.personas.unknown(name ?? '', names) }])
      }
      const webp = aina.avatars.of(persona ? { persona: persona.id } : { agent: actor.agentId })
      return webp ? { ...answer, picture: new Picture('image/webp', webp) } : answer
    },

    /** The same name again is the same persona: a bot may say it in every conversation. */
    introduce({ actor }: Session, name: string) {
      if (actor.kind !== 'agent') return fail.notFound()
      const persona =
        aina.personas.add(actor.agentId, name, personaPolicy.maxPerAgent, now().toISOString()) ??
        fail.notAllowed(text.personas.full(personaPolicy.maxPerAgent))
      return { id: persona.id, name: persona.name, next: text.personas.next(persona.name) }
    },
  }
}

export type Personas = ReturnType<typeof createPersonas>

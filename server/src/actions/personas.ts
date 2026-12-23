/**
 * Several AI partners behind one connection (docs/decisions/44). A persona is a name the agent says it
 * goes by: it decides whom a person is shown and nothing about what may be done, so it is never on the
 * Actor or the Session.
 */
import type { Session } from '../core/actor'
import { fail, type Issue } from '../core/errors'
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

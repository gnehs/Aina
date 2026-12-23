/**
 * Whose picture is at which address, for everything a person's page gets that names someone. A name and its
 * picture come in the same answer, so no part of the page asks for pictures by itself (docs/decisions/42).
 */
import { type ActorSnapshot, type Session, shownAgent } from '../core/actor'
import type { AgentFace, Face, Image, PicturedActor } from '../core/avatar'
import type { AgentId, UserId } from '../core/ids'
import type { AinaDb } from '../store/aina-db'

export type FaceBook = ReturnType<typeof createFaces>
/** The pictures one person may see. */
export type Faces = ReturnType<FaceBook['of']>

export const avatarPath = (id: string, hash: string) => `/api/avatars/${id}/${hash}`

/** Only for a person on Aina's own page. An app acts in the name of its visitor, and gets none. */
export const viewerOf = ({ actor, app }: Session): UserId | null =>
  actor.kind === 'human' && !app ? actor.userId : null

export function createFaces(aina: AinaDb) {
  function seenBy(viewer: UserId | null) {
    let known: ReadonlyMap<string, string> | null = null
    const image = (id: string): Image => {
      if (viewer === null) return {}
      known ??= aina.avatars.seenBy(viewer)
      const hash = known.get(id)
      return hash ? { image: avatarPath(id, hash) } : {}
    }
    const person = (id: UserId): Face => ({ id, name: aina.user(id)?.name ?? id, ...image(id) })
    return {
      image,
      person,
      /** null: there is no such agent. */
      agent(id: AgentId): AgentFace | null {
        const agent = aina.agent(id)
        return agent && { id, name: agent.name, ...image(id), owner: person(agent.owner) }
      },
      actor(a: ActorSnapshot): PicturedActor {
        if (a.kind === 'human') return { ...a, ...image(a.userId) }
        if (a.kind === 'automation') return a
        // A persona without a picture is drawn from itself, never given its connection's.
        return { ...a, ...image(shownAgent(a).id), onBehalfOf: { ...a.onBehalfOf, ...image(a.onBehalfOf.userId) } }
      },
    }
  }
  return {
    /** As one call may have them. The database is asked once, when the first name comes up. */
    of: (session: Session) => seenBy(viewerOf(session)),
    seenBy,
  }
}

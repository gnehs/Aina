import { createHash } from 'node:crypto'
import { principalOf, type Session } from '../core/actor'
import { avatarPolicy } from '../core/avatar'
import { fail } from '../core/errors'
import type { AgentId, FileId, PersonaId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import type { AinaDb } from '../store/aina-db'
import type { AvatarOf } from '../store/avatars'
import { viewerOf } from './faces'
import type { Files } from './files'

/** Bytes nobody has looked at: what a page cropped, or a file in a project's library. */
export type AvatarSource = { readonly base64: string } | { readonly path: string }

export type AvatarDeps = {
  readonly aina: AinaDb
  readonly files: Pick<Files['web'], 'serve'>
  /** Makes the avatar out of a picture, in a child process. Refuses rather than give back what it was given. */
  readonly remake: (owner: string, source: AvatarSource) => Promise<Uint8Array>
  /**
   * Counts a change for whoever's avatar it is, and for a persona's also for all the personas of its
   * connection. Not null: how long until the next.
   */
  readonly tooSoon: (id: string, personasOf?: AgentId) => number | null
  readonly now: () => Date
}

/**
 * The avatar each person, agent and persona has (docs/decisions/42, 44). Everyone changes their own and no
 * other. `persona` is one of the calling agent's, as invoke found it by name.
 */
export function createAvatars({ aina, files, remake, tooSoon, now }: AvatarDeps) {
  const own = ({ actor }: Session, persona: PersonaId | null): AvatarOf => {
    if (actor.kind === 'human') return { user: actor.userId }
    if (actor.kind !== 'agent') return fail.notFound()
    return persona ? { persona } : { agent: actor.agentId }
  }

  async function set(session: Session, persona: PersonaId | null, find: () => AvatarSource): Promise<void> {
    const of = own(session, persona)
    const wait =
      'persona' in of
        ? tooSoon(of.persona, session.actor.kind === 'agent' ? session.actor.agentId : undefined)
        : tooSoon('user' in of ? of.user : of.agent)
    if (wait !== null) fail.notAllowed(text.avatars.tooOften(Math.ceil(wait / 60_000)))
    const webp = await remake(principalOf(session.actor), find())
    // The agent or the persona may have been removed while the picture was made.
    if ('agent' in of && aina.agent(of.agent)?.revoked !== false) fail.notFound()
    if ('persona' in of && !aina.personas.get(of.persona)) fail.notFound()
    aina.avatars.set(of, { hash: createHash('sha256').update(webp).digest('hex'), webp, at: now().toISOString() })
  }

  return {
    setCropped(session: Session, base64: string): Promise<void> {
      return set(session, null, () => ({ base64 }))
    },

    /** From a library the caller can read. A file it cannot see and one that is not there are the same. */
    setFromFile(
      session: Session,
      at: { projectId: ProjectId; fileId: FileId },
      persona: PersonaId | null,
    ): Promise<void> {
      return set(session, persona, () => {
        const file = files.serve(session, at.projectId, at.fileId, null) ?? fail.notFound()
        if (file.size > avatarPolicy.maxFileBytes) {
          fail.notAllowed(text.avatars.unreadable.heavy(avatarPolicy.maxFileBytes))
        }
        return { path: file.path }
      })
    },

    remove(session: Session, persona: PersonaId | null = null): void {
      aina.avatars.remove(own(session, persona))
    },

    /**
     * The picture at an address faces.ts gave out, for a person who would still be given it. An older picture
     * of the same person is gone, and so is its address.
     */
    serve(session: Session, id: string, hash: string): Uint8Array | null {
      const viewer = viewerOf(session)
      return viewer && aina.avatars.seenBy(viewer).get(id) === hash ? aina.avatars.webp(id, hash) : null
    },
  }
}

export type Avatars = ReturnType<typeof createAvatars>

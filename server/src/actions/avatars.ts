import { createHash } from 'node:crypto'
import { principalOf, type Session } from '../core/actor'
import { avatarPolicy } from '../core/avatar'
import { fail } from '../core/errors'
import type { FileId, ProjectId } from '../core/ids'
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
  /** Counts a change for whoever's avatar it is. Not null: how long until the next. */
  readonly tooSoon: (id: string) => number | null
  readonly now: () => Date
}

/** The avatar each person and each agent has (docs/decisions/42). Everyone changes their own and no other. */
export function createAvatars({ aina, files, remake, tooSoon, now }: AvatarDeps) {
  const own = ({ actor }: Session): Extract<AvatarOf, { user: unknown } | { agent: unknown }> => {
    if (actor.kind === 'human') return { user: actor.userId }
    return actor.kind === 'agent' ? { agent: actor.agentId } : fail.notFound()
  }

  async function set(session: Session, find: () => AvatarSource): Promise<void> {
    const of = own(session)
    const wait = tooSoon('user' in of ? of.user : of.agent)
    if (wait !== null) fail.notAllowed(text.avatars.tooOften(Math.ceil(wait / 60_000)))
    const webp = await remake(principalOf(session.actor), find())
    // The agent may have been removed while the picture was made.
    if ('agent' in of && aina.agent(of.agent)?.revoked !== false) fail.notFound()
    aina.avatars.set(of, { hash: createHash('sha256').update(webp).digest('hex'), webp, at: now().toISOString() })
  }

  return {
    setCropped(session: Session, base64: string): Promise<void> {
      return set(session, () => ({ base64 }))
    },

    /** From a library the caller can read. A file it cannot see and one that is not there are the same. */
    setFromFile(session: Session, at: { projectId: ProjectId; fileId: FileId }): Promise<void> {
      return set(session, () => {
        const file = files.serve(session, at.projectId, at.fileId, null) ?? fail.notFound()
        if (file.size > avatarPolicy.maxFileBytes) {
          fail.notAllowed(text.avatars.unreadable.heavy(avatarPolicy.maxFileBytes))
        }
        return { path: file.path }
      })
    },

    remove(session: Session): void {
      aina.avatars.remove(own(session))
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

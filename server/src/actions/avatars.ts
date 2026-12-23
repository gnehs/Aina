import { createHash, randomBytes } from 'node:crypto'
import { type Grantee, granteeOf, principalOf, type Session } from '../core/actor'
import { avatarPolicy, type Focus } from '../core/avatar'
import { fail } from '../core/errors'
import { createRoom } from '../core/flow'
import type { AgentId, FileId, PersonaId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import { isPast } from '../core/time'
import type { AinaDb } from '../store/aina-db'
import type { AvatarOf } from '../store/avatars'
import { viewerOf } from './faces'
import type { Files } from './files'

/** Bytes nobody has looked at: what a page cropped, or a file in a project's library. */
export type AvatarSource = ({ readonly base64: string } | { readonly path: string }) & {
  readonly focus?: Focus | undefined
}

/** A one-time address, as it waits to be used. */
type Link = {
  readonly grantee: Grantee
  readonly of: AvatarOf
  readonly persona: PersonaId | null
  readonly focus: Focus | undefined
  readonly expiresAt: number
  /** Nothing has changed this picture, or asked to, since the address was given out. */
  readonly latest: () => boolean
}

const hashOf = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex')
const idOf = (of: AvatarOf) => Object.values(of)[0] as string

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
  readonly siteUrl: () => string
  /** auth/grantee.ts: what the login or token behind a link may do right now, or null. */
  readonly resume: (grantee: Grantee) => Session | null
}

/**
 * The avatar each person, agent and persona has (docs/decisions/42, 44). Everyone changes their own and no
 * other. `persona` is one of the calling agent's, as invoke found it by name.
 */
export function createAvatars({ aina, files, remake, tooSoon, now, siteUrl, resume }: AvatarDeps) {
  /**
   * By the hash of their secret, one for each whose picture it is, so there are never more than there are
   * people and AI partners. They do not outlive this process.
   */
  const links = new Map<string, Link>()
  /** Pictures being received, which are held in memory until they are made again. */
  const receiving = createRoom({ all: 8 * avatarPolicy.maxFileBytes, each: 2 * avatarPolicy.maxFileBytes })

  const own = ({ actor }: Session, persona: PersonaId | null): AvatarOf => {
    if (actor.kind === 'human') return { user: actor.userId }
    if (actor.kind !== 'agent') return fail.notFound()
    return persona ? { persona } : { agent: actor.agentId }
  }

  /**
   * `claim` is asked as the change begins, and `still` once the picture is made: making it takes long enough
   * for things to be taken away, and for a newer picture to be set.
   */
  async function set(
    session: Session,
    persona: PersonaId | null,
    find: () => AvatarSource | Promise<AvatarSource>,
    claim: (of: AvatarOf) => () => boolean,
    still: () => boolean = () => true,
  ): Promise<Uint8Array> {
    const of = own(session, persona)
    const wait =
      'persona' in of
        ? tooSoon(of.persona, session.actor.kind === 'agent' ? session.actor.agentId : undefined)
        : tooSoon(idOf(of), undefined)
    if (wait !== null) fail.notAllowed(text.avatars.tooOften(Math.ceil(wait / 60_000)))
    const latest = claim(of)
    const webp = await remake(principalOf(session.actor), await find())
    // The token, the agent or the persona may have been removed while the picture was made.
    if (!still() || !there(of)) fail.notFound()
    if (!latest()) fail.notAllowed(text.avatars.superseded)
    aina.avatars.set(of, { hash: hashOf(webp), webp, at: now().toISOString() })
    return webp
  }

  const there = (of: AvatarOf) => {
    if ('agent' in of) return aina.agent(of.agent)?.revoked === false
    return !('persona' in of) || aina.personas.get(of.persona) !== null
  }

  /** The link the secret opens, taken: whatever comes of this use, there is no other. */
  function take(secret: string): (Link & { readonly session: Session }) | null {
    const key = hashOf(secret)
    const link = links.get(key)
    links.delete(key)
    if (!link?.latest() || isPast(link.expiresAt, now().getTime())) return null
    const session = resume(link.grantee)
    return session && there(link.of) ? { ...link, session } : null
  }

  return {
    async setCropped(session: Session, base64: string): Promise<void> {
      // Only a person, from a page: no address can be waiting, and of two crops the later to finish is kept.
      await set(
        session,
        null,
        () => ({ base64 }),
        () => () => true,
      )
    },

    /** From a library the caller can read. A file it cannot see and one that is not there are the same. */
    setFromFile(
      session: Session,
      at: { projectId: ProjectId; fileId: FileId },
      persona: PersonaId | null,
      focus?: Focus,
    ): Promise<Uint8Array> {
      const find = () => {
        const file = files.serve(session, at.projectId, at.fileId, null) ?? fail.notFound()
        if (file.size > avatarPolicy.maxFileBytes) {
          fail.notAllowed(text.avatars.unreadable.heavy(avatarPolicy.maxFileBytes))
        }
        return { path: file.path, focus }
      }
      return set(session, persona, find, aina.avatars.claim)
    },

    /**
     * A one-time address that takes one picture for this caller, or for its persona, and nothing else. The
     * one asked for before, for the same picture, stops working.
     */
    uploadLink(session: Session, persona: PersonaId | null, focus?: Focus) {
      const of = own(session, persona)
      const grantee = granteeOf(session) ?? fail.notFound()
      const at = now().getTime()
      for (const [key, link] of links) {
        if (idOf(link.of) === idOf(of) || isPast(link.expiresAt, at)) links.delete(key)
      }
      const secret = randomBytes(32).toString('base64url')
      const expiresAt = at + avatarPolicy.linkMs
      links.set(hashOf(secret), { grantee, of, persona, focus, expiresAt, latest: aina.avatars.claim(of) })
      return {
        url: `${siteUrl()}/api/avatars/put/${secret}`,
        expiresAt: new Date(expiresAt).toISOString(),
        maxBytes: avatarPolicy.maxFileBytes,
      }
    },

    /**
     * What is sent to such an address. `read` gets the bytes, or null when there are too many. null: the
     * address is used, expired, made up, or no longer anyone's. Nothing sent is kept but the avatar.
     */
    async receive(
      secret: string,
      read: (maxBytes: number) => Promise<Uint8Array | null>,
    ): Promise<{ readonly kind: 'set' } | { readonly kind: 'too_large' } | null> {
      const link = take(secret)
      if (!link) return null
      const done = receiving.take(principalOf(link.session.actor), avatarPolicy.maxFileBytes)
      if (!done) return fail.notAllowed(text.avatars.uploadBusy)
      try {
        let tooLarge = false
        const source = async (): Promise<AvatarSource> => {
          const bytes = await read(avatarPolicy.maxFileBytes)
          if (bytes) return { base64: Buffer.from(bytes).toString('base64'), focus: link.focus }
          tooLarge = true
          return fail.notAllowed(text.avatars.unreadable.heavy(avatarPolicy.maxFileBytes))
        }
        try {
          const still = () => resume(link.grantee) !== null
          await set(link.session, link.persona, source, () => link.latest, still)
        } catch (error) {
          if (tooLarge) return { kind: 'too_large' }
          throw error
        }
        return { kind: 'set' }
      } finally {
        done()
      }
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

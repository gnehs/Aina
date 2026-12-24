import type { AgentId, PersonaId, UserId } from '../core/ids'
import type { Db } from './sqlite'

export type AvatarOf = { readonly user: UserId } | { readonly agent: AgentId } | { readonly persona: PersonaId }

const cell = (of: AvatarOf) => {
  if ('user' in of) return ['user_id', of.user] as const
  return 'agent' in of ? (['agent_id', of.agent] as const) : (['persona_id', of.persona] as const)
}

/** The part of aina.db for avatars: the one each person, each agent and each of its personas has now. */
export function createAvatarTable(db: Db) {
  /** How many times each one's picture has been claimed, by this process. */
  const turns = new Map<string, number>()
  /**
   * Says that a newer picture, or none, is on its way for this one. The answer tells the caller, later,
   * whether it is still the newest to say so.
   */
  const claim = (of: AvatarOf): (() => boolean) => {
    const [, id] = cell(of)
    const turn = (turns.get(id) ?? 0) + 1
    turns.set(id, turn)
    return () => turns.get(id) === turn
  }
  const remove = (of: AvatarOf): boolean => {
    claim(of)
    const [column, id] = cell(of)
    return db.run(`DELETE FROM avatars WHERE ${column} = ?`, [id]).changes > 0
  }
  return {
    claim,
    remove,
    of(who: AvatarOf): Uint8Array | null {
      const [column, id] = cell(who)
      return db.get<{ webp: Uint8Array }>(`SELECT webp FROM avatars WHERE ${column} = ?`, [id])?.webp ?? null
    },
    /** Replaces the one there was. */
    set(of: AvatarOf, a: { readonly hash: string; readonly webp: Uint8Array; readonly at: string }): void {
      const [column, id] = cell(of)
      db.run(
        `INSERT INTO avatars (${column}, hash, webp, at) VALUES (?, ?, ?, ?)
         ON CONFLICT (${column}) DO UPDATE SET hash = excluded.hash, webp = excluded.webp, at = excluded.at`,
        [id, a.hash, a.webp, a.at],
      )
    },
    /**
     * The avatars this person may see, as who it is → its hash: their own, those of every person whose
     * account is on (anyone signed in can find them to add them to a project), those of the people they
     * share a project with, and those of the agents of the latter, personas included. An admin sees every
     * person's.
     */
    seenBy(viewer: UserId): ReadonlyMap<string, string> {
      const rows = db.all<{ id: string; hash: string }>(
        `WITH mine AS (
           SELECT id AS project_id FROM projects WHERE owner_id = ?1
           UNION SELECT project_id FROM members WHERE user_id = ?1
         ), people AS (
           SELECT ?1 AS user_id
           UNION SELECT owner_id FROM projects WHERE id IN (SELECT project_id FROM mine)
           UNION SELECT user_id FROM members WHERE project_id IN (SELECT project_id FROM mine)
         )
         SELECT user_id AS id, hash FROM avatars
          WHERE user_id IN (SELECT user_id FROM people)
             OR user_id IN (SELECT id FROM users WHERE disabled_at IS NULL)
             OR (user_id IS NOT NULL AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND is_admin = 1))
         UNION ALL
         SELECT agent_id, hash FROM avatars
          WHERE agent_id IN (SELECT id FROM agents WHERE owner_id IN (SELECT user_id FROM people))
         UNION ALL
         SELECT persona_id, hash FROM avatars
          WHERE persona_id IN (SELECT p.id FROM personas p JOIN agents a ON a.id = p.agent_id
                                WHERE a.owner_id IN (SELECT user_id FROM people))`,
        [viewer],
      )
      return new Map(rows.map((r) => [r.id, r.hash]))
    },
    webp: (id: string, hash: string): Uint8Array | null =>
      db.get<{ webp: Uint8Array }>(
        'SELECT webp FROM avatars WHERE (user_id = ?1 OR agent_id = ?1 OR persona_id = ?1) AND hash = ?2',
        [id, hash],
      )?.webp ?? null,
  }
}

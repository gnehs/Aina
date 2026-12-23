import { type AgentId, newId, type PersonaId } from '../core/ids'
import type { Db } from './sqlite'

/** One of the AI partners that share a connection, as it named itself. */
export type PersonaFacts = {
  readonly id: PersonaId
  readonly agentId: AgentId
  readonly name: string
  readonly createdAt: string
  readonly lastUsedAt: string
}

type Row = { id: string; agent_id: string; name: string; created_at: string; last_used_at: string }
const columns = 'id, agent_id, name, created_at, last_used_at'
const facts = (r: Row): PersonaFacts => ({
  id: r.id as PersonaId,
  agentId: r.agent_id as AgentId,
  name: r.name,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
})

/** The part of aina.db for the AI partners behind each connection (docs/decisions/44). */
export function createPersonaTable(db: Db) {
  const named = (agent: AgentId, name: string): PersonaFacts | null => {
    const r = db.get<Row>(`SELECT ${columns} FROM personas WHERE agent_id = ? AND name = ?`, [agent, name])
    return r ? facts(r) : null
  }
  return {
    named,
    get(id: PersonaId): PersonaFacts | null {
      const r = db.get<Row>(`SELECT ${columns} FROM personas WHERE id = ?`, [id])
      return r ? facts(r) : null
    },
    /** The one used last comes first. */
    of(agent: AgentId): PersonaFacts[] {
      return db
        .all<Row>(`SELECT ${columns} FROM personas WHERE agent_id = ? ORDER BY last_used_at DESC, id DESC`, [agent])
        .map(facts)
    },
    /** The one by this name, made if there is none. null: there are `max` already. */
    add(agent: AgentId, name: string, max: number, at: string): PersonaFacts | null {
      return db.tx(() => {
        const known = named(agent, name)
        if (known) return known
        const { n } = db.get<{ n: number }>('SELECT count(*) AS n FROM personas WHERE agent_id = ?', [agent]) ?? {
          n: 0,
        }
        if (n >= max) return null
        const id = newId.persona()
        db.run(`INSERT INTO personas (${columns}) VALUES (?, ?, ?, ?, ?)`, [id, agent, name, at, at])
        return { id, agentId: agent, name, createdAt: at, lastUsedAt: at }
      })
    },
    touch(id: PersonaId, at: string): void {
      db.run('UPDATE personas SET last_used_at = ? WHERE id = ?', [at, id])
    },
    /** Its picture goes with it. */
    remove(id: PersonaId): void {
      db.run('DELETE FROM personas WHERE id = ?', [id])
    },
    removeAllOf(agent: AgentId): void {
      db.run('DELETE FROM personas WHERE agent_id = ?', [agent])
    },
  }
}

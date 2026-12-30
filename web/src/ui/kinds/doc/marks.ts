/**
 * What agents wrote in a doc since it was last left, by the rule the database has for rows. The doc itself says
 * which version each block is from, and the history who wrote that version and when, so a block a person has
 * written since is never marked.
 */
import type { Change } from '../../../domain'
import type { Versions } from './session'

type AgentActor = Extract<Change['actor'], { kind: 'agent' }>

/** One change of an agent's, as far as this doc is concerned. */
export type AgentChange = Pick<Change, 'id' | 'rev' | 'at' | 'reason'> & {
  readonly actor: AgentActor
  /** The blocks whose content it wrote, and whether each was new. One it only moved is not among them. */
  readonly wrote: ReadonlyMap<string, 'added' | 'changed'>
}

/** Neighbouring blocks from one change. */
export type Run = {
  readonly change: AgentChange
  readonly ids: readonly string[]
  /** How many runs the change has, and which of them this is. */
  readonly of: number
  readonly nth: number
}

const BLOCKS = '_aina_doc_blocks'

/** Null for a person's change, and for one that wrote nothing here that is still to be seen. */
export function agentChange({ actor, rows, id, rev, at, reason }: Change, nodeId: string): AgentChange | null {
  if (actor.kind !== 'agent') return null
  const wrote = new Map<string, 'added' | 'changed'>()
  for (const { table, key, before, after } of rows) {
    if (table !== BLOCKS || key[0] !== nodeId || !after || before?.content === after.content) continue
    wrote.set(String(key[1]), before ? 'changed' : 'added')
  }
  return wrote.size ? { id, rev, at, reason, actor, wrote } : null
}

/** Far more than happens between two looks; someone who was away for a day sees the latest of it. */
const MOST = 24

/** Versions to ask the history about, the newest first. */
export function unexplained({ blocks, own }: Versions, known: ReadonlyMap<number, AgentChange | null>): number[] {
  return [...new Set(blocks.map((b) => b.rev))]
    .filter((rev) => !own.has(rev))
    .sort((a, b) => b - a)
    .slice(0, MOST)
    .filter((rev) => !known.has(rev))
}

export function runsIn({ blocks }: Versions, known: ReadonlyMap<number, AgentChange | null>): Run[] {
  const runs: { change: AgentChange; ids: string[] }[] = []
  let above: (typeof runs)[number] | undefined
  for (const { id, rev } of blocks) {
    const change = known.get(rev)
    if (!change?.wrote.has(id)) above = undefined
    else if (above?.change === change) above.ids.push(id)
    else {
      above = { change, ids: [id] }
      runs.push(above)
    }
  }
  const count = new Map<AgentChange, number>()
  const numbered = runs.map((r) => {
    const nth = (count.get(r.change) ?? 0) + 1
    count.set(r.change, nth)
    return { ...r, nth }
  })
  return numbered.map((r) => ({ ...r, of: count.get(r.change) ?? 1 }))
}

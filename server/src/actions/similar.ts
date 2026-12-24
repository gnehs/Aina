import type { Session } from '../core/actor'
import { fail } from '../core/errors'
import type { ProjectId } from '../core/ids'
import { text } from '../core/text'
import { tokens as bigrams } from '../fts/bigram'
import type { Gate } from '../gate/gate'

/**
 * An agent naming a project, when it creates a draft (spec §3) or renames one of its person's, is refused
 * while another project it can read shares at least half the name's bigrams. It lists those projects, and
 * the agent goes on by confirming with ignoreSimilar. `self` is the project being renamed, never a match.
 */
export function refuseSimilarName(gate: Gate, session: Session, name: string, self: ProjectId | null): void {
  const mine = new Set(bigrams(name))
  if (mine.size === 0) return
  const similar = gate
    .readable(session)
    .map((h) => h.project)
    .filter((p) => {
      if (p.id === self) return false
      const theirs = new Set(bigrams(p.name))
      const shared = [...mine].filter((t) => theirs.has(t)).length
      return theirs.size > 0 && shared / Math.min(mine.size, theirs.size) >= 0.5
    })
  if (similar.length)
    fail.notAllowed(text.rules.similarProjects(similar.map((p) => `「${p.name}」（${p.id}）`).join('、')))
}

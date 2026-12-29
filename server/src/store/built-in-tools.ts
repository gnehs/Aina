/**
 * A project from before its terminal and browser were built in (docs/decisions/84) has not been asked whether
 * AI agents may use them. It is answered once, from what its tree held, and written in aina.db. What the data
 * says afterwards, after a rewind for one, is not looked at again.
 */
import { type BuiltInTool, builtInTools } from '../core/built-in-tools'
import type { AinaDb } from './aina-db'
import type { ProjectStore } from './project-store'

export function settleAgentTools(aina: AinaDb, store: ProjectStore): void {
  if (builtInTools.every((tool) => aina.agentTool(store.id, tool) !== null)) return
  const saw = new Set(
    store.db
      .all<{ kind: BuiltInTool }>('SELECT kind FROM _aina_former_tools WHERE agents_saw = 1 AND live = 1')
      .map((r) => r.kind),
  )
  for (const tool of builtInTools) aina.settleAgentTool(store.id, tool, saw.has(tool))
}

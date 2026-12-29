/**
 * Which of the terminal and the browser this Aina offers, and which of them a person can open in a project.
 * One that is switched off would open to nothing but a refusal, so there is no way to it.
 */
import { useMemo, useSyncExternalStore } from 'react'
import { type Project, TOOLS, type Tool, toolsFor } from '../domain'

let tools: readonly Tool[] = TOOLS
const listeners = new Set<() => void>()

export function offer(tool: Tool, offered: boolean) {
  if (tools.includes(tool) === offered) return
  tools = TOOLS.filter((t) => (t === tool ? offered : tools.includes(t)))
  for (const l of listeners) l()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const useOfferedTools = () => useSyncExternalStore(subscribe, () => tools)

const none: readonly Tool[] = []
export function useTools(project: Project | undefined): readonly Tool[] {
  const offered = useOfferedTools()
  return useMemo(() => (project ? toolsFor(project, offered) : none), [project, offered])
}

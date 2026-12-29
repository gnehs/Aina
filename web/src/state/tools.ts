/** What AI agents are doing in a project's terminal and browser, as its row in the sidebar and its own page say it. */
import type { AgentFace } from '../../../server/src/core/avatar'
import type { Tool } from '../domain'
import { text } from '../text'
import { useBrowserActivity } from './browsers'
import { terminalActivity } from './terminals'

export type ToolNow = {
  readonly tool: Tool
  readonly is: 'needs' | 'acting' | 'others'
  /** Whose agent. None where it is somebody else's and they are not to be named. */
  readonly who: AgentFace | undefined
  readonly badge: string
  /** The project's name, said with what goes on in it. */
  readonly label: (name: string) => string
}

/** Of the tools given, those something goes on in, the one to say first where there is room for one. */
export function useToolsNow(projectId: string, tools: readonly Tool[]): readonly ToolNow[] {
  const browser = useBrowserActivity(projectId)
  const running = terminalActivity.use(projectId)
  const now: ToolNow[] = []
  if (browser && tools.includes('browser')) {
    const is = browser.needs.length ? 'needs' : browser.acting.length ? 'acting' : 'others'
    const who = is === 'needs' ? browser.needs[0]?.agent : browser.acting[0]
    now.push({ tool: 'browser', is, who, badge: text.browser.badge[is], label: text.browser.badgeLabel[is] })
  }
  if (running && tools.includes('terminal')) {
    now.push({
      tool: 'terminal',
      is: 'acting',
      who: running.running[0],
      badge: text.terminal.badge,
      label: text.terminal.badgeLabel,
    })
  }
  // What only somebody else's agent does waits behind what this person's own do.
  return now.sort((a, b) => Number(a.is === 'others') - Number(b.is === 'others'))
}

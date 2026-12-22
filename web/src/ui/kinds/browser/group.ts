/** An agent's tabs stand together under its name, like a group of tabs in any browser. */
import { Bot, CircleAlert, Hand, type LucideIcon, MousePointerClick, Pause } from 'lucide-react'
import type { DeskAgent } from './Cards'
import type { Tab } from './TabIcon'

export type Standing = 'human' | 'paused' | 'waiting' | 'acting' | 'idle'

export const standingOf = (a: DeskAgent): Standing =>
  a.state === 'human'
    ? 'human'
    : a.state === 'paused'
      ? 'paused'
      : a.help || a.approvals.length
        ? 'waiting'
        : a.acting
          ? 'acting'
          : 'idle'

export const standingIcon: { readonly [S in Standing]: LucideIcon } = {
  human: Hand,
  paused: Pause,
  waiting: CircleAlert,
  acting: MousePointerClick,
  idle: Bot,
}

/** Colors, as numbered in browser.css. */
const hues = 5
export type Group = { readonly agent: DeskAgent; readonly hue: number; readonly tabs: readonly Tab[] }

/** The agents' groups first, then the person's own tabs. */
export function groupsOf(row: readonly Tab[], agents: readonly DeskAgent[]) {
  const groups = agents
    .map((agent, i): Group => ({ agent, hue: i % hues, tabs: row.filter((x) => x.lane === agent.agentId) }))
    .filter((g) => g.tabs.length)
  return { groups, own: row.filter((x) => x.lane === null) }
}

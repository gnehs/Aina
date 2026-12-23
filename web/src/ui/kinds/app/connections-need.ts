/** What the bar above an app asks of the person looking at it, about its connections. */
import type { Connections } from './store'

export function needOf(connections: Connections | null, owner: boolean) {
  const list = connections?.connections ?? []
  if (owner && list.some((c) => !c.agreed)) return { agree: true as const }
  const missing = list.find((c) => c.agreed && c.yourKey !== null && c.yourKey !== 'set')
  return missing ? { agree: false as const, name: missing.name } : null
}

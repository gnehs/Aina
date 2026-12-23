/** Which kinds this Aina can run. A new one of a kind that is switched off would open to nothing but a refusal. */
import { useSyncExternalStore } from 'react'
import { NODE_KINDS, type NodeKind } from '../domain'

let kinds: readonly NodeKind[] = NODE_KINDS
const listeners = new Set<() => void>()

export function offer(kind: NodeKind, offered: boolean) {
  if (kinds.includes(kind) === offered) return
  kinds = NODE_KINDS.filter((k) => (k === kind ? offered : kinds.includes(k)))
  for (const l of listeners) l()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const useOfferedKinds = () => useSyncExternalStore(subscribe, () => kinds)

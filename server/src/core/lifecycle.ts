export const lifecycles = ['draft', 'active', 'retired'] as const
export type ProjectLifecycle = (typeof lifecycles)[number]

/** Every allowed lifecycle move, spec §3. A move that is not listed does not exist. */
const lifecycleTransitions: Record<ProjectLifecycle, readonly ProjectLifecycle[]> = {
  draft: ['active', 'retired'],
  active: ['retired'],
  retired: ['active'],
}

export function canTransition(from: ProjectLifecycle, to: ProjectLifecycle): boolean {
  return lifecycleTransitions[from].includes(to)
}

/** Retired projects stay readable, searchable and exportable, but take no content writes. */
export function writable(lifecycle: ProjectLifecycle): boolean {
  return lifecycle !== 'retired'
}

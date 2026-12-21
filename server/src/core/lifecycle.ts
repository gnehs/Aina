export const lifecycles = ['draft', 'active', 'retired'] as const
export type ProjectLifecycle = (typeof lifecycles)[number]

/** notes: each account's notes area. It cannot be retired, deleted, or shared as a whole. */
export type ProjectFlavor = 'normal' | 'notes'

/** Every allowed lifecycle move, spec §3. A move that is not listed does not exist. */
export const lifecycleTransitions: Record<ProjectFlavor, Record<ProjectLifecycle, readonly ProjectLifecycle[]>> = {
  normal: { draft: ['active', 'retired'], active: ['retired'], retired: ['active'] },
  notes: { draft: [], active: [], retired: [] },
}

export function canTransition(flavor: ProjectFlavor, from: ProjectLifecycle, to: ProjectLifecycle): boolean {
  return lifecycleTransitions[flavor][from].includes(to)
}

/** Retired projects stay readable, searchable and exportable, but take no content writes. */
export function writable(lifecycle: ProjectLifecycle): boolean {
  return lifecycle !== 'retired'
}

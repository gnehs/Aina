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

const spaced = (name: string) => name.trim().replace(/\s+/g, ' ')
/** Whether somebody typed a project's name. Spaces and line breaks do not count: a pasted one has them anywhere. */
export const isNameOf = (typed: string, name: string): boolean => spaced(typed) === spaced(name)

/** Archiving stops a project's apps (spec §3): nothing serves one unless this says so. */
export function appsRun(lifecycle: ProjectLifecycle): boolean {
  return lifecycle !== 'retired'
}

/** Retired projects stay readable, searchable and exportable, but take no content writes. */
export function writable(lifecycle: ProjectLifecycle): boolean {
  return lifecycle !== 'retired'
}

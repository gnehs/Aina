/** The writes to the list of projects and sections, as what each does to the list, and the ids sections go by. */
import type { Output } from '../api/contract'
import type { Project, ProjectId, Section, SectionId } from '../domain'

export type Listing = { readonly projects: readonly Project[]; readonly sections: readonly Section[] }
export type ListWrite = (list: Listing) => Listing

const inSection = (project: Project) => project.sectionId ?? null

/** As `projects.move` does it: right after `afterId`, first of all for null; `sectionId` left out stays. */
export const moved =
  (id: ProjectId, afterId: ProjectId | null, sectionId?: SectionId | null): ListWrite =>
  (list) => {
    const found = list.projects.find((p) => p.id === id)
    if (!found) return list
    const moving = sectionId === undefined ? found : { ...found, sectionId }
    if (id === afterId) return { ...list, projects: list.projects.map((p) => (p === found ? moving : p)) }
    const rest = list.projects.filter((p) => p !== found)
    return { ...list, projects: rest.toSpliced(rest.findIndex((p) => p.id === afterId) + 1, 0, moving) }
  }

/**
 * What a project goes after to be in front of `before` in `section`, or at the end of it for null. In a section
 * with nothing else in it, it keeps its place.
 */
export function placeIn(
  projects: readonly Project[],
  id: ProjectId,
  members: readonly ProjectId[],
  before: ProjectId | null,
): ProjectId | null {
  const rest = projects.map((p) => p.id).filter((p) => p !== id)
  if (before !== null) return rest[rest.indexOf(before) - 1] ?? null
  const last = members.filter((p) => p !== id).at(-1)
  if (last) return last
  return projects[projects.findIndex((p) => p.id === id) - 1]?.id ?? null
}

/** `placeIn` for the end of a section; for null, the end of those that are in none and of the same kind. */
export function endOf(projects: readonly Project[], id: ProjectId, sectionId: SectionId | null): ProjectId | null {
  const moving = projects.find((p) => p.id === id)
  const there = projects.filter(
    (p) => inSection(p) === sectionId && (sectionId !== null || (p.role === 'owner') === (moving?.role === 'owner')),
  )
  return placeIn(
    projects,
    id,
    there.map((p) => p.id),
    null,
  )
}

/** After `afterId`, first of all for null. */
const after = <T extends Section>(sections: readonly T[], section: T, afterId: SectionId | null) =>
  sections.toSpliced(sections.findIndex((s) => s.id === afterId) + 1, 0, section)

export const created =
  (section: Section, afterId: SectionId | null, projectIds: readonly ProjectId[]): ListWrite =>
  (list) => ({
    sections: list.sections.some((s) => s.id === section.id) ? list.sections : after(list.sections, section, afterId),
    projects: list.projects.map((p) => (projectIds.includes(p.id) ? { ...p, sectionId: section.id } : p)),
  })

export const renamed =
  (id: SectionId, name: string): ListWrite =>
  (list) => ({ ...list, sections: list.sections.map((s) => (s.id === id ? { ...s, name } : s)) })

export const reordered =
  (id: SectionId, afterId: SectionId | null): ListWrite =>
  (list) => {
    const moving = list.sections.find((s) => s.id === id)
    if (!moving || id === afterId) return list
    return {
      ...list,
      sections: after(
        list.sections.filter((s) => s !== moving),
        moving,
        afterId,
      ),
    }
  }

export const removed =
  (id: SectionId): ListWrite =>
  (list) => ({
    sections: list.sections.filter((s) => s.id !== id),
    projects: list.projects.map((p) => (p.sectionId === id ? { ...p, sectionId: null } : p)),
  })

/**
 * The screen knows a section by one id for as long as the page is open: a new one before the server has named
 * it, and a deleted one that is brought back under another. So what is being typed in it, and whether it is
 * folded, stay with it.
 */
export function sectionIds() {
  const server = new Map<string, SectionId>()
  const client = new Map<string, SectionId>()
  let drafts = 0
  const toClient = (id: SectionId) => client.get(id) ?? id
  return {
    draft: () => `tmp-${++drafts}` as SectionId,
    /** false for a new one the server has not named: nothing can be asked about it yet. */
    made: (id: SectionId) => server.has(id) || !id.startsWith('tmp-'),
    toServer: (id: SectionId): SectionId => server.get(id) ?? id,
    link(id: SectionId, real: SectionId) {
      client.delete(server.get(id) ?? id)
      server.set(id, real)
      client.set(real, id)
    },
    shown: ({ projects, sections = [] }: Output<'projects.list'>): Listing => ({
      sections: sections.map((s) => ({ ...s, id: toClient(s.id) })),
      projects: projects.map((p) => (p.sectionId ? { ...p, sectionId: toClient(p.sectionId) } : p)),
    }),
    forget() {
      server.clear()
      client.clear()
    },
  }
}

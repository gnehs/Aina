/**
 * The addresses of a project's settings (docs/decisions/70-project-settings.md). The dialog lies over the
 * workspace, like the account's: what is under it keeps its own place. The router is in the first chunk,
 * so this brings nothing with it.
 */
import type { ProjectId } from '../domain'

export const projectSections = ['general', 'members', 'links', 'passwords'] as const
export type ProjectSection = (typeof projectSections)[number]
export type ProjectSettingsAt = { readonly projectId: ProjectId; readonly section: ProjectSection }

/** What follows `/p/<project>/`. The password manager keeps the address it had as a page of its own. */
const tails: Record<ProjectSection, string> = {
  general: 'settings',
  members: 'settings/members',
  links: 'settings/links',
  passwords: 'passwords',
}

export const projectSettingsPath = ({ projectId, section }: ProjectSettingsAt) =>
  `/p/${encodeURIComponent(projectId)}/${tails[section]}`

export function projectSettingsOfPath(path: string): ProjectSettingsAt | null {
  const [top, id, ...rest] = path.split('/').filter(Boolean)
  if (top !== 'p' || !id) return null
  const section = projectSections.find((s) => tails[s] === rest.join('/'))
  return section ? { projectId: decodeURIComponent(id) as ProjectId, section } : null
}

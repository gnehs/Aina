import { can, type Project } from '../../domain'
import { type ProjectSection, projectSections } from '../../state/projectSettings'

/** The sections this person has. Everyone sees who is in a project and says what their own agents may do. */
export const sectionsFor = (project: Project): readonly ProjectSection[] =>
  projectSections.filter((s) =>
    s === 'links' ? can(project, 'owner') : s === 'passwords' ? can(project, 'develop') : true,
  )

/** An address for a section that is not theirs shows the first one. */
export const shownSection = (project: Project, asked: ProjectSection): ProjectSection =>
  sectionsFor(project).includes(asked) ? asked : 'general'

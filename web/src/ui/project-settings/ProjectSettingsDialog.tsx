import '../../styles/project-settings.css'
import { AinaIcon, Loading } from '@aina/ui'
import { type ReactNode, useEffect, useState } from 'react'
import type { Project } from '../../domain'
import type { ProjectSection } from '../../state/projectSettings'
import {
  closeSettings,
  enterProjectSettings,
  openProjectSettings,
  useProjectSettings,
  useSettingsListed,
} from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { type Chunk, chunk, OnDemand } from '../OnDemand'
import { SectionDialog } from '../settings/SectionDialog'
import { sectionsFor, shownSection } from './sections'

type Of = Chunk<{ project: Project }>
const pages: Record<ProjectSection, { icon: ReactNode; label: string; of: Of }> = {
  general: {
    icon: <AinaIcon name="settings" />,
    label: text.settings.section.general,
    of: chunk(() => import('./General')),
  },
  members: {
    icon: <AinaIcon name="users-group-rounded" />,
    label: text.projectSettings.members,
    of: chunk(() => import('./Members')),
  },
  links: {
    icon: <AinaIcon name="link" />,
    label: text.links.title,
    of: chunk(() => import('../share/links').then((m) => ({ default: m.ProjectLinks }))),
  },
  passwords: {
    icon: <AinaIcon name="lock-keyhole" />,
    label: text.secrets.title,
    of: chunk(() => import('../passwords/PasswordManager').then((m) => ({ default: m.ProjectPasswords }))),
  },
}

/** What is set about one project, in one dialog (docs/decisions/70-project-settings.md). */
export default function ProjectSettingsDialog() {
  const at = useProjectSettings()
  const listed = useSettingsListed()
  const projects = useWorkspace((s) => s.projects)
  const project = projects.find((p) => p.id === at?.projectId)
  const section = at && project ? shownSection(project, at.section) : null

  // What stays on screen while the dialog fades out.
  const [last, setLast] = useState(project && section ? { project, section, listed } : null)
  useEffect(() => {
    if (project && section) setLast({ project, section, listed })
  }, [project, section, listed])

  useEffect(() => {
    if (!at) return
    // Deleted, left, taken away from this person, or never theirs: the page under it says what is there.
    if (!project) closeSettings()
    // Not theirs to see: the address says where they are.
    else if (section !== at.section) openProjectSettings({ projectId: project.id, section: 'general' })
  }, [at, project, section])

  const now = project && section ? { project, section, listed } : last
  if (!now) return null
  const { id: projectId } = now.project
  return (
    <SectionDialog
      heading={<span className="project-title">{text.projectSettings.title(now.project.name)}</span>}
      open={section !== null}
      current={now.section}
      listed={now.listed}
      onSelect={(to) => openProjectSettings({ projectId, section: to })}
      onEnter={(to) => enterProjectSettings({ projectId, section: to })}
      groups={[
        {
          id: 'project',
          sections: sectionsFor(now.project).map((id) => ({
            id,
            icon: pages[id].icon,
            label: pages[id].label,
            content: (
              <OnDemand
                key={projectId}
                of={pages[id].of}
                props={{ project: now.project }}
                fallback={<Loading of="list">{text.main.loading}</Loading>}
              />
            ),
          })),
        },
      ]}
    />
  )
}

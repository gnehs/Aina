import type { ReactNode } from 'react'
import type { ProjectId } from '../../domain'
import { projectSettingsPath } from '../../state/projectSettings'
import { openProjectSettings } from '../../state/router'

/** To the project's password manager, which lies over the page: what is being filled in there stays. */
export function PasswordsLink({ projectId, children }: { projectId: ProjectId; children: ReactNode }) {
  const at = { projectId, section: 'passwords' } as const
  return (
    <a
      className="passwords-link"
      href={projectSettingsPath(at)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        e.preventDefault()
        openProjectSettings(at)
      }}
    >
      {children}
    </a>
  )
}

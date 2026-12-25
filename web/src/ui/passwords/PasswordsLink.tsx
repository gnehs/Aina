import type { ReactNode } from 'react'
import type { ProjectId } from '../../domain'
import { hrefOf, navigate, passwordsRoute } from '../../state/router'

export function PasswordsLink({ projectId, children }: { projectId: ProjectId; children: ReactNode }) {
  const route = passwordsRoute(projectId)
  return (
    <a
      className="passwords-link"
      href={hrefOf(route)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        e.preventDefault()
        navigate(route)
      }}
    >
      {children}
    </a>
  )
}

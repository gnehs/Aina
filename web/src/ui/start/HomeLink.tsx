import type { ComponentProps } from 'react'
import type { HomePage } from '../../state/home'
import { hrefOf, navigate, type Route } from '../../state/router'

export function HomeLink({ page, ...link }: { page: HomePage } & ComponentProps<'a'>) {
  const to: Route = { name: 'node', projectId: page.projectId, nodeId: page.nodeId }
  return (
    <a
      {...link}
      href={hrefOf(to)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        e.preventDefault()
        navigate(to)
      }}
    />
  )
}

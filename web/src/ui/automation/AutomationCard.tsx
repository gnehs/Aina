import { ChevronRight, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import { can, isReadOnly, type Project } from '../../domain'
import { automationRoute, hrefOf, navigate } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'

/** The way from a project's page to its automations. A project without any does not mention them. */
export function AutomationCard({ project }: { project: Project }) {
  const revision = useWorkspace((s) => s.revision)
  const [summary, setSummary] = useState<string | null>(null)
  const may = can(project, 'develop') && !isReadOnly(project)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision means something was written
  useEffect(() => {
    if (!may) return setSummary(null)
    let live = true
    api.call('automation.list', { projectId: project.id }).then(
      ({ triggers }) => {
        const stuck = triggers.filter((t) => t.standing !== null || t.lastRun?.state === 'failed').length
        if (live) setSummary(triggers.length ? text.automation.card(triggers.length, stuck) : null)
      },
      () => live && setSummary(null),
    )
    return () => {
      live = false
    }
  }, [project.id, revision, may])

  if (summary === null) return null
  const route = automationRoute(project.id)
  return (
    <section className="block" aria-labelledby="sec-automation">
      <h2 id="sec-automation" className="block-title">
        {text.automation.title}
      </h2>
      <a
        className="node-card files-card"
        href={hrefOf(route)}
        onClick={(e) => {
          e.preventDefault()
          navigate(route)
        }}
      >
        <Zap size={20} strokeWidth={1.75} aria-hidden="true" />
        <span className="files-card-text">
          <span className="node-card-name">{summary}</span>
        </span>
        <ChevronRight className="files-card-go" size={16} strokeWidth={1.75} aria-hidden="true" />
      </a>
    </section>
  )
}

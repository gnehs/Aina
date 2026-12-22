import { ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Project } from '../../domain'
import { filesRoute, hrefOf, navigate } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { fileSize } from '../format'
import { FileIcon } from './fileIcon'

/** The way from a project's page to its files, with how many there are. */
export function FilesCard({ project }: { project: Project }) {
  const revision = useWorkspace((s) => s.revision)
  const [summary, setSummary] = useState('')
  const route = filesRoute(project.id)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision means something was written
  useEffect(() => {
    let live = true
    api.call('files.list', { projectId: project.id, limit: 1 }).then(
      (r) => live && !r.unchanged && setSummary(text.files.summary(r.total, fileSize(r.usage.usedBytes))),
      () => live && setSummary(''),
    )
    return () => {
      live = false
    }
  }, [project.id, revision])

  return (
    <section className="block" aria-labelledby="sec-files">
      <h2 id="sec-files" className="block-title">
        {text.files.title}
      </h2>
      <a
        className="node-card files-card"
        href={hrefOf(route)}
        aria-label={text.files.openFor(project.name)}
        onClick={(e) => {
          e.preventDefault()
          navigate(route)
        }}
      >
        <FileIcon family="folder" size={20} />
        <span className="files-card-text">
          <span className="node-card-name">{summary || ' '}</span>
          <span className="node-card-meta">{text.files.cardHint}</span>
        </span>
        <ChevronRight className="files-card-go" size={16} strokeWidth={1.75} aria-hidden="true" />
      </a>
    </section>
  )
}

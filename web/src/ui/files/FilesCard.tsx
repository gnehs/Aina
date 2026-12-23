import { ChevronRight } from 'lucide-react'
import { type DragEvent, useEffect, useState } from 'react'
import { api } from '../../api/client'
import { isReadOnly, type Project } from '../../domain'
import { notify } from '../../state/feedback'
import { filesRoute, hrefOf, navigate } from '../../state/router'
import { addUploads } from '../../state/uploads'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { dataAttrs } from '../dom'
import { fileSize } from '../format'
import { carriesFiles, readDrop } from './drop'
import { FileIcon } from './fileIcon'

/** The way from a project's page to its files, with how many there are. */
export function FilesCard({ project }: { project: Project }) {
  const revision = useWorkspace((s) => s.revision)
  const [summary, setSummary] = useState('')
  const [over, setOver] = useState(false)
  const readOnly = isReadOnly(project)
  const route = filesRoute(project.id)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision means something was written
  useEffect(() => {
    let live = true
    api.call('files.list', { projectId: project.id, limit: 1 }).then(
      (r) => live && !r.unchanged && setSummary(text.files.summary(r.total, fileSize(r.usage?.usedBytes ?? 0))),
      () => live && setSummary(''),
    )
    return () => {
      live = false
    }
  }, [project.id, revision])

  const onDragOver = (e: DragEvent) => {
    if (readOnly || !carriesFiles(e.nativeEvent)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setOver(true)
  }
  const onDrop = (e: DragEvent) => {
    if (readOnly || !carriesFiles(e.nativeEvent)) return
    e.preventDefault()
    setOver(false)
    void readDrop(e.dataTransfer, '').then((picked) => {
      if (picked.length) addUploads(project.id, picked)
      else notify(text.files.upload.nothing)
    })
  }

  return (
    <section className="block" aria-labelledby="sec-files">
      <h2 id="sec-files" className="block-title">
        {text.files.title}
      </h2>
      <a
        className="node-card files-card"
        href={hrefOf(route)}
        aria-label={text.files.openFor(project.name)}
        {...dataAttrs({ 'data-drop': over })}
        onDragOver={onDragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
        }}
        onDrop={onDrop}
        onClick={(e) => {
          e.preventDefault()
          navigate(route)
        }}
      >
        <FileIcon family="folder" size={20} />
        <span className="files-card-text">
          <span className="node-card-name">{summary || ' '}</span>
          <span className="node-card-meta">{readOnly ? text.files.cardHintReadOnly : text.files.cardHint}</span>
        </span>
        <ChevronRight className="files-card-go" size={16} strokeWidth={1.75} aria-hidden="true" />
      </a>
    </section>
  )
}

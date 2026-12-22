import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { Project, TreeNode } from '../../domain'
import { reportFailure } from '../../state/feedback'
import { filesRoute, navigate } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { reveal } from '../files/reveal'
import { fileKey } from '../files/rows'
import { LostList } from './LostList'

type Source = Output<'import.source'>['source']

/** For a node made from a file: the file it came from, and what did not come along. */
export function ImportSource({ node, project }: { node: TreeNode; project: Project }) {
  const revision = useWorkspace((s) => s.revision)
  const [source, setSource] = useState<Source>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision means the original may be gone
  useEffect(() => {
    if (node.pending) return
    const abort = new AbortController()
    api.call('import.source', { projectId: project.id, nodeId: node.id }, { signal: abort.signal }).then(
      (r) => !abort.signal.aborted && setSource(r.source),
      // Nothing to show is the only harm.
      () => undefined,
    )
    return () => abort.abort()
  }, [project.id, node.id, revision])

  if (!source) return null
  const t = text.imports

  const open = async () => {
    try {
      const { file } = await api.call('files.get', { projectId: project.id, fileId: source.fileId })
      navigate(filesRoute(project.id, file.folder))
      reveal({ projectId: project.id, key: fileKey(source.fileId) })
    } catch (error) {
      reportFailure(error)
    }
  }

  return (
    <div className="details-field import-source">
      <dt>{t.source}</dt>
      <dd>
        {source.kept ? (
          <button type="button" className="link-button" aria-label={t.openSource(source.name)} onClick={open}>
            {source.name}
          </button>
        ) : (
          <>
            <span>{source.name}</span>
            <span className="import-muted">{t.sourceGone}</span>
          </>
        )}
        {source.lost.length ? (
          <details>
            <summary>{t.lostKept(source.lost.length)}</summary>
            <LostList lost={source.lost} />
          </details>
        ) : null}
      </dd>
    </div>
  )
}

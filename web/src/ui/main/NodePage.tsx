import { Suspense } from 'react'
import { isNodeKind, isReadOnly, type Project, type TreeNode } from '../../domain'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { InlineRename } from '../InlineRename'
import { fillsMain, kindViews } from '../kinds/registry'

export function NodePage({ node, project }: { node: TreeNode; project: Project }) {
  const renaming = useWorkspace((s) => s.renaming)
  const readOnly = isReadOnly(project)
  const editing = renaming?.id === node.id && renaming.where === 'title'
  const View = isNodeKind(node.kind) ? kindViews[node.kind] : null

  if (View && fillsMain(node.kind)) {
    return (
      <article className="page-fill" aria-labelledby="page-title">
        <h1 id="page-title" className="visually-hidden">
          {node.title}
        </h1>
        <Suspense fallback={<p className="page-fill-loading muted">{text.main.loading}</p>}>
          <View />
        </Suspense>
      </article>
    )
  }

  return (
    <article className="page" aria-labelledby="page-title">
      {editing ? (
        <InlineRename
          className="page-title-input"
          initial={node.title}
          onCommit={(v) => {
            workspace.stopRename()
            void workspace.rename(node.id, v)
          }}
          onCancel={() => workspace.stopRename()}
        />
      ) : (
        <h1 id="page-title" className="page-title">
          {readOnly ? (
            node.title
          ) : (
            <button
              type="button"
              className="title-button"
              aria-description={text.nodeMenu.rename}
              onClick={() => workspace.startRename(node.id, 'title')}
            >
              {node.title}
            </button>
          )}
        </h1>
      )}
      {View ? (
        <Suspense fallback={<p className="muted">{text.main.loading}</p>}>
          <View />
        </Suspense>
      ) : null}
    </article>
  )
}

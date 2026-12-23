import { isNodeKind, isReadOnly, type Project, type TreeNode } from '../../domain'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { InlineRename } from '../InlineRename'
import { fillsMain, kindViews } from '../kinds/registry'
import { OnDemand } from '../OnDemand'
import { Waiting } from '../parts'
import { writeIn } from './writing'

export function NodePage({ node, project }: { node: TreeNode; project: Project }) {
  const renaming = useWorkspace((s) => s.renaming)
  const readOnly = isReadOnly(project)
  const editing = renaming?.id === node.id && renaming.where === 'title'
  const view = isNodeKind(node.kind) ? kindViews[node.kind] : null

  if (view && fillsMain(node.kind)) {
    return (
      <article className="page-fill" aria-labelledby="page-title">
        <h1 id="page-title" className="visually-hidden">
          {node.title}
        </h1>
        <OnDemand
          key={node.kind}
          of={view}
          fallback={
            <div className="page-fill-waiting">
              <Waiting count={8} />
            </div>
          }
        />
      </article>
    )
  }

  return (
    <article className="page" data-kind={node.kind} aria-labelledby="page-title">
      {editing ? (
        <InlineRename
          className="page-title-input"
          initial={node.title}
          onCommit={(v) => {
            workspace.stopRename()
            void workspace.rename(node.id, v)
          }}
          onCancel={() => workspace.stopRename()}
          onEnter={renaming.isNew ? () => writeIn(node.id) : undefined}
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
      {view ? <OnDemand key={node.kind} of={view} fallback={<Waiting of="text" count={5} />} /> : null}
    </article>
  )
}

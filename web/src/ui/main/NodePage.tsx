import { Suspense } from 'react'
import { canSeeHistory, isNodeKind, isReadOnly, type Project, type TreeNode } from '../../domain'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { InlineRename } from '../InlineRename'
import { iconOfKind, NodeIcon } from '../icons'
import { kindViews } from '../kinds/registry'
import { emojiPicker } from '../overlays'
import { AgentVisibility } from '../share/AgentVisibility'
import { RecentChanges } from './RecentChanges'

export function NodePage({ node, project }: { node: TreeNode; project: Project }) {
  const renaming = useWorkspace((s) => s.renaming)
  const readOnly = isReadOnly(project)
  const editing = renaming?.id === node.id && renaming.where === 'title'
  const KindIcon = iconOfKind(node.kind)
  const View = isNodeKind(node.kind) ? kindViews[node.kind] : null

  return (
    <article className="page" aria-labelledby="page-title">
      <div className="page-head">
        <button
          type="button"
          className="page-emoji"
          aria-label={text.nodeMenu.changeIcon}
          disabled={readOnly || node.pending}
          onClick={(e) => void emojiPicker.open({ payload: { id: node.id }, anchor: e.currentTarget })}
        >
          <NodeIcon kind={node.kind} icon={node.icon} size={30} />
        </button>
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
        <p className="page-meta">
          <span className="kind-chip">
            <KindIcon size={14} strokeWidth={1.75} aria-hidden="true" />
            {isNodeKind(node.kind) ? text.kindName[node.kind] : text.unknownKind}
          </span>
          <AgentVisibility node={node} project={project} />
        </p>
      </div>
      {View ? (
        <Suspense fallback={<p className="muted">{text.main.loading}</p>}>
          <View />
        </Suspense>
      ) : null}
      {canSeeHistory(project) ? <RecentChanges project={project} nodeId={node.id} /> : null}
    </article>
  )
}

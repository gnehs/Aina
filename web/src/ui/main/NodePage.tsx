import { Loading } from '@aina/ui'
import { isNodeKind, isReadOnly, nodeKey, type Project, type TreeNode } from '../../domain'
import { text } from '../../text'
import { fillsMain, kindViews, rowPage } from '../kinds/registry'
import { OnDemand } from '../OnDemand'
import { PageTitle } from './PageTitle'
import { writeIn } from './writing'

export function NodePage({ node, project }: { node: TreeNode; project: Project }) {
  const readOnly = isReadOnly(project)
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
              <Loading of="list" count={8}>
                {text.main.loading}
              </Loading>
            </div>
          }
        />
      </article>
    )
  }

  return (
    <article className="page" data-kind={node.kind} aria-labelledby="page-title">
      <PageTitle
        rowKey={nodeKey(node.id)}
        name={node.title}
        canRename={!readOnly}
        onEnterNew={() => writeIn(node.id)}
      />
      {node.row && node.parentId ? (
        <OnDemand
          key={node.row.id}
          of={rowPage}
          fallback={null}
          props={{ projectId: node.projectId, databaseId: node.parentId, ...node.row }}
        />
      ) : null}
      {view ? (
        <OnDemand
          key={node.kind}
          of={view}
          fallback={
            <Loading of="text" count={5}>
              {text.main.loading}
            </Loading>
          }
        />
      ) : null}
    </article>
  )
}

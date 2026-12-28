/** Which rows of the database on screen have a document, and the ways to one. The tree says which. */
import { createContext, type ReactNode, type RefObject, useContext, useMemo, useState } from 'react'
import type { NodeId, ProjectId, RestorePointId } from '../../../domain'
import { hrefOf, navigate } from '../../../state/router'
import { useWorkspace, workspace } from '../../../state/workspace'
import { text } from '../../../text'
import { iconOfKind } from '../../icons'
import type { OpenEditor } from './editing'
import type { TableLook } from './look'

const t = text.database.row

type Bodies = {
  readonly projectId: ProjectId
  readonly nodeId: NodeId
  readonly docs: ReadonlyMap<string, NodeId>
}
const RowDocsContext = createContext<Bodies | null>(null)

export function RowDocs({
  projectId,
  nodeId,
  at,
  children,
}: {
  projectId: ProjectId
  nodeId: NodeId
  at: RestorePointId | null
  children: ReactNode
}) {
  const nodes = useWorkspace((s) => {
    const tree = s.trees[projectId]
    return tree?.status === 'ready' ? tree.nodes : undefined
  })
  const value = useMemo(() => {
    // A restore point shows no documents of rows.
    const own = at ? [] : (nodes ?? [])
    const docs = new Map(own.flatMap((n) => (n.row && n.parentId === nodeId ? [[n.row.id, n.id] as const] : [])))
    return { projectId, nodeId, docs }
  }, [projectId, nodeId, at, nodes])
  return <RowDocsContext.Provider value={value}>{children}</RowDocsContext.Provider>
}

/** Beside a row's name, where it has a document. `opens`: it is also the way there, where a press on the name is not. */
export function BodyMark({ rowId, opens = false }: { rowId: string; opens?: boolean }) {
  const database = useContext(RowDocsContext)
  const docId = database?.docs.get(rowId)
  if (!database || !docId) return null
  const Icon = iconOfKind('doc')
  if (opens) {
    const route = { name: 'node', projectId: database.projectId, nodeId: docId } as const
    return (
      // A link, which the table leaves alone. The row's menu is the way by keyboard.
      <a
        className="db-open db-body-mark"
        href={hrefOf(route)}
        tabIndex={-1}
        aria-label={t.openBody}
        title={t.openBody}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return
          e.preventDefault()
          navigate(route)
        }}
      >
        <Icon size={14} />
      </a>
    )
  }
  return (
    <span className="db-body-mark" role="img" aria-label={t.hasBody} title={t.hasBody}>
      <Icon size={14} />
    </span>
  )
}

/** The button of a row's window that opens its document, or makes one. `leave` puts the window away. */
export function useBodyButton(
  rowId: string | undefined,
  {
    look,
    editable,
    editor,
    leave,
  }: { look: TableLook; editable: boolean; editor: RefObject<OpenEditor | null>; leave: () => void },
) {
  const database = useContext(RowDocsContext)
  const [busy, setBusy] = useState(false)
  if (!database || !rowId) return undefined
  const { projectId, nodeId, docs } = database
  const go = (docId: NodeId) => {
    editor.current?.close()
    leave()
    navigate({ name: 'node', projectId, nodeId: docId })
  }
  const docId = docs.get(rowId)
  if (docId) return { label: t.openBody, busy, open: () => go(docId) }
  if (!editable) return undefined
  const add = async () => {
    setBusy(true)
    editor.current?.close()
    // A row just made, or a cell just typed, has to be at the server first.
    await look.session.save()
    const made = await workspace.addRowDoc(projectId, nodeId, rowId)
    setBusy(false)
    if (made) go(made)
  }
  return { label: t.addBody, busy, open: () => void add() }
}

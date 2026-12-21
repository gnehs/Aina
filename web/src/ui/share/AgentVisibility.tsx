import '../../styles/sharing.css'
import { Eye, EyeOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import { isReadOnly, type Project, type TreeNode } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { loadTree, useWorkspace } from '../../state/workspace'
import { text } from '../../text'

/**
 * Whether agents can see this node, and the switch for it. Hiding covers everything under the node too,
 * so a node under a hidden one shows as hidden even before it is marked itself.
 */
export function AgentVisibility({ node, project }: { node: TreeNode; project: Project }) {
  const revision = useWorkspace((s) => s.revision)
  const [state, setState] = useState<{ own: boolean; inherited: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    void revision
    api.call('projects.get', { projectId: project.id }).then(
      (r) => {
        if (!live) return
        const byId = new Map(r.tree.map((n) => [n.id, n]))
        let inherited = false
        for (let p = byId.get(node.id)?.parentId; p; p = byId.get(p)?.parentId) {
          if (byId.get(p)?.agentHidden) inherited = true
        }
        setState({ own: byId.get(node.id)?.agentHidden ?? false, inherited })
      },
      () => live && setState(null),
    )
    return () => {
      live = false
    }
  }, [project.id, node.id, revision])

  if (state === null || node.pending) return null
  const hidden = state.own || state.inherited
  const toggle = async () => {
    setBusy(true)
    try {
      const { basis } = await api.call('projects.get', { projectId: project.id })
      await api.call('tree.set_agent_hidden', { projectId: project.id, basis, nodeId: node.id, hidden: !state.own })
      setState({ ...state, own: !state.own })
      notify(state.own ? text.agentHidden.shownDone(node.title) : text.agentHidden.hiddenDone(node.title), {
        type: 'success',
      })
      await loadTree(project.id)
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const Icon = hidden ? EyeOff : Eye
  return (
    <>
      <span className="agent-chip" data-hidden={hidden || undefined}>
        <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
        {hidden ? text.agentHidden.hidden : text.agentHidden.visible}
      </span>
      {isReadOnly(project) || state.inherited ? null : (
        <button
          type="button"
          className="button ghost small"
          aria-pressed={state.own}
          disabled={busy}
          onClick={() => void toggle()}
        >
          {state.own ? text.agentHidden.show : text.agentHidden.hide}
        </button>
      )}
    </>
  )
}

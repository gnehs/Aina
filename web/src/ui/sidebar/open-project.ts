import { nodeKey, type ProjectId } from '../../domain'
import { getRoute, navigate } from '../../state/router'
import { getWorkspace, workspace } from '../../state/workspace'
import { setPanel } from '../overlays'
import { soleApp } from './rows'

export function soleAppOf(projectId: ProjectId) {
  const { projects, trees, renaming } = getWorkspace()
  const project = projects.find((p) => p.id === projectId)
  return project ? soleApp(project, trees[projectId], renaming) : null
}

let asked = 0

/** How long a press waits for a tree before going to the project's page, which says it is loading. */
const PATIENCE_MS = 300

/**
 * Where pressing a project's row goes: the app it stands for, or else its own page. For a tree not read yet
 * it waits a moment, so that a quick one goes straight to the app; a slow one goes to the project's address
 * and is corrected to the app when the tree is in.
 */
export function openProject(projectId: ProjectId) {
  const ask = ++asked
  const toApp = (replace: boolean) => {
    const app = soleAppOf(projectId)
    if (app) navigate({ name: 'node', projectId, nodeId: app.id }, { replace })
    return !!app
  }
  const go = () => {
    if (!toApp(false)) navigate({ name: 'project', projectId })
    setPanel('drawer', false)
  }
  const before = getWorkspace().trees[projectId]
  if (before?.status === 'ready') return go()

  let at = getRoute()
  let waited = false
  const timer = setTimeout(() => {
    if (ask !== asked || getRoute() !== at) return
    waited = true
    navigate({ name: 'project', projectId })
    setPanel('drawer', false)
    at = getRoute()
  }, PATIENCE_MS)
  // Told in the same turn as the tree arrives, so the project's page is never drawn on the way to the app.
  const stop = workspace.onChange(() => {
    const tree = getWorkspace().trees[projectId]
    if (!tree || tree === before || tree.status === 'loading') return
    stop()
    clearTimeout(timer)
    // Not when the person has gone somewhere else meanwhile.
    if (ask !== asked || getRoute() !== at) return
    if (at.name === 'project' && at.projectId === projectId) {
      toApp(true)
      if (!waited) setPanel('drawer', false)
    } else if (!waited) go()
  })
  void workspace.ensureTree(projectId)
}

/** Opens a project's row. One not read yet may turn out to stand for an app, which keeps its own open state. */
export function unfoldProject(projectId: ProjectId) {
  const key = `p:${projectId}`
  workspace.expand(key)
  const andApp = () => {
    const app = soleAppOf(projectId)
    // Not when it was folded again while its tree was being read.
    if (app && getWorkspace().expanded.includes(key)) workspace.expand(nodeKey(app.id))
  }
  if (getWorkspace().trees[projectId]?.status === 'ready') andApp()
  else void workspace.ensureTree(projectId).then(andApp)
}

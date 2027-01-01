/**
 * Fetching before it is asked for: a node's content while the pointer rests on the way to it, and the code
 * of what is likely to be opened next while nobody is waiting for anything.
 */
import { isNodeKind, type ProjectId, type Tool, type TreeNode } from '../../domain'
import { refreshLibrary } from '../../state/files'
import { getWorkspace, nodeById, workspace } from '../../state/workspace'
import { filesPage } from '../files/page'
import { type Chunk, preload } from '../OnDemand'
import { kindAhead, kindDetails, kindMarks, kindViews, toolViews } from './registry'

type To = Pick<TreeNode, 'id' | 'projectId' | 'kind' | 'pending'>

/** A pointer on its way elsewhere passes a row faster than this. */
const REST_MS = 60
let resting: ReturnType<typeof setTimeout> | undefined

/** Fetches a node's editor and what is in it. Opening it joins what is still on its way. */
export async function fetchAhead({ id, projectId, kind, pending }: To) {
  clearTimeout(resting)
  if (!isNodeKind(kind) || pending) return
  if (kindMarks[kind]) void preload(kindMarks[kind])
  const view = kindViews[kind]
  await preload(view)
  // It may have been deleted from its own menu just now.
  if (view.ready && nodeById(id)) (await kindAhead[kind]?.())?.(projectId, id)
}

/**
 * The pointer is over something that opens `node`. Its editor alone is fetched at once: that is once a visit.
 * A finger is only ever over what it presses, which may be the row's menu.
 */
export function approach(node: To, by: { readonly pointerType: string }) {
  clearTimeout(resting)
  if (by.pointerType === 'touch') return
  if (isNodeKind(node.kind)) void preload(kindViews[node.kind])
  resting = setTimeout(() => void fetchAhead(node), REST_MS)
}
export const passBy = () => clearTimeout(resting)

/** Reads the tree of a project not read yet: it says what pressing its row opens. */
export function fetchProjectAhead(projectId: ProjectId) {
  clearTimeout(resting)
  if (!getWorkspace().trees[projectId]) void workspace.ensureTree(projectId)
}

/** The same once the pointer rests on its row. */
export function approachProject(projectId: ProjectId, by: { readonly pointerType: string }) {
  clearTimeout(resting)
  if (by.pointerType === 'touch') return
  resting = setTimeout(() => fetchProjectAhead(projectId), REST_MS)
}

/** The same for the way to a project's terminal or browser. */
export function approachTool(tool: Tool) {
  clearTimeout(resting)
  resting = setTimeout(() => void preload(toolViews[tool]), REST_MS)
}

/** The same for the way to a project's files. */
export function approachFiles(projectId: ProjectId) {
  clearTimeout(resting)
  resting = setTimeout(() => {
    void preload(filesPage)
    void refreshLibrary(projectId)
  }, REST_MS)
}

type Connection = { readonly saveData?: boolean; readonly effectiveType?: string }
/** Whether what may never be looked at can be downloaded: not on a slow line, or where the person asked to save data. */
function mayFetchMore() {
  const line = (navigator as Navigator & { readonly connection?: Connection }).connection
  return !line?.saveData && !/2g|3g/.test(line?.effectiveType ?? '')
}

const whenIdle = () =>
  new Promise<unknown>((resolve) =>
    'requestIdleCallback' in window ? requestIdleCallback(resolve, { timeout: 4000 }) : setTimeout(resolve, 200),
  )

/** After opening a page, so that its own content comes first. */
const SETTLE_MS = 1500

/** Fetches code one piece at a time in quiet moments: `first`, then the editors of these kinds. */
export function warmUp(first: readonly (() => Promise<void>)[], kinds: readonly string[]): () => void {
  let live = true
  const run = async () => {
    if (!mayFetchMore()) return
    const editors: Chunk[] = (['doc', 'database', 'app'] as const).flatMap((k) =>
      kinds.includes(k) ? [kindViews[k], ...(kindDetails[k] ? [kindDetails[k]] : [])] : [],
    )
    for (const fetch of [...first, ...[filesPage, ...editors].map((of) => () => preload(of))]) {
      await whenIdle()
      if (!live) return
      await fetch()
    }
  }
  const timer = setTimeout(() => void run(), SETTLE_MS)
  return () => {
    live = false
    clearTimeout(timer)
  }
}

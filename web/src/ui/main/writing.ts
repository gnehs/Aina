import type { NodeId } from '../../domain'
import { getRoute } from '../../state/router'

const WAIT_MS = 3000

/** A new page has its name: the caret goes into its text, once the editor is there and unless the person went elsewhere. */
export function writeIn(id: NodeId) {
  const until = performance.now() + WAIT_MS
  const look = () => {
    const route = getRoute()
    const at = document.activeElement
    if (route.name !== 'node' || route.nodeId !== id || performance.now() > until) return
    // The panel under the project's name gives the focus back to its button as it closes.
    if (at && at !== document.body && !at.closest('[role="tree"], .crumb-switch')) return
    // The Markdown editor writes in its box; its preview cannot be typed in.
    const editor = document.querySelector<HTMLElement>('#main .bn-editor[contenteditable="true"], #main .doc-source')
    if (editor) editor.focus()
    else requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}

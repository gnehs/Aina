/**
 * Univer adds a few `<style>` elements to `<head>` (its theme's CSS variables, the format painter's
 * cursor, the document editor's selection rules, react-remove-scroll in its dialogs). The server's CSP
 * (`style-src 'self'`) blocks inline style elements, so instead of loosening it, style elements
 * appended to `<head>` become constructed style sheets, which the CSP allows
 * (the same route ui-sdk takes). The element is kept out of the DOM; its `sheet`, `remove()`, later
 * text and an `id` that replaces an earlier one behave as Univer expects.
 *
 * The same goes for a `<style>` added to a shadow root. Univer does that to read the rules of pasted HTML
 * through `sheet.cssRules`; blocked, `sheet` is null and the paste throws (pasted-html.ts has the rest).
 *
 * Installed when this module is evaluated, which must come before Univer's: a library bundled with it
 * (sonner) adds its style element at import time. It stays installed for the rest of the visit, which
 * only ever turns an inline style the CSP would block into one it allows.
 */
const byId = new Map<string, CSSStyleSheet>()

function adopt(el: Element, root: DocumentOrShadowRoot) {
  const detach = (sheet: CSSStyleSheet) => {
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter((s) => s !== sheet)
  }
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(el.textContent ?? '')
  if (el.id) {
    const earlier = byId.get(el.id)
    if (earlier) detach(earlier)
    byId.set(el.id, sheet)
  }
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
  Object.defineProperty(el, 'sheet', { configurable: true, get: () => sheet })
  el.remove = () => {
    detach(sheet)
    if (el.id && byId.get(el.id) === sheet) byId.delete(el.id)
  }
  const appendText = el.appendChild.bind(el)
  el.appendChild = <T extends Node>(child: T): T => {
    appendText(child)
    sheet.replaceSync(el.textContent ?? '')
    return child
  }
}

function install(target: Node, rootOf: (parent: Node) => DocumentOrShadowRoot) {
  const own = target.appendChild
  target.appendChild = function <T extends Node>(this: Node, node: T): T {
    if (!(node instanceof Element && node.localName === 'style')) return own.call(this, node) as T
    adopt(node, rootOf(this))
    return node
  }
}

install(document.head, () => document)
install(ShadowRoot.prototype, (root) => root as ShadowRoot)

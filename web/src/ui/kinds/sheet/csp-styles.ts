/**
 * Univer adds a few `<style>` elements to `<head>` (its theme's CSS variables, the format painter's
 * cursor, the document editor's selection rules, react-remove-scroll in its dialogs). The server's CSP
 * (`style-src 'self'`) blocks inline style elements, so instead of loosening it, style elements
 * appended to `<head>` become constructed style sheets, which the CSP allows
 * (the same route ui-sdk takes). The element is kept out of the DOM; its `sheet`, `remove()`, later
 * text and an `id` that replaces an earlier one behave as Univer expects.
 *
 * Installed when this module is evaluated, which must come before Univer's: a library bundled with it
 * (sonner) adds its style element at import time. It stays installed for the rest of the visit, which
 * only ever turns an inline style the CSP would block into one it allows.
 */
const byId = new Map<string, CSSStyleSheet>()

function detach(sheet: CSSStyleSheet) {
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet)
}

function adopt(el: HTMLStyleElement) {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(el.textContent ?? '')
  if (el.id) {
    const earlier = byId.get(el.id)
    if (earlier) detach(earlier)
    byId.set(el.id, sheet)
  }
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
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

function install() {
  const head = document.head
  const own = head.appendChild.bind(head)
  head.appendChild = <T extends Node>(node: T): T => {
    if (node instanceof HTMLStyleElement) {
      adopt(node)
      return node
    }
    return own(node)
  }
}

install()

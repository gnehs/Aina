/**
 * Copies text, also where the browser keeps `navigator.clipboard` away: a page opened over plain HTTP.
 * Text still on its way is handed over as a promise, because Safari only allows a copy that begins
 * inside the press itself. Answers whether there was anything and it was copied.
 */
export async function copyText(text: string | Promise<string>): Promise<'copied' | 'empty' | 'failed'> {
  if (navigator.clipboard?.write && typeof ClipboardItem === 'function') {
    try {
      const plain = Promise.resolve(text).then((s) => {
        if (!s) throw new Error('empty')
        return new Blob([s], { type: 'text/plain' })
      })
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': plain })])
      return 'copied'
    } catch {
      // Refused, or nothing to copy: decided below.
    }
  }
  // Text at hand is copied within the press, before anything it closes takes the page's focus away.
  const s = typeof text === 'string' ? text : await text
  if (!s) return 'empty'
  return copyBySelection(s) ? 'copied' : 'failed'
}

/** What is on the clipboard; null where a page may not read it, as on plain HTTP, and only a paste by key brings it. */
export async function readText(): Promise<string | null> {
  try {
    return await navigator.clipboard.readText()
  } catch {
    return null
  }
}

function copyBySelection(text: string): boolean {
  const before = document.activeElement
  const mark = document.createElement('span')
  mark.textContent = text
  mark.style.cssText = 'position:fixed;inset:0 auto auto 0;clip-path:inset(50%);white-space:pre;user-select:text'
  // The rest of the page may be inert while a menu or dialog is open.
  const inside = before?.closest('[role=menu],[role=dialog],dialog') ?? document.body
  inside.append(mark)
  getSelection()?.selectAllChildren(mark)
  let taken = false
  const take = (e: ClipboardEvent) => {
    e.stopImmediatePropagation()
    e.preventDefault()
    e.clipboardData?.setData('text/plain', text)
    taken = true
  }
  window.addEventListener('copy', take, { capture: true, once: true })
  document.execCommand('copy')
  window.removeEventListener('copy', take, { capture: true })
  getSelection()?.removeAllRanges()
  mark.remove()
  if (before instanceof HTMLElement) before.focus({ preventScroll: true })
  return taken
}

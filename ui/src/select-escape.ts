/**
 * Escape on an open list closes that list only. The browser does the closing; without this the key goes on
 * up and closes the dialog or popover around the select as well. Where the system draws the list the page
 * never sees the key. Whatever draws a select calls it; the first call is the one that counts.
 */
let listening = false
export function keepEscapeToTheList(): void {
  if (listening || typeof window === 'undefined' || !CSS.supports('selector(:open)')) return
  listening = true
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && e.target instanceof Element && e.target.closest('select')?.matches(':open'))
        e.stopPropagation()
    },
    true,
  )
}

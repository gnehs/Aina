/**
 * Escape on an open list closes that list only. The browser does the closing; without this the key goes on
 * up and closes the dialog or popover around the select as well. Where the system draws the list the page
 * never sees the key. Call once.
 */
export function keepEscapeToTheList(): void {
  if (typeof window === 'undefined' || !CSS.supports('selector(:open)')) return
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && e.target instanceof Element && e.target.closest('select')?.matches(':open'))
        e.stopPropagation()
    },
    true,
  )
}

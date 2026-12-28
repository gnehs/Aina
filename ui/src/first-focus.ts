const stops = 'input:not([type="hidden"]), select, textarea, button, a[href], summary, [tabindex]'

/**
 * Where the focus goes in a dialog that opens: the first field or button, unless that is so far down that the
 * dialog would open scrolled to it. Then, and for a finger, which would bring up the keyboard, it is the dialog.
 */
export function firstFocus(dialog: HTMLElement | null): HTMLElement | null {
  if (!dialog || matchMedia('(pointer: coarse)').matches) return dialog
  const first = [...dialog.querySelectorAll<HTMLElement>(stops)].find(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(':disabled') &&
      el.checkVisibility({ visibilityProperty: true }) &&
      // Of a row of radios the Tab key stops at the one picked.
      !(el instanceof HTMLInputElement && el.type === 'radio' && !el.checked && pickedBeside(el)),
  )
  if (!first) return dialog
  return first.getBoundingClientRect().top < dialog.getBoundingClientRect().bottom ? first : dialog
}

const pickedBeside = (radio: HTMLInputElement) =>
  (radio.form ?? radio.ownerDocument).querySelector(`input[type="radio"][name="${CSS.escape(radio.name)}"]:checked`)

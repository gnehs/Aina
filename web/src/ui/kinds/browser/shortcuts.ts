/** The keys of a browser's own frame. They are taken before the page sees them, like in any browser. */

export type Shortcut =
  | 'address'
  | 'reload'
  | 'reload_fresh'
  | 'back'
  | 'forward'
  | 'find'
  | 'find_next'
  | 'find_previous'
  | 'zoom_in'
  | 'zoom_out'
  | 'zoom_reset'
  | 'stop'
  | 'history'

type Keys = Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>

export const isMac = () => /^(Mac|iP)/.test(navigator.platform)

const bare: Readonly<Record<string, Shortcut>> = { F5: 'reload', F3: 'find_next', Escape: 'stop' }
const withShift: Readonly<Record<string, Shortcut>> = { F5: 'reload_fresh', F3: 'find_previous' }
const command: Readonly<Record<string, Shortcut>> = {
  l: 'address',
  r: 'reload',
  f: 'find',
  g: 'find_next',
  '=': 'zoom_in',
  '+': 'zoom_in',
  '-': 'zoom_out',
  '0': 'zoom_reset',
  F5: 'reload_fresh',
}
const commandShift: Readonly<Record<string, Shortcut>> = {
  r: 'reload_fresh',
  g: 'find_previous',
  '+': 'zoom_in',
  '=': 'zoom_in',
}

/**
 * New tab, close tab and new window are not here: a browser keeps those for itself and tells no page of
 * them. See docs/decisions/23-browser-ui.md.
 */
export function shortcutOf(e: Keys, mac: boolean): Shortcut | null {
  const main = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (main && !e.altKey) {
    // By where the key is: with an input method on, or another layout, the bracket may be another character.
    if (mac && !e.shiftKey && e.code === 'BracketLeft') return 'back'
    if (mac && !e.shiftKey && e.code === 'BracketRight') return 'forward'
    // As Chrome has it on each.
    if (!e.shiftKey && key === (mac ? 'y' : 'h')) return 'history'
    return (e.shiftKey ? commandShift : command)[key] ?? null
  }
  if (e.ctrlKey || e.metaKey) return null
  if (e.altKey) {
    if (mac || e.shiftKey) return null
    return key === 'ArrowLeft' ? 'back' : key === 'ArrowRight' ? 'forward' : key === 'd' ? 'address' : null
  }
  return (e.shiftKey ? withShift : bare)[key] ?? null
}

/** As a menu writes them. */
export const shortcutLabel = (key: string, mac: boolean) => (mac ? `⌘${key}` : `Ctrl+${key}`)

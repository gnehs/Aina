/** What this device remembers of the calendars. Storage may be off; then it is forgotten. */
export type Mode = 'month' | 'list'

const MODE = 'aina-calendar-mode'
const lastAdded = (calendar: string) => `aina-calendar-add:${calendar}`

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {}
}

export function recallMode(): Mode | null {
  const mode = read(MODE)
  return mode === 'month' || mode === 'list' ? mode : null
}
export const rememberMode = (mode: Mode) => write(MODE, mode)
export const recallTableAdded = (calendar: string) => read(lastAdded(calendar))
export const rememberTableAdded = (calendar: string, tableId: string) => write(lastAdded(calendar), tableId)

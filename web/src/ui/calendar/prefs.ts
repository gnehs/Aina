/** What this device remembers of the calendar. Storage may be off; then it is forgotten. */
export type Mode = 'month' | 'list'

const MODE = 'aina-calendar-mode'
const lastAdded = (projectId: string) => `aina-calendar-add:${projectId}`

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
export const recallTableAdded = (projectId: string) => read(lastAdded(projectId))
export const rememberTableAdded = (projectId: string, tableId: string) => write(lastAdded(projectId), tableId)

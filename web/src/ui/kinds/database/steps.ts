/** What the person did in one open table, one step at a time, for undoing it from the newest back. */
import type { At } from './Grid'

export type Deed = 'edit' | 'clear' | 'cut' | 'paste' | 'dates' | 'add' | 'move' | 'delete' | 'column' | 'view'

/** One thing the person did, however many cells it touched. */
export type Step = {
  readonly n: number
  readonly deed: Deed
  /** Where it was done, to go back to. */
  readonly at: At | null
  /** The changes in the history it became, oldest first. */
  changes: string[]
  /** It went out and no answer came back, so it may be on the server under an id nobody told us. */
  unsure: boolean
  /**
   * Why the server would not have what is left of it. It stays on screen and is not sent again until the
   * person asks for that, and what they did after it goes on without it.
   */
  refused: string | null
  /** A deleted row comes back with what was typed in it, which the history does not know of. */
  readonly bring?: () => Promise<void>
  /** Doing it again means deleting this row again. */
  readonly again?: string
}

const KEPT = 100

export class Steps {
  private count = 0
  readonly done: Step[] = []
  readonly undone: Step[] = []

  /** A step that counts once something comes of it: `use` is called with each thing it does. */
  begin(deed: Deed, at: At | null = null, more: Pick<Step, 'bring' | 'again'> = {}): Step {
    return { n: ++this.count, deed, at, changes: [], unsure: false, refused: null, ...more }
  }

  use(step: Step): Step {
    if (this.done.includes(step)) return step
    this.done.push(step)
    this.undone.length = 0
    if (this.done.length > KEPT) this.done.shift()
    return step
  }

  forget(step: Step) {
    for (const list of [this.done, this.undone]) if (list.includes(step)) list.splice(list.indexOf(step), 1)
  }

  /** Undone together with another step that was in the same change. */
  settle(changeId: string) {
    for (const s of [...this.done, ...this.undone]) s.changes = s.changes.filter((id) => id !== changeId)
  }
}

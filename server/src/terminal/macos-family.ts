/**
 * Which processes on a Mac are a project's. They have no user of their own there, and the system gives the
 * number of a process that is gone to any other program of this person's. So a number alone says nothing.
 */
import { type First, familyOf, type OwnProcess } from './sandbox'

/** `born` tells a process from a later one with the same number. */
export type Seen = OwnProcess & { readonly born: string }

/** Has to be asked again and again, as host.ts does: only what was seen in time is known once it left. */
export function createFamily(everyone: () => readonly Seen[]) {
  /** The first process of each command, while its number is certain to be its own. */
  const running = new Set<number>()
  /** The process group each of those began. What it leaves behind stays in there, unless it leaves on purpose. */
  let groups = new Set<number>()
  /** Everything of the project's at the last look, so one that left its parent and its group is still known. */
  let known = new Map<number, string>()

  return {
    started({ pid, exited }: First) {
      running.add(pid)
      groups.add(pid)
      void exited.finally(() => running.delete(pid))
    },

    /** A new look each time. Whoever ends what it returns does so at once, before a number can change hands. */
    members(): Seen[] {
      const all = everyone()
      const [own, others] = [new Set<number>(), new Set<number>()]
      for (const p of all) (running.has(p.pid) || known.get(p.pid) === p.born ? own : others).add(p.pid)
      // macOS gives nobody a number that a group still goes by. So a group that is empty, or whose number
      // someone else has, is over, and a later one with that number is not the project's.
      const inUse = new Set(all.map((p) => p.session))
      groups = new Set([...groups].filter((g) => running.has(g) || (inUse.has(g) && !others.has(g))))
      const family = familyOf(new Set([...own, ...groups]), all).filter((p) => p.pid !== process.pid)
      known = new Map(family.map((p) => [p.pid, p.born]))
      return family
    },
  }
}
export type Family = ReturnType<typeof createFamily>

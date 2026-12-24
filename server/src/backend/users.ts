/**
 * Which system user each process of a backend is on Linux: a number of its own while it lives, from a range
 * no project and nobody else has (terminal/users.ts ends at 39999). A number is used again only after
 * everything that was done as it is gone, and as late as the range allows.
 */
export const [firstBackendUser, lastBackendUser] = [40_000, 49_999]
/** One no process gets, for trying the locks. */
export const otherUser = lastBackendUser + 1

export function createUsers(
  /** aina's user and group: a process with either could open what is aina's. */
  aina: readonly number[],
  [first, last]: readonly [number, number] = [firstBackendUser, lastBackendUser],
) {
  const taken = new Set<number>(aina)
  let next = first
  return {
    /** null: none is left. */
    take(): number | null {
      for (let tried = 0; tried <= last - first; tried++) {
        const uid = next
        next = next >= last ? first : next + 1
        if (taken.has(uid)) continue
        taken.add(uid)
        return uid
      }
      return null
    },
    /** Something of it still runs. */
    keep: (uid: number) => void taken.add(uid),
    /** Only once nothing of it is left. */
    give(uid: number) {
      if (!aina.includes(uid)) taken.delete(uid)
    },
    taken: (uid: number) => taken.has(uid) && !aina.includes(uid),
  }
}

/**
 * A tab's row (or column) order: the stable ids from top to bottom. Stored as runs of consecutive ids,
 * so a fresh 1000-row sheet is `[[1, 1000]]` and one inserted row adds two runs, not 5,000 numbers.
 */
export type Axis = 'row' | 'col'
export type Runs = [start: number, count: number][]

export function decode(runs: Runs): number[] {
  const ids: number[] = []
  for (const [start, count] of runs) for (let i = 0; i < count; i++) ids.push(start + i)
  return ids
}

export function encode(ids: readonly number[]): Runs {
  const runs: Runs = []
  for (const id of ids) {
    const last = runs.at(-1)
    if (last && last[0] + last[1] === id) last[1] += 1
    else runs.push([id, 1])
  }
  return runs
}

export const freshIds = (next: number, n: number) => Array.from({ length: n }, (_, i) => next + i)

/**
 * Univer's move-rows and move-columns: the block at [from, from + count) goes to `to`, where `to` is
 * the index in the order before the move (so moving down lands at to - count).
 */
export function moveBlock(ids: readonly number[], from: number, count: number, to: number): number[] {
  const block = ids.slice(from, from + count)
  const rest = [...ids.slice(0, from), ...ids.slice(from + count)]
  const at = to > from ? to - count : to
  return [...rest.slice(0, at), ...block, ...rest.slice(at)]
}

/** What is running on this machine. Containers have no `ps`, so Linux is read from /proc. */
import { readdirSync, readFileSync } from 'node:fs'
import { footprintKb } from './footprint'

export type Process = {
  readonly pid: number
  readonly parent: number
  /** The session it belongs to: everything started from one shell, unless it left on purpose. */
  readonly session: number
  readonly residentKb: number
}

/** The name before the last `)` of /proc/<pid>/stat may hold anything. */
export function parseStat(stat: string): Process {
  const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  return {
    pid: Number.parseInt(stat, 10),
    parent: Number(rest[1]),
    session: Number(rest[3]),
    residentKb: Number(rest[21]) * 4,
  }
}

export function processes(): Process[] {
  if (process.platform === 'linux') {
    return readdirSync('/proc').flatMap((pid) => {
      if (!/^\d+$/.test(pid)) return []
      try {
        return [parseStat(readFileSync(`/proc/${pid}/stat`, 'utf8'))]
      } catch {
        return []
      }
    })
  }
  const lines = Bun.spawnSync(['ps', '-axo', 'pid=,ppid=,sess=,rss=']).stdout.toString().trim().split('\n')
  return lines.map((l) => {
    const [pid = 0, parent = 0, , residentKb = 0] = l.trim().split(/\s+/).map(Number)
    return { pid, parent, session: 0, residentKb }
  })
}

/** Memory of a process and everything it started, in MB. Pages they share count once. */
export function treeMemory(roots: readonly number[]): Map<number, number> {
  const children = new Map<number, number[]>()
  const own = new Map<number, number>()
  for (const { pid, parent, residentKb } of processes()) {
    children.set(parent, [...(children.get(parent) ?? []), pid])
    own.set(pid, residentKb)
  }
  const proportional = (pid: number) => {
    if (process.platform !== 'linux') return footprintKb(pid) ?? own.get(pid) ?? 0
    try {
      return Number(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').match(/^Pss:\s+(\d+)/m)?.[1] ?? own.get(pid) ?? 0)
    } catch {
      return own.get(pid) ?? 0
    }
  }
  const sum = (pid: number): number => proportional(pid) + (children.get(pid) ?? []).reduce((n, c) => n + sum(c), 0)
  return new Map(roots.map((pid) => [pid, sum(pid) / 1024]))
}

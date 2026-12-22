/** Asking the terminal program for things, as its tests do. */
import { ProgramFailure } from '../programs/wire'
import type { HostConfig } from '../terminal/host'
import type { Link } from '../terminal/link'
import type { CommandInfo, Limits, Rules } from '../terminal/protocol'

export const idOf = (n: number) => `prj_${String(n).padStart(26, '0')}`
export const none: Rules = { sites: [], opened: [] }
export const someone = { tag: '', author: { name: 'Rakazo', email: 'agt@localhost' } }

/** With other limits than the settings give it. */
export const limited = (config: HostConfig, limits: Partial<Limits> = {}, minFreeMb = 1): HostConfig => ({
  ...config,
  read(told) {
    const live = config.read(told)
    return { ...live, limits: { ...live.limits, ...limits }, minFreeMb }
  },
})

export const failure = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof ProgramFailure ? e.code : String(e)),
  )

export function toolsFor(link: Link) {
  const outputOf = async (project: string, id: string, from = 0) =>
    (await link.ask('output', { project, id, from, max: 2_000_000 })).body.toString()
  const ended = async (project: string, id: string): Promise<CommandInfo> => {
    const { value } = await link.ask('wait', { project, id, ms: 30_000 })
    return value
  }
  const begin = async (project: string, text: string, rules = none, minutes: number | null = null) =>
    (await link.ask('run', { project, text, ...someone, minutes, rules, rulesAt: 0 })).value.id
  /** Runs it to its end. */
  const sh = async (project: string, text: string, rules = none) => {
    const id = await begin(project, text, rules)
    const { end } = await ended(project, id)
    return { out: (await outputOf(project, id)).trim(), code: end?.code, why: end?.why, id }
  }
  const until = async (project: string, id: string, what: string) => {
    for (let i = 0; i < 200; i++) {
      const out = await outputOf(project, id)
      if (out.includes(what)) return out
      await Bun.sleep(25)
    }
    throw new Error(`never said ${what}: ${await outputOf(project, id)}`)
  }
  return { outputOf, ended, begin, sh, until }
}
export const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

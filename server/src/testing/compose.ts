/** What compose.yaml says about one service, for tests of the rights it gives and for running with them. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Language } from '../core/languages'

export const repoRoot = join(import.meta.dir, '..', '..', '..')

export type Service = {
  readonly profiles?: readonly string[]
  readonly privileged?: boolean
  readonly init?: boolean
  readonly read_only?: boolean
  readonly cap_drop?: readonly string[]
  readonly cap_add?: readonly string[]
  readonly security_opt?: readonly string[]
  readonly tmpfs?: readonly string[]
  readonly volumes?: readonly (string | object)[]
  readonly networks?: readonly string[]
  readonly ports?: readonly string[]
  readonly mem_limit?: string
  readonly pids_limit?: number
  readonly user?: string
  readonly shm_size?: string
  readonly environment?: Readonly<Record<string, string>>
  readonly [other: string]: unknown
}

/** `${NAME:-otherwise}`, also one inside the other, as compose fills it in. */
export function filledIn(text: string, env: Readonly<Record<string, string>> = {}): string {
  const once = text.replace(/\$\{(\w+)(?::-([^${}]*))?\}/g, (_, name, otherwise) => env[name] || (otherwise ?? ''))
  return once === text ? text : filledIn(once, env)
}

export const composeText = () => readFileSync(join(repoRoot, 'compose.yaml'), 'utf8')
type File = { readonly services: Record<string, Service>; readonly volumes: Record<string, unknown> }
export const volumesOf = () => (Bun.YAML.parse(composeText()) as File).volumes

export const guideFolder = (l: Language) => (l === 'en' ? 'docs/guide' : `docs/guide/${l}`)
/** The guide with each command on one line. */
export const guideLines = (l: Language) =>
  readdirSync(join(repoRoot, guideFolder(l)))
    .filter((name) => name.endsWith('.md'))
    .map((name) => readFileSync(join(repoRoot, guideFolder(l), name), 'utf8'))
    .join('\n')
    .replaceAll('\\\n', ' ')
    .split('\n')
    .map((line) => line.trim().replace(/\s+/g, ' '))
/** The commands of the guide that start aina: every container but those that only pack or unpack a backup. */
export const guideRuns = (l: Language) =>
  guideLines(l).filter((line) => line.startsWith('docker run ') && !/ alpine\b/.test(line))

export function serviceOf(name: string, text = composeText()): Service {
  const service = (Bun.YAML.parse(text) as File).services[name]
  if (!service) throw new Error(`compose.yaml has no service ${name}`)
  return service
}

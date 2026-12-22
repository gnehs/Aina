/** What compose.yaml says about one service, for tests of the rights it gives and for running with them. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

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

export function serviceOf(name: string): Service {
  const file = Bun.YAML.parse(readFileSync(join(repoRoot, 'compose.yaml'), 'utf8')) as {
    services: Record<string, Service>
  }
  const service = file.services[name]
  if (!service) throw new Error(`compose.yaml has no service ${name}`)
  return service
}

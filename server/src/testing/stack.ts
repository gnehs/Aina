/**
 * aina with the programs beside it as compose.yaml starts them: each in its own image, with its own rights,
 * networks and volumes. For checks that need all of them at once. Nothing is mounted from this machine, so a
 * Docker on another one will do, as long as its ports arrive here.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { filledIn, type Service, serviceOf, volumesOf } from './compose'
import { docker, rightsOf } from './docker'
import { buildReal, type Images } from './places'

type Part = 'aina' | 'browser' | 'terminal'
type Volumes = Record<string, { driver_opts?: Record<string, string> } | null>

export async function startStack(o: {
  /** What everything it makes is called. */
  readonly name: string
  readonly images: Images
  readonly port: number
  readonly beside: readonly Exclude<Part, 'aina'>[]
}) {
  const made: string[][] = []
  const must = async (...args: string[]) => {
    const { code, out } = await docker(args)
    if (code !== 0) throw new Error(`docker ${args.slice(0, 2).join(' ')}: ${out}`)
    return out
  }
  const full = (name: string) => `${o.name}-${name}`
  const set = { AINA_PORT: String(o.port) }

  const mountsOf = (service: Service) =>
    (service.volumes ?? []).flatMap((v) => {
      if (typeof v === 'string') return ['-v', full(v)]
      const { source, target, volume } = v as { source: string; target: string; volume: { subpath: string } }
      return ['--mount', `type=volume,src=${full(source)},dst=${target},volume-subpath=${volume.subpath}`]
    })
  async function run(name: string, flags: readonly string[], image: string, command: readonly string[] = []) {
    made.unshift(['rm', '-f', '-v', full(name)])
    await must('run', '-d', '--name', full(name), ...flags, `${o.images.name}:${image}`, ...command)
  }
  async function start(part: Part) {
    const service = serviceOf(part)
    const env = Object.entries(service.environment ?? {}).flatMap(([k, v]) => ['-e', `${k}=${filledIn(v, set)}`])
    const network = service.networks?.[0] ?? 'default'
    await run(
      part,
      [
        ...rightsOf({ ...service, ...(service.user ? { user: filledIn(service.user, set) } : {}) }),
        ...['--network', full(network), ...env, ...mountsOf(service)],
        ...(service.ports ?? []).flatMap((p) => ['-p', filledIn(p, set)]),
      ],
      part,
    )
  }

  const followed: ChildProcess[] = []
  /** Everything a container says, from its start, or from `since` on. */
  function follow(name: string, since = '0') {
    let said = ''
    const proc = spawn('docker', ['logs', '-f', '--since', since, full(name)], { stdio: ['ignore', 'pipe', 'pipe'] })
    followed.push(proc)
    for (const from of [proc.stdout, proc.stderr]) from.on('data', (b: Buffer) => (said += b.toString()))
    return () => said
  }
  async function says(log: () => string, words: string, ms = 120_000) {
    for (const until = Date.now() + ms; !log().includes(words); await Bun.sleep(200)) {
      if (Date.now() > until) throw new Error(`never said ${words}:\n${log()}`)
    }
  }
  async function stop() {
    for (const proc of followed) proc.kill()
    for (const undo of made) await docker(undo)
  }

  try {
    for (const part of ['aina', ...o.beside] as const) await buildReal(o.images, part)
    for (const [name, v] of Object.entries(volumesOf() as Volumes)) {
      made.unshift(['volume', 'rm', '-f', full(name)])
      const opts = Object.entries(v?.driver_opts ?? {}).flatMap(([k, x]) => ['--opt', `${k}=${x}`])
      await must('volume', 'create', ...opts, full(name))
    }
    for (const name of ['default', ...o.beside.map((part) => serviceOf(part).networks?.[0] ?? 'default')]) {
      made.unshift(['network', 'rm', full(name)])
      await must('network', 'create', full(name))
    }
    await start('aina')
    const aina = follow('aina')
    await says(aina, 'listening on')
    const beside: Partial<Record<Part, () => string>> = {}
    for (const part of o.beside) {
      await start(part)
      beside[part] = follow(part)
      await says(beside[part], `${part} program ready`)
    }
    return {
      logs: { aina, ...beside },
      says,
      /**
       * A service of someone's own at another address of the host, as it is at home: `script` run with Bun,
       * which listens on `port`. Not in aina's own network, where aina connects to nothing (programs/address.ts).
       */
      async service(name: string, port: number, script: string) {
        const host = await must('network', 'inspect', 'bridge', '-f', '{{(index .IPAM.Config 0).Gateway}}')
        await run(name, ['-p', `${host}::${port}`, '--entrypoint', 'bun'], 'aina', ['-e', script])
        const at = (await must('port', full(name), String(port))).split(':').at(-1)
        return { host, port: Number(at), log: follow(name) }
      },
      /** `rights`: also what no program there has, to look at others' processes and files. */
      exec: (part: Part, argv: readonly string[], more: { rights?: boolean } = {}) =>
        docker(['exec', ...(more.rights ? ['--privileged', '-u', '0'] : []), full(part), ...argv]),
      halt: (part: Part) => must('stop', full(part)),
      /** One that was halted, as it was. What it says from then on. */
      async resume(part: Part) {
        await must('start', full(part))
        return follow(part, await must('inspect', '-f', '{{.State.StartedAt}}', full(part)))
      },
      stop,
    }
  } catch (e) {
    await stop()
    throw e
  }
}
export type Stack = Awaited<ReturnType<typeof startStack>>

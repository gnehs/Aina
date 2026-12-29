/** Containers for tests, with the rights compose.yaml gives a service. Works with a Docker on another machine: no path here is mounted. */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { repoRoot, type Service } from './compose'

/** Keys that give or take rights, as `docker run` says them. */
const asFlags: Readonly<Record<string, (value: never) => readonly string[]>> = {
  init: (on: boolean) => (on ? ['--init'] : []),
  read_only: (on: boolean) => (on ? ['--read-only'] : []),
  cap_drop: (all: readonly string[]) => all.flatMap((v) => ['--cap-drop', v]),
  cap_add: (all: readonly string[]) => all.flatMap((v) => ['--cap-add', v]),
  security_opt: (all: readonly string[]) => all.flatMap((v) => ['--security-opt', v]),
  tmpfs: (all: readonly string[]) => all.flatMap((v) => ['--tmpfs', v]),
  user: (v: string) => ['--user', v],
  shm_size: (v: string) => ['--shm-size', v],
  mem_limit: (v: string) => ['--memory', v],
  pids_limit: (v: number) => ['--pids-limit', String(v)],
}
/** Keys that say nothing about rights, or that each test gives in its own way. */
const notRights = new Set([
  ...['profiles', 'build', 'image', 'restart', 'depends_on', 'environment', 'stop_grace_period'],
  ...['volumes', 'networks', 'ports'],
])

/** A key nobody has sorted yet fails here, so no right is left out of the tests without anyone noticing. */
export function rightsOf(service: Service): string[] {
  return Object.entries(service).flatMap(([key, value]) => {
    if (notRights.has(key)) return []
    const flags = asFlags[key]
    if (!flags) throw new Error(`testing/docker.ts does not know what compose.yaml's ${key} is for docker run`)
    return flags(value as never)
  })
}

export type Said = { readonly code: number; readonly out: string }
/** The seccomp list is named relative to compose.yaml. */
export async function docker(args: readonly string[], opts: { stdin?: Blob; loud?: boolean } = {}): Promise<Said> {
  const p = Bun.spawn(['docker', ...args], {
    cwd: repoRoot,
    stdin: opts.stdin ?? 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const read = async (from: ReadableStream<Uint8Array>) => {
    let all = ''
    const text = new TextDecoder()
    for await (const piece of from) {
      if (opts.loud) process.stderr.write(piece)
      all += text.decode(piece, { stream: true })
    }
    return all
  }
  const [out, err] = await Promise.all([read(p.stdout), read(p.stderr)])
  return { code: await p.exited, out: `${out}${err}`.trim() }
}

/** The files of this checkout that git knows or would take, under the names given. `-z`: git quotes other names. */
function sources(under: readonly string[]): string[] {
  const { stdout } = Bun.spawnSync(
    ['git', 'ls-files', '-z', '-co', '--exclude-standard', '--deduplicate', '--', ...under],
    {
      cwd: repoRoot,
    },
  )
  return stdout
    .toString()
    .split('\0')
    .filter((name) => name && existsSync(join(repoRoot, name)))
}

/** More for `docker build`: CI has it take the packages the published images have, from their cache (`publish.sh like`). */
export const asPublished = (process.env.AINA_TEST_BUILD ?? '').split(' ').filter(Boolean)

/**
 * The context goes in on stdin, by `tar`: Bun.Archive forgets which files can be executed. Docker
 * takes a tar that starts with a pax header, as a Mac's do, for a Dockerfile.
 */
export async function buildImage(o: {
  readonly tag: string
  readonly from: readonly string[]
  /** Instead of the Dockerfile among the files. */
  readonly dockerfile?: string
  readonly target?: string
  readonly platform?: string | null
}): Promise<void> {
  const own = mkdtempSync(join(tmpdir(), 'aina-build-'))
  try {
    writeFileSync(join(own, 'Dockerfile'), o.dockerfile ?? '')
    const tar = Bun.spawn(
      [
        'tar',
        '-c',
        '--format=ustar',
        '-C',
        repoRoot,
        ...sources(o.from),
        ...(o.dockerfile ? ['-C', own, 'Dockerfile'] : []),
      ],
      // Without this a Mac's tar adds files of its own.
      { env: { ...process.env, COPYFILE_DISABLE: '1' }, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' },
    )
    const said = await docker(
      [
        ...['build', '-t', o.tag],
        ...(o.target ? ['--target', o.target] : []),
        ...(o.platform ? ['--platform', o.platform] : []),
        ...asPublished,
        '-',
      ],
      { stdin: await new Response(tar.stdout).blob(), loud: true },
    )
    if ((await tar.exited) !== 0) throw new Error(`the files for ${o.tag} could not be read`)
    if (said.code !== 0) throw new Error(`docker build of ${o.tag} failed`)
  } finally {
    rmSync(own, { recursive: true, force: true })
  }
}

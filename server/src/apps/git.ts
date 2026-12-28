import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mainBranch } from '../core/apps'
import { pushLimits } from './limits'

/**
 * Every call to git. The repo's content comes from agents, so git is only ever asked to store, check
 * and read objects: nothing here checks files out, merges, or talks to another server, which is where
 * hooks, filters, submodules and LFS would run. The repo's own config is written by the platform and no
 * push can change it; the machine's and the user's are not read at all.
 */
const settings = [
  'core.hooksPath=/dev/null',
  'core.fsmonitor=false',
  'core.attributesFile=/dev/null',
  'core.bigFileThreshold=1m',
  'protocol.allow=never',
  'gc.auto=0',
  'maintenance.auto=false',
  'pack.threads=1',
  'uploadpack.hideRefs=refs/aina',
  'safe.directory=*',
]
const env = {
  PATH: process.env.PATH ?? '/usr/bin:/bin',
  HOME: '/nonexistent',
  LC_ALL: 'C',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_ATTR_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_ALLOW_PROTOCOL: '',
  GIT_NO_REPLACE_OBJECTS: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_ALLOC_LIMIT: String(pushLimits.allocBytes),
}
const author = {
  GIT_AUTHOR_NAME: 'Aina',
  GIT_AUTHOR_EMAIL: 'aina@localhost',
  GIT_COMMITTER_NAME: 'Aina',
  GIT_COMMITTER_EMAIL: 'aina@localhost',
}

export type GitEnv = Readonly<Record<string, string>>
type Options = {
  readonly env?: GitEnv
  readonly stdin?: Uint8Array | Bun.BunFile
  /** Killed past these. */
  readonly timeoutMs?: number
  readonly maxBytes?: number
}
export type GitResult = { readonly ok: boolean; readonly out: Buffer; readonly err: string; readonly stopped: boolean }

const command = (dir: string, args: readonly string[]) => [
  'git',
  ...settings.flatMap((s) => ['-c', s]),
  `--git-dir=${dir}`,
  ...args,
]
const defaultMaxBytes = 64 * 1024 * 1024

/** What runs in each repo. */
const running = new Map<string, Set<Bun.Subprocess>>()
function inRepo<P extends Bun.Subprocess>(dir: string, proc: P): P {
  const here = running.get(dir) ?? new Set()
  running.set(dir, here.add(proc))
  void proc.exited.then(() => {
    here.delete(proc)
    if (here.size === 0 && running.get(dir) === here) running.delete(dir)
  })
  return proc
}
/** Stops everything that runs in a repo that is about to go. A clone half way ends as if the line broke. */
export async function endGit(dir: string): Promise<void> {
  const procs = [...(running.get(dir) ?? [])]
  for (const p of procs) p.kill('SIGKILL')
  await Promise.all(procs.map((p) => p.exited))
}

/** Runs git and gives back what it printed. A command that runs too long or prints too much is stopped. */
export async function git(dir: string, args: readonly string[], opts: Options = {}): Promise<GitResult> {
  const proc = inRepo(
    dir,
    Bun.spawn(command(dir, args), {
      cwd: '/',
      env: { ...env, ...author, ...opts.env },
      stdin: opts.stdin ?? 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    }),
  )
  let stopped = false
  const stop = () => {
    stopped = true
    proc.kill('SIGKILL')
  }
  const timer = setTimeout(stop, opts.timeoutMs ?? pushLimits.timeoutMs)
  const collect = async (stream: ReadableStream<Uint8Array>, max: number) => {
    const parts: Uint8Array[] = []
    let size = 0
    for await (const part of stream) {
      size += part.length
      if (size > max) {
        stop()
        break
      }
      parts.push(part)
    }
    return Buffer.concat(parts)
  }
  try {
    const [out, err, code] = await Promise.all([
      collect(proc.stdout, opts.maxBytes ?? defaultMaxBytes),
      collect(proc.stderr, 64 * 1024),
      proc.exited,
    ])
    return { ok: code === 0 && !stopped, out, err: err.toString('utf8'), stopped }
  } finally {
    clearTimeout(timer)
  }
}

/** For the few commands inside a rewind, which runs without a pause. Each reads or writes a handful of small files. */
function gitSync(dir: string, args: readonly string[]): string {
  const r = Bun.spawnSync(command(dir, args), { cwd: '/', env: { ...env, ...author }, timeout: 20_000 })
  if (!r.success) throw new Error(`git ${args[0]}: ${r.stderr.toString().slice(0, 500)}`)
  return r.stdout.toString().trim()
}

/** Bytes of a long answer as they come, for a clone. Ends git when the reader leaves. */
export function gitStream(
  dir: string,
  args: readonly string[],
  opts: { env?: GitEnv; stdin?: Uint8Array; timeoutMs: number; onEnd: () => void },
) {
  const proc = inRepo(
    dir,
    Bun.spawn(command(dir, args), {
      cwd: '/',
      env: { ...env, ...opts.env },
      stdin: opts.stdin ?? 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
    }),
  )
  const timer = setTimeout(() => proc.kill('SIGKILL'), opts.timeoutMs)
  void proc.exited.then(() => {
    clearTimeout(timer)
    opts.onEnd()
  })
  const reader = proc.stdout.getReader()
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      const { value, done } = await reader.read()
      if (done) c.close()
      else c.enqueue(value)
    },
    cancel() {
      proc.kill('SIGKILL')
    },
  })
}

export const zero = '0'.repeat(40)
export const isSha = (s: string) => /^[0-9a-f]{40}$/.test(s)
const ref = `refs/heads/${mainBranch}`
/** The tree with nothing in it. git knows it without it being stored. */
const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/** One project's repo: projects/<id>/app.git. `main` follows `_aina_app_repo.head` in data.db, never the other way. */
export function repoAt(dir: string) {
  const exists = () => existsSync(join(dir, 'HEAD'))
  const run = async (args: readonly string[], opts?: Options) => {
    const r = await git(dir, args, opts)
    if (!r.ok) throw new Error(`git ${args[0]}: ${r.err.slice(0, 500)}`)
    return r.out
  }
  return {
    dir,
    exists,
    init() {
      if (exists()) return
      mkdirSync(dir, { recursive: true })
      gitSync(dir, [
        'init',
        '--quiet',
        '--bare',
        '--object-format=sha1',
        `--initial-branch=${mainBranch}`,
        '--template=',
      ])
    },
    /** What the main branch points at on disk. */
    ref(): string | null {
      const path = join(dir, ref)
      if (!existsSync(path)) return null
      const sha = readFileSync(path, 'utf8').trim()
      return isSha(sha) ? sha : null
    },
    /** Points main where data.db says it is. */
    follow(head: string) {
      if (this.ref() !== head) gitSync(dir, ['update-ref', ref, head])
    },
    /** A commit with the content `from` had, on top of `parent`: how a rewind goes back without losing anything. */
    commitAgain(from: string | null, parent: string, message: string): string {
      if (from === null) gitSync(dir, ['hash-object', '-t', 'tree', '-w', '/dev/null'])
      const tree = from === null ? emptyTree : gitSync(dir, ['rev-parse', `${from}^{tree}`])
      return gitSync(dir, ['commit-tree', tree, '-p', parent, '-m', message])
    },
    async files(commit: string, folders: readonly string[], opts?: Options) {
      return parseTree(await run(['ls-tree', '-r', '-l', '-z', '--full-tree', commit, '--', ...folders], opts))
    },
    /** The object names of files and folders, each written `commit:path`, null where there is none. */
    async objects(places: readonly string[]): Promise<(string | null)[]> {
      const asked = places.map((p) => `${p}\n`).join('')
      const out = await run(['cat-file', '--batch-check=%(objecttype) %(objectname)'], { stdin: Buffer.from(asked) })
      return out
        .toString('utf8')
        .trimEnd()
        .split('\n')
        .map((line) => line.match(/^(?:tree|blob) ([0-9a-f]+)$/)?.[1] ?? null)
    },
    async blobs(shas: readonly string[], extra?: GitEnv): Promise<Buffer[]> {
      if (shas.length === 0) return []
      const stdin = Buffer.from(
        shas
          .map(
            (s) => `${s}
`,
          )
          .join(''),
      )
      const out = await run(['cat-file', '--batch'], extra ? { stdin, env: extra } : { stdin })
      const found: Buffer[] = []
      for (let at = 0; at < out.length; ) {
        const end = out.indexOf(10, at)
        const size = Number(out.toString('latin1', at, end).split(' ')[2])
        if (!Number.isInteger(size)) throw new Error('cat-file: a blob is missing')
        found.push(out.subarray(end + 1, end + 1 + size))
        at = end + 1 + size + 1
      }
      return found
    },
    async subject(commit: string): Promise<string> {
      return (await run(['log', '-1', '--format=%s', commit])).toString('utf8').trim().slice(0, 200)
    },
    /** Whether any commit up to this one ever had something in the folder. */
    async everHad(commit: string, folder: string): Promise<boolean> {
      return (await run(['log', '-1', '--format=%H', commit, '--', folder])).length > 0
    },
    /** Whether nobody but Aina itself (`add`) ever changed the folder. */
    async onlyOurs(commit: string, folder: string): Promise<boolean> {
      const by = (await run(['log', '--format=%ae', commit, '--', folder])).toString('utf8').split('\n').filter(Boolean)
      return by.length > 0 && by.every((email) => email === author.GIT_AUTHOR_EMAIL)
    },
    async contains(ancestor: string, commit: string, extra?: GitEnv): Promise<boolean> {
      return (await git(dir, ['merge-base', '--is-ancestor', ancestor, commit], extra ? { env: extra } : {})).ok
    },
    /** How many commits a push added. */
    async count(from: string | null, to: string): Promise<number> {
      return Number((await run(['rev-list', '--count', from ? `${from}..${to}` : to])).toString())
    },
    /** A commit that adds these files to `parent`. Nothing points at it yet. */
    async add(parent: string | null, files: readonly { path: string; content: string }[], message: string) {
      const temporary = `refs/aina/add-${crypto.randomUUID()}`
      const text = (s: string) => `data ${Buffer.byteLength(s)}\n${s}\n`
      const who = `committer Aina <aina@localhost> ${Math.floor(Date.now() / 1000)} +0000\n`
      const stream = [
        `commit ${temporary}\nmark :1\n${who}${text(message)}`,
        parent ? `from ${parent}\n` : '',
        ...files.map((f) => `M 100644 inline ${f.path}\n${text(f.content)}`),
        '\nget-mark :1\n',
      ].join('')
      const out = await run(['fast-import', '--quiet'], { stdin: Buffer.from(stream) })
      await run(['update-ref', '-d', temporary])
      return out.toString('utf8').trim()
    },
    /** Joins the packs pushes left behind. Everything ever pushed is still an ancestor of main. */
    async tidy() {
      const packs = [...new Bun.Glob('objects/pack/*.pack').scanSync({ cwd: dir })].length
      if (packs > 40) await run(['repack', '-a', '-d', '-q', '--keep-unreachable'])
    },
  }
}
export type Repo = ReturnType<typeof repoAt>

export type TreeEntry = { readonly mode: string; readonly sha: string; readonly size: number; readonly path: string }

export function parseTree(out: Buffer): TreeEntry[] {
  return out
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [head = '', path = ''] = [line.slice(0, line.indexOf('\t')), line.slice(line.indexOf('\t') + 1)]
      const [mode = '', , sha = '', size = ''] = head.split(/ +/)
      return { mode, sha, size: Number(size) || 0, path }
    })
}

import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { text } from '../core/text'
import { type GitEnv, git, parseTree, type Repo, type TreeEntry } from './git'
import { pushLimits } from './limits'

const t = text.apps.git
const MB = 1024 * 1024
const lfsPointer = 'version https://git-lfs.github.com/'

/** Why the pushed files may not be kept, or null. Only what a build needs is let in: plain files. */
export function refusedTree(files: readonly TreeEntry[]): string | null {
  if (files.length > pushLimits.files) return t.tooManyFiles(pushLimits.files)
  let total = 0
  for (const f of files) {
    if (f.mode === '120000') return t.symlink(f.path)
    if (f.mode === '160000') return t.submodule(f.path)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
    if (/[\u0000-\u001f\u007f\\]/.test(f.path)) return t.path(JSON.stringify(f.path))
    if (f.size > pushLimits.fileBytes) return t.fileTooBig(f.path, pushLimits.fileBytes / MB)
    total += f.size
  }
  return total > pushLimits.treeBytes ? t.treeTooBig(pushLimits.treeBytes / MB) : null
}

function objectsIn(pack: string): number {
  const head = Buffer.alloc(12)
  const fd = openSync(pack, 'r')
  try {
    return readSync(fd, head, 0, 12, 0) === 12 && head.toString('latin1', 0, 4) === 'PACK' ? head.readUInt32BE(8) : -1
  } finally {
    closeSync(fd)
  }
}

export type Quarantine = {
  /** Reads the repo and what arrived together. */
  readonly env: GitEnv
  /** Moves what arrived into the repo. */
  keep(): void
}

/**
 * Unpacks a push next to the repo, not in it, and checks everything there: git's own checks of every
 * object, that nothing it refers to is missing, that it continues what is there, and what the files are.
 * Only then may `keep` let it in. A pack that would unpack into too much, print too much or take too
 * long is stopped on the way.
 */
export async function inspect(
  repo: Repo,
  dir: string,
  packFile: string | null,
  from: string | null,
  to: string,
): Promise<{ ok: true; quarantine: Quarantine } | { ok: false; why: string }> {
  const objects = join(dir, 'objects')
  mkdirSync(join(objects, 'pack'), { recursive: true })
  const env = { GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: join(repo.dir, 'objects') }
  const refuse = (why: string) => ({ ok: false as const, why })

  if (packFile) {
    const count = objectsIn(packFile)
    if (count < 0) return refuse(t.damaged)
    if (count > pushLimits.objects) return refuse(t.tooManyObjects(pushLimits.objects))
    const args = ['index-pack', '--stdin', '--fix-thin', '--strict', '--threads=1']
    const unpacked = await git(repo.dir, args, { env, stdin: Bun.file(packFile) })
    if (!unpacked.ok) return refuse(unpacked.stopped ? t.timeout : t.damaged)
  }
  if (!(await git(repo.dir, ['cat-file', '-e', `${to}^{commit}`], { env })).ok) return refuse(t.damaged)
  if (from && !(await repo.contains(from, to, env))) return refuse(t.noForce)
  const known = from ? ['--not', from] : []
  const whole = await git(repo.dir, ['rev-list', '--objects', '--quiet', to, ...known], { env })
  if (!whole.ok) return refuse(whole.stopped ? t.timeout : t.damaged)

  // A tree may name the same folder over and over, so its listing can be far longer than the push.
  const listing = await git(repo.dir, ['ls-tree', '-r', '-l', '-z', '--full-tree', to], {
    env,
    maxBytes: pushLimits.files * 1024,
  })
  if (!listing.ok) return refuse(listing.stopped ? t.tooManyFiles(pushLimits.files) : t.damaged)
  const files = parseTree(listing.out)
  const why = refusedTree(files)
  if (why) return refuse(why)
  const small = files.filter((f) => f.size > 100 && f.size < 200)
  const heads = await repo.blobs(
    small.map((f) => f.sha),
    env,
  )
  const pointer = small.find((_, i) => heads[i]?.toString('latin1').startsWith(lfsPointer))
  if (pointer) return refuse(t.lfs(pointer.path))

  return {
    ok: true,
    quarantine: {
      env,
      keep() {
        // The index goes last: a pack git can see without one is only ignored.
        const packs = readdirSync(join(objects, 'pack')).sort(
          (a, b) => Number(a.endsWith('.idx')) - Number(b.endsWith('.idx')),
        )
        for (const f of packs) {
          const target = join(repo.dir, 'objects', 'pack', f)
          if (!existsSync(target)) renameSync(join(objects, 'pack', f), target)
        }
      },
    },
  }
}

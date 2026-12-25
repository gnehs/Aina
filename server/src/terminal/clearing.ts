/**
 * When a project's packages are cleared (clear.ts), who waits for that, and that they come back: by the next
 * command or shell, which installs them before anything else (docs/decisions/74-terminal-space.md).
 */
import { lstatSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { terminalWords } from '../core/text-programs'
import { type Clearable, type Doing, readClearable } from './clear'
import { quoted, type Sandbox, signal } from './sandbox'

/** Nobody ran, opened or read anything in a project for this long: its packages go by themselves. */
const unusedMs = 24 * 60 * 60_000
const sweepMs = 10 * 60_000
/** How often it is written down that a project is in use. It is never more out of date than that. */
const noteMs = 10 * 60_000
const lookMs = 30_000
const clearMs = 10 * 60_000
/** For the packages to come back, on top of what a command was given. */
export const installMinutes = 15

/**
 * Beside the project's folder, where the project can neither read nor write it. `cleared`: its packages went,
 * and nobody has installed them since. Written before they go, so a crash on the way leaves it said.
 */
type Note = { readonly usedAt: number; readonly cleared: boolean }

export type ClearingOptions = {
  readonly workspaces: string
  readonly self: readonly string[]
  readonly sandbox: Sandbox
  /** The pnpm that brings the packages back. null: there is none, so nothing is ever cleared. */
  readonly pnpm: string | null
  readonly log: (message: string) => void
  /** Whether a project is closed and nobody is on the way in. */
  readonly free: (project: string) => boolean
  /** The folder is smaller now. */
  readonly onCleared: (project: string) => void
  readonly times: { readonly unusedMs: number; readonly sweepMs: number } | undefined
}
type Work = { stopped: boolean; job: Bun.Subprocess | null; readonly done: Promise<number> }

export function createClearing(o: ClearingOptions) {
  const times = o.times ?? { unusedMs, sweepMs }
  const works = new Map<string, Work>()
  const notedAt = new Map<string, number>()
  /** The use after which it was last looked at. Nothing changes in a project nobody uses. */
  const looked = new Map<string, number>()
  /** What there was to clear after a use: a look installs everything once more to compare, which takes a while. */
  const known = new Map<string, { readonly usedAt: number; readonly bytes: number }>()
  /** One at a time for a project, since they would be in each other's way. */
  const looks = new Map<string, Promise<number>>()

  const fileOf = (project: string) => join(o.workspaces, `.${project}.json`)
  function read(project: string): Note | null {
    try {
      const { usedAt, cleared } = JSON.parse(readFileSync(fileOf(project), 'utf8')) as Partial<Note>
      // The clock may have been ahead.
      return typeof usedAt === 'number' ? { usedAt: Math.min(usedAt, Date.now()), cleared: cleared === true } : null
    } catch {
      return null
    }
  }
  function write(project: string, note: Note) {
    const file = fileOf(project)
    writeFileSync(`${file}.new`, JSON.stringify(note), { mode: 0o600 })
    renameSync(`${file}.new`, file)
    notedAt.set(project, note.usedAt)
  }

  /** Asks clear.ts, as the project. null: it gave no answer. */
  async function ask(project: string, what: Doing, ms: number, work?: Work): Promise<Clearable | null> {
    const start = o.sandbox.within(project, (home) => [...o.self, '--clear', home, what])
    if (!start || work?.stopped) return null
    const { argv, cwd, env } = start
    const job = Bun.spawn([...argv], { cwd, env, stdio: ['ignore', 'pipe', 'ignore'], detached: true })
    if (work) work.job = job
    const timer = setTimeout(() => signal(-job.pid, 'SIGKILL'), ms)
    try {
      const said = await new Response(job.stdout).text()
      return (await job.exited) === 0 ? readClearable(said) : null
    } finally {
      clearTimeout(timer)
      if (work) work.job = null
    }
  }

  /** The project is closed by `close`, or already is. Resolves with what the disk got back. */
  function clear(project: string, close: () => Promise<unknown> = async () => undefined): Promise<number> {
    const found = works.get(project)
    if (found) return found.done
    const run = async () => {
      await close()
      // Only with nothing else running is what was looked at still what is deleted.
      if (work.stopped || !(await o.sandbox.end(project))) return 0
      const there = await ask(project, 'look', clearMs, work)
      if (!there?.bytes || work.stopped) return 0
      if (there.packages) write(project, { usedAt: read(project)?.usedAt ?? Date.now(), cleared: true })
      known.delete(project)
      // It looks again. Packages it finds only now are not noted, so the next command would not bring them back.
      const gone = await ask(project, there.packages ? 'all' : 'store', clearMs, work)
      // Also when it was cut short: something may be gone.
      o.onCleared(project)
      return gone?.bytes ?? 0
    }
    const { promise, resolve } = Promise.withResolvers<number>()
    const work: Work = { stopped: false, job: null, done: promise }
    works.set(project, work)
    void run()
      .catch((e) => {
        o.log(`terminal ${project}: not cleared: ${e instanceof Error ? e.message : String(e)}`)
        return 0
      })
      .then((bytes) => {
        works.delete(project)
        resolve(bytes)
      })
    return promise
  }

  /** Someone wants in: it ends where it is, and what it had not come to stays. */
  async function stop(project: string) {
    const work = works.get(project)
    if (!work) return
    work.stopped = true
    if (work.job) signal(-work.job.pid, 'SIGKILL')
    await work.done
  }

  async function sweep() {
    for (const project of o.sandbox.projects()) {
      if (!o.free(project)) continue
      const note = read(project)
      if (!note) {
        write(project, { usedAt: Date.now(), cleared: false })
        continue
      }
      if (Date.now() - note.usedAt < times.unusedMs || looked.get(project) === note.usedAt) continue
      looked.set(project, note.usedAt)
      const bytes = await clear(project)
      if (bytes) o.log(`terminal ${project}: cleared ${Math.round(bytes / 1024 / 1024)} MB nobody used`)
    }
  }
  let sweeping = false
  const timer = setInterval(() => {
    if (sweeping || !o.pnpm) return
    sweeping = true
    sweep()
      .catch((e) => o.log(`terminal: nothing cleared: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        sweeping = false
      })
  }, times.sweepMs)

  return {
    runs: (project: string) => works.has(project),
    /** Until nobody looks through it: that runs as the project too, and is no reason to call it busy. */
    looked: async (project: string) => void (await looks.get(project)),
    clear,
    stop,
    async bytes(project: string): Promise<number> {
      if (!o.pnpm || works.has(project)) return 0
      const found = looks.get(project)
      if (found) return found
      const usedAt = () => (o.free(project) ? read(project)?.usedAt : undefined)
      const before = usedAt()
      const last = known.get(project)
      if (last && last.usedAt === before) return last.bytes
      const look = ask(project, 'look', lookMs)
        .then((there) => {
          if (there && before !== undefined && usedAt() === before && !works.has(project))
            known.set(project, { usedAt: before, bytes: there.bytes })
          return there?.bytes ?? 0
        })
        .finally(() => looks.delete(project))
      looks.set(project, look)
      return look
    },
    /** `now`: written down whenever the last time was. */
    used(project: string, usedAt: number, now = false) {
      if (!now && usedAt - (notedAt.get(project) ?? 0) < noteMs) return
      try {
        write(project, { usedAt, cleared: read(project)?.cleared ?? false })
      } catch (e) {
        o.log(`terminal ${project}: its use is not noted: ${e instanceof Error ? e.message : String(e)}`)
      }
    },
    /** What a command starts with while the packages are gone, or null when they are there. */
    install(project: string, home: string): string | null {
      const note = read(project)
      if (!note?.cleared || !o.pnpm) return null
      const there = (name: string) => {
        try {
          return lstatSync(join(home, 'app', name), { throwIfNoEntry: false }) !== undefined
        } catch {
          // ~/app is a file or a link to itself: whatever the project made of it, its commands run.
          return false
        }
      }
      // pnpm writes it when everything else is in place, whoever asked for it.
      if (there('node_modules/.modules.yaml')) {
        write(project, { ...note, cleared: false })
        return null
      }
      return there('pnpm-lock.yaml') ? installScript(o.pnpm) : null
    },
    /** The projects something is written down about. */
    noted: () =>
      readdirSync(o.workspaces).flatMap((name) => (/^\.prj_\w+\.json$/.test(name) ? [name.slice(1, -5)] : [])),
    forget(project: string) {
      rmSync(fileOf(project), { force: true })
      notedAt.delete(project)
      looked.delete(project)
      known.delete(project)
    },
    async close() {
      clearInterval(timer)
      await Promise.all([...works.keys()].map(stop))
    },
  }
}

/** For a while after it failed it is not tried again: without npm every command would wait for that. */
const againSeconds = 5 * 60
/**
 * One at a time, also when several commands start together: whoever waited finds the packages there. In Perl,
 * which the system has and which can hold a lock that ends with it.
 */
const once = `use Fcntl ':flock'; use Errno;
my ($begun, $failed, @install) = @ARGV;
my ($lock, $late, $log) = map { "$ENV{HOME}/.tmp/aina-install$_" } '.lock', '.failed', '.log';
my $recent = sub { -e $late && time - (stat _)[9] < ${againSeconds} };
my $tell = sub {
  open(my $l, '<', $log);
  my @said = grep { !/^(Progress|\\s*$)/ } <$l>;
  print @said > 15 ? @said[-15 .. -1] : @said, "$failed\\n";
  exit;
};
$| = 1; print "$begun\\n" unless $recent->();
open(my $l, '>>', $lock) && flock($l, LOCK_EX);
exit if -e 'node_modules/.modules.yaml';
$tell->() if $recent->();
my $pid = fork;
if (defined $pid && !$pid) {
  open(STDIN, '<', '/dev/null'); open(STDOUT, '>', $log); open(STDERR, '>&', \\*STDOUT);
  exec { $install[0] } @install or exit 127;
}
my $slow;
$SIG{ALRM} = sub { $slow = 1; kill 'KILL', $pid }; alarm ${(installMinutes - 1) * 60};
1 while waitpid($pid, 0) == -1 && $!{EINTR};
exit if $? == 0;
# Being stopped, it loses npm first and everything else at once. That says nothing of the next time.
if ($slow || !($? & 127)) { sleep 1; open(my $f, '>', $late); close $f }
$tell->();`

/**
 * As the project itself would, through the same door and with less: no script of a package, no hook of the repo and
 * no settings from the home folder. Whether it works or not, the command after it runs.
 */
function installScript(pnpm: string): string {
  const { installing, notInstalled } = terminalWords.packages
  const argv = [pnpm, 'install', '--frozen-lockfile', '--ignore-scripts', '--ignore-pnpmfile', '--reporter=append-only']
  const words = [`[Aina] ${installing}`, `[Aina] ${notInstalled}`, ...argv].map(quoted).join(' ')
  return `(cd ~/app && XDG_CONFIG_HOME=/nonexistent exec /usr/bin/perl -e ${quoted(once)} ${words})\n`
}

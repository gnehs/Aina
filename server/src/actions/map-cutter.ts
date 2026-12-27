/**
 * Runs go-pmtiles, which cuts a piece out of the map of the world by reading only the parts it needs. It is a
 * program of its own that has to reach the network, so it is not one of isolate/'s children. Arguments go to
 * it as they are, never through a shell, and of Aina's environment it gets nothing.
 */
import type { MapArea } from '../core/maps'

export type Cut = MapArea & { readonly source: string }
export type CutterRun = {
  readonly signal: AbortSignal
  /** Where it may keep temporary files. */
  readonly folder: string
}

/** `network`: the map data could not be reached. The message says what the program said, for the log. */
export class CutterFailed extends Error {
  constructor(
    readonly why: 'network' | 'failed',
    message: string,
  ) {
    super(message)
  }
}

const unreachable = /dial |lookup |no such host|connection re(fused|set)|i\/o timeout|TLS handshake|unreachable|EOF$/i
const units: Readonly<Record<string, number>> = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }

async function pmtiles(
  program: string,
  args: readonly string[],
  run: CutterRun,
  heard?: (text: string) => void,
): Promise<string> {
  run.signal.throwIfAborted()
  const child = Bun.spawn([program, ...args], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: { HOME: run.folder, TMPDIR: run.folder },
  })
  const kill = () => child.kill('SIGKILL')
  run.signal.addEventListener('abort', kill, { once: true })
  try {
    const read = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder()
      let all = ''
      for await (const chunk of stream) {
        const text = decoder.decode(chunk, { stream: true })
        // The end of what came before too: a percentage may arrive in two pieces.
        heard?.(all.slice(-40) + text)
        all = (all + text).slice(-20_000)
      }
      return all
    }
    const [out, err, code] = await Promise.all([read(child.stdout), read(child.stderr), child.exited])
    run.signal.throwIfAborted()
    if (code !== 0) {
      const last =
        `${out}\n${err}`
          .trim()
          .split(/[\r\n]+/)
          .at(-1) ?? ''
      throw new CutterFailed(unreachable.test(last) ? 'network' : 'failed', last || `exit code ${code}`)
    }
    return `${out}\n${err}`
  } finally {
    run.signal.removeEventListener('abort', kill)
  }
}

const extractArgs = ({ source, bbox, maxzoom }: Cut, output: string) => [
  'extract',
  source,
  output,
  `--bbox=${bbox.join(',')}`,
  `--maxzoom=${maxzoom}`,
]

/** How large the file would be, without downloading it. */
export async function estimate(program: string, cut: Cut, run: CutterRun): Promise<number> {
  const said = await pmtiles(program, [...extractArgs(cut, `${run.folder}/estimate.pmtiles`), '--dry-run'], run)
  const size = said.match(/archive size of ([\d.]+) ([kMGT]?B)\b/)
  const unit = units[size?.[2] ?? '']
  if (!size || unit === undefined) throw new CutterFailed('failed', 'it did not say how large the area is')
  return Math.round(Number(size[1]) * unit)
}

export async function extract(
  program: string,
  cut: Cut,
  output: string,
  run: CutterRun,
  progress: (done: number) => void,
): Promise<void> {
  await pmtiles(program, extractArgs(cut, output), run, (text) => {
    const percent = [...text.matchAll(/fetching chunks\s+(\d{1,3})%/g)].at(-1)?.[1]
    if (percent !== undefined) progress(Math.min(1, Number(percent) / 100))
  })
}

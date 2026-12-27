/** A go-pmtiles that reaches no network: it does what `tell` last said, and writes down how it was run. */
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from './tmp'

type Does = {
  /** The size `--dry-run` answers with, as the program words it. */
  estimate?: string
  /** What the file it writes has after its first bytes. */
  content?: string
  /** It stops with this as its last line. */
  fail?: string
  /** An extract waits, a tenth of the way in, until `release`. */
  hold?: boolean
}

export type FakeRun = { readonly args: readonly string[]; readonly env: readonly string[] }

export function fakeCutter() {
  const dir = tempDir('aina-cutter')
  const program = join(dir, 'pmtiles')
  const orders = join(dir, 'orders.json')
  const log = join(dir, 'runs.jsonl')
  const go = join(dir, 'go')
  writeFileSync(
    program,
    `#!${process.execPath}
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, env: Object.keys(process.env).sort() }) + '\\n')
const does = JSON.parse(readFileSync(${JSON.stringify(orders)}, 'utf8'))
if (does.fail) {
  console.error('2026/01/01 00:00:00 extract.go: ' + does.fail)
  process.exit(1)
}
if (args.includes('--dry-run')) {
  console.error('Region tiles 95, result tile entries 90')
  console.error('Extract transferred 3 MB (overfetch 0.05) for an archive size of ' + (does.estimate ?? '2.9 MB'))
} else {
  writeFileSync(args[2], 'PMTiles\\x03')
  process.stderr.write('fetching chunks  10% |####|\\r')
  while (does.hold && !existsSync(${JSON.stringify(go)})) await Bun.sleep(5)
  writeFileSync(args[2], 'PMTiles\\x03' + (does.content ?? 'the map'))
  process.stderr.write('fetching chunks 100% |####|\\n')
}
`,
  )
  chmodSync(program, 0o755)
  const tell = (does: Does = {}) => {
    rmSync(go, { force: true })
    writeFileSync(orders, JSON.stringify(does))
  }
  tell()
  const runs = (): FakeRun[] =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : []
  return {
    program,
    tell,
    /** Lets a held extract finish. */
    release: () => writeFileSync(go, ''),
    runs,
    /** The extracts that downloaded something. */
    downloads: () => runs().filter((r) => !r.args.includes('--dry-run')),
  }
}

export const testSource = () => Promise.resolve('https://maps.invalid/world.pmtiles')

/** Waits for something another process brings about. */
export async function until(true_: () => boolean, what = 'it'): Promise<void> {
  for (let i = 0; !true_(); i++) {
    if (i > 2000) throw new Error(`${what} never happened`)
    await Bun.sleep(5)
  }
}

/**
 * The terminal program for a test, as a program of its own, as Aina has it: it waits for `ps` and for its own
 * check with everything else standing still, which in the test's process would hold up the tests beside it.
 * What it runs with is its argument (terminals.ts). It ends when nobody holds its stdin any more.
 */
import { hostConfig } from '../terminal/config'
import { startHost } from '../terminal/host'
import { createLinux } from '../terminal/linux'
import { createMacos } from '../terminal/macos'
import type { Sandbox } from '../terminal/sandbox'
import { limited } from './terminal'
import type { ProgramOptions, Said } from './terminals'

const {
  env,
  places,
  limits,
  changed,
  everyNameIsHere,
  sandbox: tried,
} = JSON.parse(process.argv[2] ?? '') as ProgramOptions
const say = (said: Said) => void process.stdout.write(`${JSON.stringify(said)}\n`)
const log = (message: string) => say({ log: message })

/** A pnpm that does not wait between its tries. */
const impatient = { pnpm_config_fetch_retry_mintimeout: '10', pnpm_config_fetch_retry_maxtimeout: '10' }

function watched(sandbox: Sandbox): Sandbox {
  let looks = 0
  return {
    ...sandbox,
    async open(...asked) {
      const place = await sandbox.open(...asked)
      return tried?.impatient ? { ...place, env: { ...place.env, ...impatient } } : place
    },
    within: (project, argv) =>
      sandbox.within(project, (home) => {
        const all = argv(home)
        if (all.at(-1) !== 'look') return all
        say({ look: true })
        return tried?.firstLookFails && !looks++ ? ['/usr/bin/env', 'PATH=/nowhere', ...all] : all
      }),
  }
}

const config = {
  ...limited(
    hostConfig(env, { ...places, self: [process.execPath, `${import.meta.dir}/../terminal/main.ts`] }),
    limits,
  ),
  runtime: places.runtime,
  ...changed,
  ...(everyNameIsHere
    ? { resolve: async (h: string) => (h.endsWith('.nowhere') ? [] : ['127.0.0.1']), mayOpen: () => true }
    : {}),
}
const own = { ...config, log }
const host = await startHost(config, watched(process.platform === 'darwin' ? createMacos(own) : createLinux(own)), log)
say({ ready: true })
for await (const _ of Bun.stdin.stream());
await host.stop()
process.exit(0)

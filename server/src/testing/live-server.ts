/** The real server (src/main.ts) in a process of its own, for tests that go the whole way. */

import { expect } from 'bun:test'
import { join } from 'node:path'

export type LiveServer = Awaited<ReturnType<typeof startLiveServer>>

export async function startLiveServer(
  dir: string,
  env: Record<string, string>,
  /** Around the command that starts it. */
  within: (command: string[]) => string[] = (command) => command,
) {
  const proc = Bun.spawn(within([process.execPath, join(import.meta.dir, '..', 'main.ts')]), {
    env: { ...process.env, AINA_LANGUAGE: 'zh-TW', AINA_DATA: dir, PORT: '0', AINA_ORIGIN: '', ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  let log = ''
  const read = async (from: ReadableStream<Uint8Array>) => {
    for await (const chunk of from) log += Buffer.from(chunk).toString()
  }
  void read(proc.stdout)
  void read(proc.stderr)
  // As long as a slow machine takes. One that failed to start is not waited for.
  for (let i = 0; i < 1200 && proc.exitCode === null && !/listening on (\S+)/.test(log); i++) await Bun.sleep(50)
  const base = log.match(/listening on (\S+)/)?.[1] ?? ''
  type Who = { readonly token: string } | { readonly cookie: string }
  const headersOf = (who: Who) =>
    'token' in who ? { authorization: `Bearer ${who.token}` } : { cookie: `aina_login=${who.cookie}`, origin: base }
  return {
    proc,
    base,
    log: () => log,
    headersOf,
    async call<T>(who: Who, name: string, input: object): Promise<Answer<T>> {
      const res = await fetch(`${base}/api/actions/${name}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headersOf(who) },
        body: JSON.stringify(input),
      })
      return (await res.json()) as Answer<T>
    },
  }
}
export type Answer<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

export async function until(what: () => boolean | Promise<boolean>, ms = 8_000) {
  const end = Date.now() + ms
  while (!(await what()) && Date.now() < end) await Bun.sleep(20)
  expect(await what()).toBe(true)
}

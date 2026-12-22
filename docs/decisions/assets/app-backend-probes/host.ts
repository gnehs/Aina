// 最小的執行程式：啟動、等它就緒、轉請求、關掉。Linux 上走終端機那條隔離步驟。
import { chmodSync, chownSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const linux = process.platform === 'linux'
const root = mkdtempSync(join(linux ? '/run' : tmpdir(), 'ab-'))
chmodSync(root, 0o711)
let next = 40_000
let steps: {
  apart(uid: number, argv: readonly string[]): { argv: readonly string[]; cwd: string; env: Record<string, string> }
} | null = null
if (linux && process.env.SANDBOX !== 'off') {
  const m = await import('/aina/server/src/terminal/linux-steps.ts' as string)
  steps = m.createSteps(m.findTools(), 200)
}
export type Backend = {
  pid: number
  dir: string
  exited: Promise<string>
  fetch(path: string, init?: RequestInit): Promise<Response>
  stop(): Promise<void>
}

/** `platform` 回答這個程序往外的請求。每個程序自己的 socket，所以平台從哪個 socket 收到就知道是誰。 */
export async function start(
  bundle: string,
  platform: ((request: Request) => Response | Promise<Response>) | null = null,
  flags: string[] = [],
): Promise<Backend> {
  const uid = next++
  const dir = join(root, String(uid))
  mkdirSync(dir, { mode: 0o700 })
  if (steps) chownSync(dir, uid, uid)
  const inSock = join(dir, 'in.sock')
  const outSock = join(dir, 'out.sock')
  const out = platform && Bun.serve({ unix: outSock, fetch: platform, idleTimeout: 60 })
  if (out && steps) {
    chownSync(outSock, uid, uid)
    chmodSync(outSock, 0o600)
  }
  const own = [
    process.execPath,
    ...flags,
    '--no-env-file',
    '--no-install',
    join(import.meta.dir, process.env.BOOT || 'boot.ts'),
    bundle,
    inSock,
    outSock,
  ]
  const s = steps?.apart(uid, own) ?? { argv: own, cwd: '/', env: { PATH: '/usr/bin:/bin' } }
  // 上限由核心執行：prlimit 放在最前面，後面每一步都繼承。
  const limits = linux && process.env.LIMITS ? ['/usr/bin/prlimit', ...process.env.LIMITS.split(' '), '--'] : []
  const child = Bun.spawn([...limits, ...s.argv], { cwd: s.cwd, env: s.env, stdio: ['ignore', 'pipe', 'inherit'] })
  const reader = child.stdout.getReader()
  const { value } = await reader.read()
  if (!value) throw new Error(`did not start: ${await child.exited}`)
  // unshare 之後都是 exec，所以 pid 不變。
  return {
    pid: child.pid,
    dir,
    fetch: (path, init) => fetch(`http://app${path}`, { ...init, unix: inSock } as RequestInit),
    exited: child.exited.then(() => child.signalCode ?? `code ${child.exitCode}`),
    async stop() {
      child.kill('SIGKILL')
      await child.exited
      cpuMs += Number(child.resourceUsage()?.cpuTime.total ?? 0) / 1000
      await out?.stop(true)
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
/** 結束的程序一共用了多少 CPU。 */
export let cpuMs = 0
export const cleanup = () => rmSync(root, { recursive: true, force: true })
export const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? Number.NaN
}
export const stat = (xs: number[]) =>
  `中位 ${quantile(xs, 0.5).toFixed(1)}，p95 ${quantile(xs, 0.95).toFixed(1)}，範圍 ${Math.min(...xs).toFixed(1)} 到 ${Math.max(...xs).toFixed(1)}（n=${xs.length}）`

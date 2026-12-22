/**
 * The browser program's own entry. Beside aina in compose (`AINA_BROWSER_SOCKET` names the shared socket),
 * or started by aina with the same settings, in which case it ends when aina does.
 */
import { join } from 'node:path'
import { hostConfig, hostsOf } from './config'
import { startHost } from './host'

const child = process.argv.includes('--child')
const socket = process.env.AINA_BROWSER_SOCKET
if (!socket) throw new Error('AINA_BROWSER_SOCKET is required')
const config = hostConfig(process.env, {
  users: process.env.AINA_BROWSER_USERS ?? join(process.env.AINA_DATA ?? 'data', 'users'),
  socket,
  denyHosts: hostsOf(process.env.AINA_ORIGIN, process.env.AINA_APP_ORIGIN),
})
const host = await startHost(config)
console.error(config.chromium ? `browser program ready: ${config.chromium}` : 'browser program: no Chromium found')

let leaving = false
async function leave() {
  if (leaving) return
  leaving = true
  setTimeout(() => process.exit(1), 8_000).unref()
  await host.stop()
  process.exit(0)
}
process.on('exit', () => host.kill())
process.on('SIGTERM', leave)
process.on('SIGINT', leave)
if (child) {
  host.whenDisconnected(() => void leave())
  // aina holds the other end of stdin: it closes when aina is gone, even before it ever connected.
  process.stdin.on('end', leave)
  process.stdin.resume()
}

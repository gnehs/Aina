/**
 * The browser program's own entry. Beside aina in compose (`AINA_BROWSER_SOCKET` names the shared socket),
 * or started by aina with the same settings, in which case it ends when aina does.
 */
import { join } from 'node:path'
import { untilStopped } from '../programs/serve'
import { hostConfig } from './config'
import { startHost } from './host'

const socket = process.env.AINA_BROWSER_SOCKET
if (!socket) throw new Error('AINA_BROWSER_SOCKET is required')
const config = hostConfig(process.env, {
  users: process.env.AINA_BROWSER_USERS ?? join(process.env.AINA_DATA ?? 'data', 'users'),
  socket,
})
untilStopped(await startHost(config))

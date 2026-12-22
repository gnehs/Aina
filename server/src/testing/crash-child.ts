// Runs one action in a fresh process so a failpoint (AINA_FAILPOINT) can SIGKILL it mid-way.
// Usage: bun crash-child.ts <dataDir> <json: { userId, action, input }>
import { openAina } from '../app'
import { sessionFromLogin, startLogin } from '../auth/logins'
import type { UserId } from '../core/ids'

const [dir, json] = process.argv.slice(2)
if (!dir || !json) throw new Error('usage: crash-child.ts <dataDir> <json>')
const { userId, action, input } = JSON.parse(json) as { userId: UserId; action: string; input: unknown }

const aina = openAina(dir)
const login = startLogin(aina.aina, userId, { kind: 'link' }, { userAgent: null, ip: null, devices: [] })
const session = sessionFromLogin(aina.aina, login, { kind: 'web' })
const def = aina.registry.byName(action)
if (!session || !def) throw new Error('no session or no such action')
const outcome = await aina.invoke(def, session, input)
if (!outcome.ok) throw new Error(JSON.stringify(outcome.error))
await aina.deletion.settle()
aina.close()

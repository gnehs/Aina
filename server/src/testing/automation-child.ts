// Runs one round of the automations in a fresh process so a failpoint can SIGKILL it mid-way.
// Usage: bun automation-child.ts <dataDir> <json: { now, allow, hook? }>
import { allowedPrivately } from '../actions/outbound'
import { openAina } from '../app'

const [dir, json] = process.argv.slice(2)
if (!dir || !json) throw new Error('usage: automation-child.ts <dataDir> <json>')
const { now, allow, hook } = JSON.parse(json) as {
  now: string
  allow: string
  hook?: { id: string; secret: string; headers: Record<string, string>; body: string }
}
const { automation } = openAina(dir, {
  now: () => new Date(now),
  outbound: { allowPrivate: allowedPrivately({ AINA_AUTOMATION_ALLOW_PRIVATE: allow }) },
})
if (hook) automation.hook.receive(hook.id, hook.secret, new Headers(hook.headers), Buffer.from(hook.body))
automation.tick()
await automation.idle()

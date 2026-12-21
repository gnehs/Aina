// Runs one write in a fresh process so a failpoint (AINA_FAILPOINT) can SIGKILL it mid-way.
// Usage: bun crash-child.ts <dataDir> <json: { userId, projectId, nodeId, basis, title }>
import { openAina } from '../app'
import { humanSession } from '../auth/session'
import { commit } from '../changes/committer'
import type { NodeId, ProjectId, Rev, UserId } from '../core/ids'
import { nodesTable } from '../core/nodes'

const [dir, json] = process.argv.slice(2)
if (!dir || !json) throw new Error('usage: crash-child.ts <dataDir> <json>')
const input = JSON.parse(json) as { userId: UserId; projectId: ProjectId; nodeId: NodeId; basis: Rev; title: string }

const aina = openAina(dir)
const session = humanSession(aina.aina, input.userId, { kind: 'web' })
if (!session) throw new Error('no session')
const h = aina.gate.open(session, input.projectId, { mode: 'write', role: 'use' })
if (!h.ok) throw new Error(h.error.code)
commit(
  h.value,
  {
    action: 'tree.rename_node',
    actor: { kind: 'human', userId: input.userId, name: 'crash' },
    actorKey: `user:${input.userId}`,
    via: { kind: 'web' },
    reason: null,
    reasonIsClaim: false,
    taskId: null,
    model: null,
    dryRun: false,
  },
  input.basis,
  (tx) => tx.put(nodesTable, { ...tx.node(input.nodeId), title: input.title }),
)
aina.close()

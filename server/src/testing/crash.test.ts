import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { commit } from '../changes/committer'
import { type NodeId, newId, type ProjectId, type Rev } from '../core/ids'
import { nodesTable } from '../core/nodes'
import { eraseTable } from '../core/table'
import { storeOf } from '../gate/gate'
import type { Failpoint } from '../store/failpoint'
import { logInvariantProblems } from './invariant'
import { cleanupTempDirs } from './tmp'
import { createWorld, type TestUser, type World } from './world'

afterEach(cleanupTempDirs)

const tracked = [eraseTable(nodesTable)]
const seedMeta = {
  action: 'seed',
  actor: { kind: 'human', userId: 'usr_seed', name: 'seed' },
  actorKey: 'user:usr_seed',
  via: { kind: 'web' },
  reason: null,
  reasonIsClaim: false,
  taskId: null,
  model: null,
  dryRun: false,
} as const

async function setup(): Promise<{ w: World; ann: TestUser; project: ProjectId; node: NodeId; basis: Rev }> {
  const w = createWorld()
  const ann = w.user('小安')
  const project = await w.createProject(ann)
  const node = newId.node()
  const h = w.aina.gate.open(ann.session, project, { mode: 'write', role: 'use' })
  if (!h.ok) throw new Error(h.error.code)
  const r = commit(h.value, seedMeta, null, (tx) =>
    tx.put(nodesTable, {
      id: node,
      parent_id: null,
      kind: 'doc',
      title: '原本',
      icon: null,
      pos: 'm',
      agent_hidden: 0,
      deleted_at: null,
    }),
  )
  w.close()
  return { w, ann, project, node, basis: r.receipt?.rev as Rev }
}

function killAt(w: World, point: Failpoint, input: object) {
  const child = Bun.spawnSync(['bun', join(import.meta.dir, 'crash-child.ts'), w.dir, JSON.stringify(input)], {
    env: { ...process.env, AINA_FAILPOINT: point },
    stderr: 'pipe',
  })
  expect({ signal: child.signalCode, stderr: child.stderr.toString() }).toEqual({ signal: 'SIGKILL', stderr: '' })
}

function afterRestart(w: World, ann: TestUser, project: ProjectId) {
  w.reopen()
  const h = w.aina.gate.open(ann.session, project, { mode: 'read', role: 'view' })
  if (!h.ok) throw new Error(h.error.code)
  const renames = storeOf(h.value).log.get<{ n: number }>(
    "SELECT count(*) AS n FROM changes WHERE action = 'tree.rename_node'",
  )?.n
  return { h: h.value, renames }
}

for (const [point, landed] of [
  ['commit.before_commit', false],
  ['commit.after_commit', true],
  ['drain.after_log_insert', true],
] as const) {
  test(`killed at ${point}: every written row has exactly one log record after restart`, async () => {
    const { w, ann, project, node, basis } = await setup()
    killAt(w, point, { userId: ann.id, projectId: project, nodeId: node, basis, title: '改過' })
    const { h, renames } = afterRestart(w, ann, project)
    expect({ title: h.view().node(node).title, renames }).toEqual(
      landed ? { title: '改過', renames: 1 } : { title: '原本', renames: 0 },
    )
    expect(logInvariantProblems(h, tracked)).toEqual([])
    w.close()
  })
}

/** What a write that takes a while is asked again before it is done, whatever way it came. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { NodeId, ProjectId } from '../core/ids'
import { createNode } from '../testing/apps'
import { inNextWrite } from '../testing/mid-write'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestAgent, type TestUser, type World } from '../testing/world'

let w: World
let ann: TestUser
let project: ProjectId
let page: NodeId
beforeAll(async () => {
  w = createWorld()
  ann = w.user('小安')
  project = await w.createProject(ann)
  page = await createNode(w, ann.session, project, 'doc', '行程')
})
afterAll(() => {
  w.close()
  cleanupTempDirs()
})

describe('what is taken from an agent while what it wrote is parsed: nothing is written', () => {
  const ways: [string, (agent: TestAgent) => void][] = [
    [
      'the token it came with, and it has another',
      (agent) => {
        const [first] = w.aina.aina.tokensOf(agent.id)
        w.agentToken(agent)
        if (first) w.aina.aina.revokeToken(first.id)
      },
    ],
    ['the agent', (agent) => w.aina.aina.revokeAgent(agent.id)],
    ['writing in the project', () => w.letAgents(ann, project, 'read')],
    ['the project', () => w.letAgents(ann, project, 'private')],
  ]
  for (const [what, take] of ways) {
    test(what, async () => {
      w.letAgents(ann, project, 'write')
      const agent = w.agent(ann, what)
      const session = w.agentSession(agent)
      const write = async (value: string) => {
        const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
        const input = { projectId: project, basis, nodeId: page, afterBlockId: null, markdown: value, reason: '測試' }
        return w.invoke(session, 'doc.insert_blocks', input)
      }
      expect((await write('之前')).ok).toBe(true)
      inNextWrite(w.aina.gate, () => take(agent))
      const refused = await write('之後')
      expect(refused.ok ? null : refused.error.code).toBe(what === 'writing in the project' ? 'forbidden' : 'not_found')
      const { markdown } = await w.ok<{ markdown: string }>(ann.session, 'doc.read', {
        projectId: project,
        nodeId: page,
      })
      expect(markdown).toContain('之前')
      expect(markdown).not.toContain('之後')
    })
  }
})

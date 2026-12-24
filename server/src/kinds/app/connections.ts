/** An app's connections to other services, on its node: for people only (docs/decisions/28). */
import { defineAction } from '../../actions/define'
import { idPrefix } from '../../core/ids'
import { NodeIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'

const t = text.appConnections.actions
const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const target = { projectId: ProjectIdSchema, nodeId: NodeIdSchema }
const named = { ...target, name: z.string().max(40) }
/** As `connections` gave it, so what is agreed to or pasted for is what was on the screen. */
const detail = z.string().max(1_000)
const example = { projectId: exampleProject, nodeId: exampleNode, name: 'immich' }
const exampleDetail = '["http://192.168.1.20:2283","each","x-api-key","",false]'

const byPerson = { mcp: null, humanOnly: true, scope: 'project', effect: 'platform' } as const
const owners = { ...byPerson, mode: 'manage', role: 'owner', mutates: true } as const
/** Anyone who opens the app, for their own key: nothing of the project is written. */
const members = { ...byPerson, mode: 'read', role: 'view' } as const

export const listConnections = defineAction({
  ...members,
  mutates: false,
  name: 'apps.connections',
  summary: t.list,
  input: z.object(target),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run: ({ handle, services }, input) => services.appConnections.list(handle, input.nodeId),
})

export const agreeConnection = defineAction({
  ...owners,
  name: 'apps.agree_connection',
  summary: t.agree,
  input: z.object({ ...named, detail }),
  example: { ...example, detail: exampleDetail },
  run: ({ handle, meta, services }, i) => services.appConnections.agree(handle, meta, i.nodeId, i.name, i.detail),
})

export const withdrawConnection = defineAction({
  ...owners,
  name: 'apps.withdraw_connection',
  summary: t.withdraw,
  input: z.object(named),
  example,
  run: ({ handle, meta, services }, i) => services.appConnections.withdraw(handle, meta, i.nodeId, i.name),
})

export const setConnectionKey = defineAction({
  ...members,
  mutates: true,
  name: 'apps.set_connection_key',
  summary: t.setKey,
  input: z.object({ ...named, detail, value: z.string().max(10_000) }),
  example: { ...example, detail: exampleDetail, value: 'example-key-0000' },
  run: ({ handle, services }, input) => services.appConnections.setKey(handle, input),
})

export const removeConnectionKey = defineAction({
  ...members,
  mutates: true,
  name: 'apps.remove_connection_key',
  summary: t.removeKey,
  input: z.object({ ...named, whose: z.enum(['mine', 'shared']) }),
  example: { ...example, whose: 'mine' },
  run: ({ handle, services }, i) => services.appConnections.removeKey(handle, i.nodeId, i.name, i.whose),
})

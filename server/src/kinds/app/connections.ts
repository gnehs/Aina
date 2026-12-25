/**
 * An app's connections to other services, on its node (docs/decisions/28, 65). What is given to one is for
 * people; an agent may only suggest which item.
 */
import { defineAction } from '../../actions/define'
import { idPrefix } from '../../core/ids'
import { NodeIdSchema, ProjectIdSchema, SecretIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'

const t = text.appConnections.actions
const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const target = { projectId: ProjectIdSchema, nodeId: NodeIdSchema }
const named = { ...target, name: z.string().max(40) }
/** As `connections` gave it, so what is pasted for is what was on the screen. */
const detail = z.string().max(1_000)
const example = { projectId: exampleProject, nodeId: exampleNode, name: 'immich' }
const exampleDetail = '["http://192.168.1.20:2283","each","x-api-key","",false]'

const byPerson = { mcp: null, humanOnly: true, scope: 'project', effect: 'platform' } as const
/** Anyone who opens the app, for their own key or login: nothing of the project is written. */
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

export const setConnectionKey = defineAction({
  ...members,
  mutates: true,
  name: 'apps.set_connection_key',
  summary: t.setKey,
  input: z.object({ ...named, detail, value: z.string().max(10_000), write: z.boolean() }),
  example: { ...example, detail: exampleDetail, value: 'example-key-0000', write: false },
  run: ({ handle, meta, services }, input) => services.appConnections.setKey(handle, meta, input),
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

export const setConnectionLogin = defineAction({
  ...members,
  mutates: true,
  name: 'apps.set_connection_login',
  summary: t.setLogin,
  input: z.object({ ...named, detail, secretId: SecretIdSchema }),
  example: {
    ...{ ...example, name: 'einvoice', detail: '["https://www.example.com",null,null,null,true,"project"]' },
    secretId: `${idPrefix.secret}01JEXAMPLE0000000000000000`,
  },
  run: ({ handle, meta, services }, input) => services.appConnections.setLogin(handle, meta, input),
})

export const suggestLogin = defineAction({
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'develop',
  mutates: true,
  impact: 'adds',
  name: 'apps.suggest_login',
  summary: t.suggestLogin,
  mcp: { tool: 'suggest_login' },
  input: z.object({ ...named, secretId: SecretIdSchema, note: z.string().trim().min(1).max(200) }),
  example: {
    ...{ ...example, name: 'einvoice' },
    secretId: `${idPrefix.secret}01JEXAMPLE0000000000000000`,
    note: text.examples.suggestion,
  },
  run: ({ handle, services }, input) => services.appConnections.suggest(handle, input),
})

export const removeConnectionLogin = defineAction({
  ...members,
  mutates: true,
  name: 'apps.remove_connection_login',
  summary: t.removeLogin,
  input: z.object({ ...named, whose: z.enum(['mine', 'shared']) }),
  example: { ...example, name: 'einvoice', whose: 'mine' },
  run: ({ handle, services }, i) => services.appConnections.removeLogin(handle, i.nodeId, i.name, i.whose),
})

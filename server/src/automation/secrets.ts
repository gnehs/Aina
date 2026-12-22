/** Secrets, and the one way to use them: aina sends the request. People keep them; agents name them. */
import { defineAction } from '../actions/define'
import { secretPolicy } from '../actions/secrets'
import { callMethods } from '../core/automation'
import { idPrefix } from '../core/ids'
import { ProjectIdSchema, SecretIdSchema, z } from '../core/schema'
import { text } from '../core/text'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleSecret = `${idPrefix.secret}01JEXAMPLE0000000000000000`
const said = text.secrets.actions

const project = { projectId: ProjectIdSchema }
const byPerson = { mcp: null, humanOnly: true } as const
const own = { ...byPerson, scope: 'account' } as const
const ofProject = { ...byPerson, scope: 'project', effect: 'platform' } as const

const secret = {
  secretId: SecretIdSchema.optional(),
  name: z.string().trim().min(1).max(64),
  sites: z.array(z.string().trim().max(300)).max(secretPolicy.maxSites),
  header: z.string().trim().max(100),
  prefix: z.string().max(50),
  value: z.string().max(secretPolicy.maxChars).optional(),
}
const exampleInput = {
  name: 'Example API',
  sites: ['api.example.com'],
  header: 'Authorization',
  prefix: 'Bearer ',
  value: 'example-value',
}

export const mySecrets = defineAction({
  ...own,
  name: 'secrets.mine',
  summary: said.mine,
  mutates: false,
  input: z.object({}),
  example: {},
  run: ({ session, services }) => services.secrets.mine(session),
})

export const saveMySecret = defineAction({
  ...own,
  name: 'secrets.save_mine',
  summary: said.saveMine,
  mutates: true,
  input: z.object(secret),
  example: exampleInput,
  run: ({ session, services }, i) => services.secrets.save(session, i),
})

export const deleteMySecret = defineAction({
  ...own,
  name: 'secrets.delete_mine',
  summary: said.deleteMine,
  mutates: true,
  input: z.object({ secretId: SecretIdSchema }),
  example: { secretId: exampleSecret },
  run: ({ session, services }, i) => services.secrets.remove(session, i.secretId),
})

export const projectSecrets = defineAction({
  ...ofProject,
  name: 'secrets.of_project',
  summary: said.ofProject,
  mode: 'read',
  role: 'view',
  mutates: false,
  input: z.object(project),
  example: { projectId: exampleProject },
  run: ({ handle, services }) => services.secrets.list(handle),
})

export const saveProjectSecret = defineAction({
  ...ofProject,
  name: 'secrets.save_project',
  summary: said.saveProject,
  mode: 'write',
  role: 'owner',
  mutates: true,
  input: z.object({ ...project, ...secret }),
  example: { projectId: exampleProject, ...exampleInput },
  run: ({ handle, meta, services }, i) => services.secrets.save(handle, meta, i),
})

export const deleteProjectSecret = defineAction({
  ...ofProject,
  name: 'secrets.delete_project',
  summary: said.deleteProject,
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ ...project, secretId: SecretIdSchema }),
  example: { projectId: exampleProject, secretId: exampleSecret },
  run: ({ handle, meta, services }, i) => services.secrets.remove(handle, meta, i.secretId),
})

const forAgents = { scope: 'account', availableTo: (a: { kind: string }) => a.kind === 'agent' } as const

export const listSecrets = defineAction({
  ...forAgents,
  name: 'secrets.list',
  summary: said.list,
  mcp: { tool: 'list_secrets' },
  mutates: false,
  input: z.object({}),
  example: {},
  run: ({ session, services }) => services.secrets.forAgent(session),
})

export const sendRequest = defineAction({
  ...forAgents,
  name: 'secrets.send',
  summary: said.send,
  mcp: { tool: 'send_request' },
  mutates: true,
  input: z.object({
    secretId: SecretIdSchema,
    method: z.enum(callMethods),
    url: z.string().trim().min(1).max(2_000),
    headers: z.record(z.string().max(100), z.string().max(2_000)).optional(),
    body: z.string().max(1_000_000).optional(),
  }),
  example: { secretId: exampleSecret, method: 'GET', url: 'https://api.example.com/v1/items' },
  run: ({ session, services }, i) => services.secrets.send(session, i),
})

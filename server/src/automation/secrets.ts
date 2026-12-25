/**
 * The password manager (docs/decisions/65). People keep items; agents use those they were let to: `send_request`
 * sends a key, and `browser_act` fills in a field (kinds/browser/actions.ts).
 */
import { defineAction } from '../actions/define'
import { callMethods } from '../core/automation'
import { idPrefix } from '../core/ids'
import { ProjectIdSchema, SecretIdSchema, z } from '../core/schema'
import { fieldKinds, fieldRoles, secretLimits as limits, secretKinds } from '../core/secret-fields'
import { text } from '../core/text'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleSecret = `${idPrefix.secret}01JEXAMPLE0000000000000000`
const said = text.secrets.actions

const project = { projectId: ProjectIdSchema }
const byPerson = { mcp: null, humanOnly: true } as const
const own = { ...byPerson, scope: 'account' } as const
const ofProject = { ...byPerson, scope: 'project', effect: 'platform' } as const

const newItem = {
  kind: z.enum(secretKinds),
  name: z.string().trim().min(1).max(64),
  sites: z.array(z.string().trim().max(300)).max(limits.sites).nullable(),
  agents: z.boolean(),
  fields: z
    .array(
      z.object({
        id: z.string().max(40).optional(),
        name: z.string().max(limits.fieldNameChars),
        kind: z.enum(fieldKinds),
        role: z.enum(fieldRoles).nullable().optional(),
        value: z.string().max(limits.maxKeyChars).optional(),
      }),
    )
    .max(limits.fields),
  header: z.string().trim().max(100).optional(),
  prefix: z.string().max(50).optional(),
}
const item = {
  ...newItem,
  secretId: SecretIdSchema.optional(),
  agreed: z.array(z.string().max(300)).max(1_000).optional(),
}
const exampleItem = {
  kind: 'login' as const,
  name: 'Example',
  sites: ['www.example.com'],
  agents: true,
  fields: [
    { name: 'username', kind: 'text' as const, role: 'username' as const, value: 'ann@example.com' },
    { name: 'password', kind: 'hidden' as const, role: 'password' as const, value: 'example-password' },
  ],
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

export const allSecrets = defineAction({
  ...own,
  name: 'secrets.all',
  summary: said.all,
  mutates: false,
  input: z.object({}),
  example: {},
  run: ({ session, services }) => services.secrets.all(session),
})

export const saveSecretToProjects = defineAction({
  ...own,
  name: 'secrets.save_to_projects',
  summary: said.saveToProjects,
  mutates: true,
  input: z.object({ projectIds: z.array(ProjectIdSchema).min(1).max(limits.projects), ...newItem }),
  example: { projectIds: [exampleProject], ...exampleItem },
  run: ({ session, meta, services }, i) => services.secrets.saveToProjects(session, meta, i),
})

export const saveMySecret = defineAction({
  ...own,
  name: 'secrets.save_mine',
  summary: said.saveMine,
  mutates: true,
  input: z.object(item),
  example: exampleItem,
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
  input: z.object({ ...project, ...item }),
  example: { projectId: exampleProject, ...exampleItem },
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
  input: z.object({ secretId: SecretIdSchema.optional() }),
  example: {},
  run: ({ session, services }, i) => services.secrets.forAgent(session, i.secretId ?? null),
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

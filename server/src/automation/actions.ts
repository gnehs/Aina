/**
 * Schedules and webhooks. The tools are for agents that may develop in the project; letting something
 * wake an agent, and letting a project send somewhere new, are for people only.
 */
import { defineAction } from '../actions/define'
import { callMethods } from '../core/automation'
import { idPrefix } from '../core/ids'
import { AgentIdSchema, ProjectIdSchema, RunIdSchema, SecretIdSchema, TriggerIdSchema, z } from '../core/schema'
import { text } from '../core/text'

const example = (prefix: string) => `${prefix}01JEXAMPLE0000000000000000`
const exampleProject = example(idPrefix.project)
const exampleTrigger = example(idPrefix.trigger)
const exampleAgent = example(idPrefix.agent)
const said = text.automation.actions

const project = { projectId: ProjectIdSchema }
const develop = { scope: 'project', effect: 'platform', role: 'develop' } as const
const reads = { ...develop, mode: 'read', mutates: false } as const
const writes = { ...develop, mode: 'write', mutates: true } as const
const byPerson = { mcp: null, humanOnly: true } as const

export const TriggerNameSchema = z.string().trim().min(1).max(100)
const SourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('cron'), cron: z.string().max(200), timezone: z.string().max(64).optional() }),
  z.strictObject({ kind: z.literal('webhook') }),
])
const ActionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('wake'),
    agentId: AgentIdSchema,
    message: z.string().trim().min(1).max(8_000),
  }),
  z.strictObject({
    kind: z.literal('call'),
    method: z.enum(callMethods),
    url: z.string().trim().min(1).max(2_000),
    headers: z.record(z.string().max(100), z.string().max(2_000)).optional(),
    body: z.string().max(64_000).optional(),
    forward: z.boolean().optional(),
    secretId: SecretIdSchema.optional(),
  }),
])

export const listTriggers = defineAction({
  ...reads,
  name: 'automation.list',
  summary: said.list,
  mcp: { tool: 'list_triggers' },
  input: z.object(project),
  example: { projectId: exampleProject },
  run: ({ handle, services }) => services.automation.list(handle),
})

export const saveTrigger = defineAction({
  ...writes,
  name: 'automation.save',
  summary: said.save,
  mcp: { tool: 'save_trigger' },
  input: z.object({
    ...project,
    triggerId: TriggerIdSchema.optional(),
    name: TriggerNameSchema,
    source: SourceSchema,
    action: ActionSchema,
  }),
  example: {
    projectId: exampleProject,
    name: '每天早上查票價',
    source: { kind: 'cron', cron: '0 7 * * *', timezone: 'Asia/Taipei' },
    action: { kind: 'wake', agentId: exampleAgent, message: '查今天的票價，寫進「票價」資料庫。' },
  },
  run: ({ handle, meta, services }, i) => services.automation.save(handle, meta, i),
})

export const deleteTrigger = defineAction({
  ...writes,
  name: 'automation.delete',
  summary: said.remove,
  mcp: { tool: 'delete_trigger' },
  input: z.object({ ...project, triggerId: TriggerIdSchema }),
  example: { projectId: exampleProject, triggerId: exampleTrigger },
  run: ({ handle, meta, services }, i) => services.automation.remove(handle, meta, i.triggerId),
})

export const pauseTriggers = defineAction({
  ...writes,
  name: 'automation.set_paused',
  summary: said.setPaused,
  mcp: { tool: 'pause_triggers' },
  input: z.object({ ...project, triggerIds: z.array(TriggerIdSchema).min(1).max(50), paused: z.boolean() }),
  example: { projectId: exampleProject, triggerIds: [exampleTrigger], paused: true },
  run: ({ handle, meta, services }, i) => services.automation.setPaused(handle, meta, i.triggerIds, i.paused),
})

export const runTrigger = defineAction({
  ...writes,
  name: 'automation.run',
  summary: said.run,
  mcp: { tool: 'run_trigger' },
  input: z.object({ ...project, triggerId: TriggerIdSchema, runId: RunIdSchema.optional() }),
  example: { projectId: exampleProject, triggerId: exampleTrigger },
  run: ({ handle, services }, i) => services.automation.run(handle, i),
})

export const listRuns = defineAction({
  ...reads,
  name: 'automation.runs',
  summary: said.runs,
  mcp: { tool: 'list_runs' },
  input: z.object({
    ...project,
    triggerId: TriggerIdSchema,
    before: RunIdSchema.optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }),
  example: { projectId: exampleProject, triggerId: exampleTrigger },
  run: ({ handle, services }, i) => services.automation.runs(handle, i),
})

export const getRun = defineAction({
  ...reads,
  name: 'automation.run_detail',
  summary: said.runDetail,
  mcp: { tool: 'get_run' },
  input: z.object({ ...project, runId: RunIdSchema }),
  example: { projectId: exampleProject, runId: example(idPrefix.run) },
  run: ({ handle, services }, i) => services.automation.runDetail(handle, i.runId),
})

export const previewSchedule = defineAction({
  ...reads,
  ...byPerson,
  name: 'automation.preview',
  summary: said.preview,
  input: z.object({ ...project, cron: z.string().max(200), timezone: z.string().max(64) }),
  example: { projectId: exampleProject, cron: '0 7 * * *', timezone: 'Asia/Taipei' },
  run: ({ services }, i) => services.automation.preview(i.cron, i.timezone),
})

export const pauseAll = defineAction({
  ...writes,
  ...byPerson,
  name: 'automation.pause_all',
  summary: said.pauseAll,
  input: z.object({ ...project, paused: z.boolean() }),
  example: { projectId: exampleProject, paused: true },
  run: ({ handle, meta, services }, i) => services.automation.pauseAll(handle, meta, i.paused),
})

export const hookAddress = defineAction({
  ...writes,
  ...byPerson,
  name: 'automation.address',
  summary: said.address,
  input: z.object({ ...project, triggerId: TriggerIdSchema, renew: z.boolean() }),
  example: { projectId: exampleProject, triggerId: exampleTrigger, renew: false },
  run: ({ handle, meta, services }, i) => services.automation.address(handle, meta, i.triggerId, i.renew),
})

export const hookSignature = defineAction({
  ...writes,
  ...byPerson,
  name: 'automation.set_signature',
  summary: said.setSignature,
  input: z.object({
    ...project,
    triggerId: TriggerIdSchema,
    signature: z
      .strictObject({ header: z.string().trim().max(100), key: z.string().trim().min(8).max(500).optional() })
      .nullable(),
  }),
  example: { projectId: exampleProject, triggerId: exampleTrigger, signature: { header: 'x-hub-signature-256' } },
  run: ({ handle, meta, services }, i) => services.automation.setSignature(handle, meta, i.triggerId, i.signature),
})

export const setAutomationSite = defineAction({
  ...writes,
  ...byPerson,
  role: 'owner',
  name: 'automation.set_site',
  summary: said.setSite,
  input: z.object({ ...project, site: z.string().trim().min(1).max(300), allowed: z.boolean() }),
  example: { projectId: exampleProject, site: 'api.example.com', allowed: true },
  run: ({ handle, meta, services }, i) => services.automation.setSite(handle, meta, i),
})

const own = { ...byPerson, scope: 'account' } as const

export const agentWakes = defineAction({
  ...own,
  name: 'agents.wakes',
  summary: said.wakes,
  mutates: false,
  input: z.object({}),
  example: {},
  run: ({ session, services }) => services.automation.wakes(session),
})

export const setAgentWake = defineAction({
  ...own,
  name: 'agents.set_wake',
  summary: said.setWake,
  mutates: true,
  input: z.object({
    agentId: AgentIdSchema,
    url: z.string().trim().max(2_000).nullable(),
    token: z.string().trim().min(8).max(2_000).nullable().optional(),
  }),
  example: { agentId: exampleAgent, url: 'https://agent.example.com/hooks/wake' },
  run: ({ session, services }, i) => services.automation.setWake(session, i),
})

export const allowWake = defineAction({
  ...own,
  name: 'agents.allow_wake',
  summary: said.allowWake,
  mutates: true,
  input: z.object({ triggerId: TriggerIdSchema, allowed: z.boolean() }),
  example: { triggerId: exampleTrigger, allowed: true },
  run: ({ session, meta, services }, i) => services.automation.consent(session, meta, i),
})

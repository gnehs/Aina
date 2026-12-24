/**
 * Each person's agents and their tokens (spec §11). People only and never MCP tools: an agent cannot
 * mint tokens, widen what it may do, or see another agent. Someone else's agent or token is not_found.
 */
import { defineAction } from '../actions/define'
import { agentAccesses, agentScopes } from '../core/access'
import { idPrefix } from '../core/ids'
import {
  AgentIdSchema,
  AgentNameSchema,
  PersonaIdSchema,
  ProjectIdSchema,
  TitleSchema,
  TokenIdSchema,
  z,
} from '../core/schema'
import { text } from '../core/text'

const exampleAgent = `${idPrefix.agent}01JEXAMPLE0000000000000000`
const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleToken = `${idPrefix.token}01JEXAMPLE0000000000000000`
const examplePersona = `${idPrefix.persona}01JEXAMPLE0000000000000000`
/** As the person typed it. auth/connect.ts reads what it means; a wrong one is simply not found. */
const ConnectCodeSchema = z.string().min(1).max(40)

export const listAgents = defineAction({
  name: 'agents.list',
  summary: text.actions.listAgents,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.agents.list(ctx.session),
})

export const createAgent = defineAction({
  name: 'agents.create',
  summary: text.actions.createAgent,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ name: AgentNameSchema }),
  example: { name: 'Rakazo' },
  run: (ctx, input) => ctx.services.agents.create(ctx.session, input.name),
})

export const updateAgent = defineAction({
  name: 'agents.update',
  summary: text.actions.updateAgent,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({
    agentId: AgentIdSchema,
    name: AgentNameSchema,
    canCreateProjects: z.boolean(),
    canBrowse: z.boolean(),
  }),
  example: { agentId: exampleAgent, name: 'Rakazo', canCreateProjects: true, canBrowse: true },
  run: (ctx, input) => ctx.services.agents.update(ctx.session, input),
})

export const setAgentScope = defineAction({
  name: 'agents.set_scope',
  summary: text.actions.setAgentScope,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ agentId: AgentIdSchema, scope: z.enum(agentScopes) }),
  example: { agentId: exampleAgent, scope: 'listed' },
  run: (ctx, input) => ctx.services.agents.setScope(ctx.session, input),
})

export const setAgentProjectAccess = defineAction({
  name: 'agents.set_project_access',
  summary: text.actions.setAgentProjectAccess,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ agentId: AgentIdSchema, projectId: ProjectIdSchema, access: z.enum(agentAccesses) }),
  example: { agentId: exampleAgent, projectId: exampleProject, access: 'read' },
  run: (ctx, input) => ctx.services.agents.setProjectAccess(ctx.session, input),
})

export const revokeAgent = defineAction({
  name: 'agents.revoke',
  summary: text.actions.revokeAgent,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ agentId: AgentIdSchema }),
  example: { agentId: exampleAgent },
  run: (ctx, input) => ctx.services.agents.revoke(ctx.session, input.agentId),
})

export const removeAgentAvatar = defineAction({
  name: 'agents.remove_avatar',
  summary: text.avatars.actions.removeAgent,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ agentId: AgentIdSchema }),
  example: { agentId: exampleAgent },
  run: (ctx, input) => ctx.services.agents.removeAvatar(ctx.session, input.agentId),
})

export const removePersona = defineAction({
  name: 'agents.remove_persona',
  summary: text.personas.actions.remove,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ personaId: PersonaIdSchema }),
  example: { personaId: examplePersona },
  run: (ctx, input) => ctx.services.agents.removePersona(ctx.session, input.personaId),
})

export const removePersonaAvatar = defineAction({
  name: 'agents.remove_persona_avatar',
  summary: text.personas.actions.removeAvatar,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ personaId: PersonaIdSchema }),
  example: { personaId: examplePersona },
  run: (ctx, input) => ctx.services.agents.removePersonaAvatar(ctx.session, input.personaId),
})

export const issueToken = defineAction({
  name: 'agents.issue_token',
  summary: text.actions.issueToken,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({
    agentId: AgentIdSchema,
    name: TitleSchema.pipe(z.string().max(64)).nullable(),
    /** ISO 8601, or null for a token that does not expire. */
    expiresAt: z.string().max(40).nullable(),
  }),
  example: { agentId: exampleAgent, name: text.examples.laptop, expiresAt: null },
  run: (ctx, input) => ctx.services.agents.issueToken(ctx.session, input),
})

export const revokeToken = defineAction({
  name: 'agents.revoke_token',
  summary: text.actions.revokeToken,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ tokenId: TokenIdSchema }),
  example: { tokenId: exampleToken },
  run: (ctx, input) => ctx.services.agents.revokeToken(ctx.session, input.tokenId),
})

export const openConnection = defineAction({
  name: 'agents.open_connection',
  summary: text.actions.openConnection,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({ code: ConnectCodeSchema }),
  example: { code: 'WDJB-MJHT' },
  run: (ctx, input) => ctx.services.agents.connections.open(ctx.session, input.code),
})

export const approveConnection = defineAction({
  name: 'agents.approve_connection',
  summary: text.actions.approveConnection,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({
    code: ConnectCodeSchema,
    /** One of my agents, which keeps its name and what it may do, or a new one and what it is for. */
    agent: z.union([
      z.strictObject({ agentId: AgentIdSchema }),
      z.strictObject({
        name: AgentNameSchema,
        /** 'all', or the only projects it is for, each of which I can see. */
        projects: z.union([z.literal('all'), z.array(ProjectIdSchema).max(1000)]),
      }),
    ]),
    /** ISO 8601, or null for a token that does not expire. */
    expiresAt: z.string().max(40).nullable(),
  }),
  example: { code: 'WDJB-MJHT', agent: { name: text.examples.agent, projects: 'all' }, expiresAt: null },
  run: (ctx, input) => ctx.services.agents.connections.approve(ctx.session, input),
})

export const refuseConnection = defineAction({
  name: 'agents.refuse_connection',
  summary: text.actions.refuseConnection,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ code: ConnectCodeSchema }),
  example: { code: 'WDJB-MJHT' },
  run: (ctx, input) => ctx.services.agents.connections.refuse(ctx.session, input.code),
})

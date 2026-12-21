/**
 * Each person's agents and their tokens (spec §11). People only and never MCP tools: an agent cannot
 * mint tokens, widen its own grants, or see another agent. Someone else's agent or token is not_found.
 */
import { defineAction } from '../actions/define'
import { idPrefix } from '../core/ids'
import { AgentIdSchema, ProjectIdSchema, TitleSchema, TokenIdSchema, z } from '../core/schema'
import { text } from '../core/text'

const exampleAgent = `${idPrefix.agent}01JEXAMPLE0000000000000000`
const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleToken = `${idPrefix.token}01JEXAMPLE0000000000000000`
const AgentNameSchema = TitleSchema.pipe(z.string().max(64))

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
  input: z.object({ name: AgentNameSchema, canCreateProjects: z.boolean() }),
  example: { name: 'Rakazo', canCreateProjects: false },
  run: (ctx, input) => ctx.services.agents.create(ctx.session, input),
})

export const updateAgent = defineAction({
  name: 'agents.update',
  summary: text.actions.updateAgent,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ agentId: AgentIdSchema, name: AgentNameSchema, canCreateProjects: z.boolean() }),
  example: { agentId: exampleAgent, name: 'Rakazo', canCreateProjects: true },
  run: (ctx, input) => ctx.services.agents.update(ctx.session, input),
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

export const setAgentGrant = defineAction({
  name: 'agents.set_grant',
  summary: text.actions.setAgentGrant,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({
    agentId: AgentIdSchema,
    projectId: ProjectIdSchema,
    role: z.enum(['view', 'use', 'develop']).nullable(),
  }),
  example: { agentId: exampleAgent, projectId: exampleProject, role: 'use' },
  run: (ctx, input) => ctx.services.agents.setGrant(ctx.session, ctx.meta, input),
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
    /** 'all', or the only projects this token may reach. */
    projects: z.union([z.literal('all'), z.array(ProjectIdSchema).min(1).max(100)]),
    /** ISO 8601, or null for a token that does not expire. */
    expiresAt: z.string().max(40).nullable(),
  }),
  example: { agentId: exampleAgent, name: '筆電上的 Claude', projects: [exampleProject], expiresAt: null },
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

/**
 * Who works in a project (spec §11). People only: none of these is an MCP tool, so an agent can never
 * add people, change roles, or let itself in. Changing members needs the owner; seeing them, any member.
 */
import { defineAction } from '../actions/define'
import { idPrefix } from '../core/ids'
import { AgentIdSchema, ProjectIdSchema, UserIdSchema, UsernameSchema, z } from '../core/schema'
import { text } from '../core/text'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleUser = `${idPrefix.user}01JEXAMPLE0000000000000000`
const exampleAgent = `${idPrefix.agent}01JEXAMPLE0000000000000000`
const GrantRoleSchema = z.enum(['view', 'use', 'develop'])

export const listMembers = defineAction({
  name: 'members.list',
  summary: text.actions.listMembers,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: false,
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: exampleProject },
  run: (ctx) => ctx.services.members.list(ctx.handle),
})

export const addMember = defineAction({
  name: 'members.add',
  summary: text.actions.addMember,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, username: UsernameSchema, role: GrantRoleSchema }),
  example: { projectId: exampleProject, username: 'ming', role: 'view' },
  run(ctx, input) {
    const listed = ctx.services.members.add(ctx.handle, ctx.meta, input)
    ctx.services.lifecycle.keepDraft(ctx.handle, ctx.meta)
    return listed
  },
})

export const setMemberRole = defineAction({
  name: 'members.set_role',
  summary: text.actions.setMemberRole,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, userId: UserIdSchema, role: GrantRoleSchema }),
  example: { projectId: exampleProject, userId: exampleUser, role: 'use' },
  run: (ctx, input) => ctx.services.members.setRole(ctx.handle, ctx.meta, input),
})

export const removeMember = defineAction({
  name: 'members.remove',
  summary: text.actions.removeMember,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, userId: UserIdSchema }),
  example: { projectId: exampleProject, userId: exampleUser },
  run: (ctx, input) => ctx.services.members.remove(ctx.handle, ctx.meta, input.userId),
})

export const leaveProject = defineAction({
  name: 'members.leave',
  summary: text.actions.leaveProject,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: exampleProject },
  run: (ctx) => ctx.services.members.leave(ctx.handle, ctx.meta),
})

export const transferProject = defineAction({
  name: 'members.transfer',
  summary: text.actions.transferProject,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, userId: UserIdSchema }),
  example: { projectId: exampleProject, userId: exampleUser },
  run: (ctx, input) => ctx.services.members.transfer(ctx.handle, ctx.meta, input.userId),
})

export const removeProjectAgent = defineAction({
  name: 'members.remove_agent',
  summary: text.actions.removeProjectAgent,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, agentId: AgentIdSchema }),
  example: { projectId: exampleProject, agentId: exampleAgent },
  run: (ctx, input) => ctx.services.members.removeAgent(ctx.handle, ctx.meta, input.agentId),
})

export const setMemberAgents = defineAction({
  name: 'members.set_member_agents',
  summary: text.actions.setMemberAgents,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, allowed: z.boolean() }),
  example: { projectId: exampleProject, allowed: true },
  run: (ctx, input) => ctx.services.members.setMemberAgents(ctx.handle, ctx.meta, input.allowed),
})

export const unblockAgent = defineAction({
  name: 'members.unblock_agent',
  summary: text.actions.unblockAgent,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, agentId: AgentIdSchema }),
  example: { projectId: exampleProject, agentId: exampleAgent },
  run: (ctx, input) => ctx.services.members.unblockAgent(ctx.handle, ctx.meta, input.agentId),
})

export const memberNotices = defineAction({
  name: 'members.notices',
  summary: text.actions.memberNotices,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.members.notices(ctx.session),
})

export const dismissMemberNotice = defineAction({
  name: 'members.dismiss_notice',
  summary: text.actions.dismissMemberNotice,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: exampleProject },
  run: (ctx) => ctx.services.members.dismissNotice(ctx.handle),
})

export const memberCandidates = defineAction({
  name: 'members.candidates',
  summary: text.actions.memberCandidates,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ({ people: ctx.services.members.candidates(ctx.session) }),
})

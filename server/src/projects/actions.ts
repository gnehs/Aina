import { defineAction } from '../actions/define'
import { ProjectIdSchema, TitleSchema, z } from '../core/schema'
import { text } from '../core/text'

export const createProject = defineAction({
  name: 'projects.create',
  summary: text.actions.createProject,
  mcp: { tool: 'create_project' },
  scope: 'account',
  mutates: true,
  availableTo: (actor) => actor.kind === 'human' || (actor.kind === 'agent' && actor.canCreateProjects),
  input: z.object({ name: TitleSchema }),
  example: { name: '旅行安排' },
  run: (ctx, input) => ctx.services.projects.create(ctx.session, ctx.meta, input),
})

export const listProjects = defineAction({
  name: 'projects.list',
  summary: text.actions.listProjects,
  mcp: { tool: 'list_projects' },
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ({ projects: ctx.services.projects.list(ctx.session) }),
})

export const getProject = defineAction({
  name: 'projects.get',
  summary: text.actions.getProject,
  mcp: { tool: 'get_project' },
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000' },
  run: (view, _input, ctx) => ({
    project: { ...ctx.project, role: ctx.role },
    basis: view.basis(),
    tree: view.nodes().map((n) => ({
      id: n.id,
      parentId: n.parent_id,
      kind: n.kind,
      title: n.title,
      icon: n.icon,
      pos: n.pos,
      rev: n._rev,
    })),
  }),
})

export const retireProject = defineAction({
  name: 'projects.retire',
  summary: text.actions.retireProject,
  mcp: { tool: 'retire_project' },
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000' },
  run: (ctx) => ctx.services.lifecycle.transition(ctx.handle, ctx.meta, 'retired'),
})

export const activateProject = defineAction({
  name: 'projects.activate',
  summary: text.actions.activateProject,
  mcp: { tool: 'activate_project' },
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000' },
  run: (ctx) => ctx.services.lifecycle.transition(ctx.handle, ctx.meta, 'active'),
})

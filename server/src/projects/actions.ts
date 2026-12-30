import { defineAction } from '../actions/define'
import { formerToolsTable } from '../core/built-in-tools'
import type { NodeId } from '../core/ids'
import { IconSchema, NodeIdSchema, ProjectIdSchema, SectionIdSchema, TitleSchema, z } from '../core/schema'
import { sampleKinds } from '../core/starters'
import { text } from '../core/text'

export const createProject = defineAction({
  name: 'projects.create',
  summary: text.actions.createProject,
  mcp: { tool: 'create_project' },
  impact: 'adds',
  scope: 'account',
  mutates: true,
  availableTo: (actor) => actor.kind === 'human' || (actor.kind === 'agent' && actor.canCreateProjects),
  /** Agents get a list of similar projects they can already see instead of a new draft, unless ignoreSimilar. */
  input: z.object({ name: TitleSchema, ignoreSimilar: z.boolean().optional() }),
  example: { name: text.examples.trip },
  run: (ctx, input) => {
    const made = ctx.services.projects.create(ctx.session, ctx.meta, input)
    return ctx.services.projects.created(made, ctx.from?.site ?? null)
  },
})

/** Another copy of a sample project, from 「新增專案」. */
export const addSample = defineAction({
  name: 'projects.add_sample',
  summary: text.starters.add,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ sample: z.enum(sampleKinds) }),
  example: { sample: 'travel' as const },
  run: (ctx, input) => ctx.services.starters.add(ctx.session, input.sample),
})

export const listProjects = defineAction({
  name: 'projects.list',
  summary: text.actions.listProjects,
  mcp: { tool: 'list_projects' },
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ({
    projects: ctx.services.projects.list(ctx.session),
    /** Only for people: their own sections of the sidebar, in order. */
    ...(ctx.session.actor.kind === 'human' && { sections: ctx.services.sections.list(ctx.session) }),
  }),
})

/** How much of the disk each project takes. Only people: an agent or an app has no use for who owns what. */
export const projectUsage = defineAction({
  name: 'projects.usage',
  summary: text.actions.projectUsage,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.usage.read(ctx.session),
})

/**
 * Its owner's button beside what the terminal takes. Archived projects too: their packages are of no more use.
 * Whoever is not the owner, an admin included, is told that there is no such project.
 */
export const clearTerminal = defineAction({
  name: 'projects.clear_terminal',
  summary: text.actions.clearTerminal,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  // The lowest, so that a member too hears what a stranger does. Only the owner gets further (actions/terminal.ts).
  role: 'view',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000' },
  run: (ctx) => ctx.services.terminal.person.clear(ctx.handle),
})

/** Where a project sits in the sidebar, for the person asking and nobody else, so any role may say. */
export const moveProject = defineAction({
  name: 'projects.move',
  summary: text.actions.moveProject,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  /** sectionId: the section it is in from now on, null for none. Left out, it stays where it is. */
  input: z.object({
    projectId: ProjectIdSchema,
    afterId: ProjectIdSchema.nullable(),
    sectionId: SectionIdSchema.nullable().optional(),
  }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000', afterId: null },
  run: (ctx, input) => ctx.services.sections.moveProject(ctx.session, input.projectId, input.afterId, input.sectionId),
})

/**
 * Asked every two seconds by every open page. `list` changes when `projects.list` would answer differently.
 * A tree read at a `basis` below its number here is out of date. `clocks` moves with any write in the project,
 * for what shows a page's content without asking on a timer of its own, and `nodes` with any in that node alone.
 * `faces` changes with the avatars the person may see, and `images` comes along when it is not what the page sent.
 * `told` is the same for what `browser.overview`, `terminal.overview` and `notices.current` answer: each one named
 * comes along when its mark is not the one sent.
 */
export const projectVersions = defineAction({
  name: 'projects.versions',
  summary: text.actions.projectVersions,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({
    trees: z.array(ProjectIdSchema),
    faces: z.string().optional(),
    clocks: z.array(ProjectIdSchema).optional(),
    nodes: z
      .array(z.object({ projectId: ProjectIdSchema, nodeId: NodeIdSchema }))
      .max(10)
      .optional(),
    told: z.object({ browser: z.string(), terminal: z.string(), notices: z.string() }).partial().optional(),
  }),
  example: { trees: ['prj_01JEXAMPLE0000000000000000'] },
  run: (ctx, input) => ctx.services.projects.versions(ctx.session, input),
})

export const getProject = defineAction({
  name: 'projects.get',
  summary: text.actions.getProject,
  mcp: { tool: 'get_project' },
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({
    projectId: ProjectIdSchema,
    /** Also the documents of database rows (decision 81), each saying its row. There can be thousands. */
    rowDocs: z.boolean().default(false),
  }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000' },
  run: (view, input, ctx) => ({
    project: { ...ctx.project, role: ctx.role },
    basis: view.basis(),
    tree: view.nodes().flatMap((n) => {
      const doc = view.rowDoc(n.id as NodeId)
      if (doc && !input.rowDocs) return []
      const row = doc?.tableId ? { id: doc.rowId, tableId: doc.tableId } : null
      return {
        id: n.id,
        parentId: n.parent_id,
        kind: n.kind,
        title: n.title,
        icon: n.icon,
        pos: n.pos,
        rev: n._rev,
        ...(row && { row }),
      }
    }),
  }),
})

/**
 * The nodes the tree had of the terminal and the browser before every project had them (docs/decisions/84), so
 * that their old addresses still lead somewhere.
 */
export const formerTools = defineAction({
  name: 'projects.former_tools',
  summary: text.actions.formerTools,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000' },
  run: (view) => ({ nodes: view.list(formerToolsTable, {}).map(({ id, kind }) => ({ id, tool: kind })) }),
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

/** For good, so it takes three things: the owner in person, a project already archived, and its name typed out. */
export const deleteProject = defineAction({
  name: 'projects.delete',
  summary: text.actions.deleteProject,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, name: z.string().max(200) }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000', name: text.examples.trip },
  run: (ctx, input) => ctx.services.lifecycle.delete(ctx.handle, input.name),
})

export const renameProject = defineAction({
  name: 'projects.rename',
  summary: text.actions.renameProject,
  mcp: { tool: 'rename_project' },
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'develop',
  mutates: true,
  /** An agent renaming a project gets the same similar-projects check as creating one, unless ignoreSimilar. */
  input: z.object({ projectId: ProjectIdSchema, name: TitleSchema, ignoreSimilar: z.boolean().optional() }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000', name: text.examples.renamedTrip },
  run: (ctx, input) => ctx.services.settings.rename(ctx.handle, ctx.meta, input),
})

export const setProjectIcon = defineAction({
  name: 'projects.set_icon',
  summary: text.actions.setProjectIcon,
  mcp: { tool: 'set_project_icon' },
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'develop',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, icon: IconSchema }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000', icon: 'suitcase' },
  run: (ctx, input) => ctx.services.settings.setIcon(ctx.handle, ctx.meta, input.icon),
})

export const retireDraft = defineAction({
  name: 'projects.retire_draft',
  summary: text.actions.retireDraft,
  mcp: { tool: 'retire_draft' },
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'develop',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: 'prj_01JEXAMPLE0000000000000000' },
  run: (ctx) => ctx.services.lifecycle.retireDraft(ctx.handle, ctx.meta),
})

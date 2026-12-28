import { defineAction } from '../../actions/define'
import { accessLevels, appsTable, maxSites } from '../../core/apps'
import { fail } from '../../core/errors'
import { idPrefix } from '../../core/ids'
import { BasisSchema, BuildIdSchema, NodeIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'

const t = text.apps
const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const exampleBuild = `${idPrefix.build}01JEXAMPLE0000000000000000`
const target = { projectId: ProjectIdSchema, nodeId: NodeIdSchema }

export const getApp = defineAction({
  name: 'apps.get',
  summary: t.actions.get,
  mcp: { tool: 'get_app' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: false,
  input: z.object({
    ...target,
    /** Its cover comes along as a picture: of the newest version, or of the live one. */
    cover: z.enum(['preview', 'live']).optional(),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode },
  async run({ handle, services }, { nodeId, cover }) {
    const app = await services.apps.overview(handle, nodeId, await services.terminal.ready())
    return cover ? { ...app, picture: await services.apps.coverToTry(handle, nodeId, cover) } : app
  },
})

/** For its card on the project's page, in the place of a picture of the app (docs/decisions/81). */
export const appCover = defineAction({
  name: 'apps.cover',
  summary: t.actions.cover,
  mcp: null,
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: false,
  input: z.object({ ...target, have: z.string().max(100).optional() }),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run: ({ handle, services }, { nodeId, have }) => services.apps.cover(handle, nodeId, have ?? null),
})

export const goLive = defineAction({
  name: 'apps.go_live',
  summary: t.actions.goLive,
  mcp: { tool: 'publish_app' },
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'develop',
  mutates: true,
  input: z.object({
    ...target,
    note: z.string().trim().min(1).max(1000),
    /** An older version that was live. Left out: the newest one. */
    number: z.number().int().positive().optional(),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode, note: text.examples.versionNote },
  run: ({ handle, meta, services, from }, { nodeId, note, number }) =>
    services.apps.goLive(handle, meta, nodeId, { number: number ?? null, note }, from?.site ?? null),
})

export const appLogs = defineAction({
  name: 'apps.logs',
  summary: t.actions.logs,
  mcp: { tool: 'get_app_logs' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'develop',
  mutates: false,
  input: z.object({
    ...target,
    failedOnly: z.boolean().default(false),
    /** One run alone, with all of its output. */
    runId: z.number().int().positive().optional(),
    limit: z.number().int().min(1).max(100).default(20),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode, failedOnly: true },
  run: ({ handle, services }, { nodeId, failedOnly, runId, limit }) =>
    services.apps.logs(handle, nodeId, { failedOnly, runId: runId ?? null, limit }),
})

/** A request to the server of an app that is being written, or one run of its `scheduled()`. */
export const callApp = defineAction({
  name: 'apps.call',
  summary: t.actions.call,
  mcp: { tool: 'call_app' },
  scope: 'project',
  effect: 'platform',
  // Not for whoever may only read the project: what runs can ask other services with their owner's key.
  mode: 'write',
  role: 'develop',
  mutates: false,
  input: z.object({
    ...target,
    event: z.enum(['request', 'scheduled']).default('request'),
    /** For `scheduled`: what `controller.cron` says. */
    cron: z.string().max(100).default('0 * * * *'),
    version: z.enum(['preview', 'dev']).default('preview'),
    method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
    /** As the page would ask: `/api/…`, with the query string. */
    /** Not for `scheduled`. */
    path: z.string().min(4).max(2000).default('/api/'),
    contentType: z.string().max(200).optional(),
    body: z.string().max(100_000).optional(),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode, path: '/api/albums' },
  async run({ handle, services }, { projectId: _, event, cron, ...ask }): Promise<object> {
    if (event === 'request') return services.appCalls.call(handle, ask)
    return services.appCalls.tick(handle, { nodeId: ask.nodeId, version: ask.version, cron })
  },
})

export const ignoreRequest = defineAction({
  name: 'apps.ignore_request',
  summary: t.actions.ignoreRequest,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'owner',
  mutates: true,
  input: z.object({ ...target, buildId: BuildIdSchema }),
  example: { projectId: exampleProject, nodeId: exampleNode, buildId: exampleBuild },
  run: ({ handle, services }, input) => services.apps.ignoreRequest(handle, input.nodeId, input.buildId),
})

/** Going live, going back to an older version and taking down are one thing: choosing what is live. */
export const publish = defineAction({
  name: 'apps.publish',
  summary: t.actions.publish,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'write',
  role: 'owner',
  input: z.object({ ...target, basis: BasisSchema, buildId: BuildIdSchema.nullable() }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, buildId: exampleBuild },
  prepare: async (_view, input, { handle, services }) => services.apps.release(handle, input.nodeId, input.buildId),
  // A newer version does not go live without a restore point; going back to an older one is never held up.
  restorePointBefore(view, input, { next, newer }) {
    const app = view.get(appsTable, { node_id: input.nodeId })
    if (!next || !app || app.live === next.id) return false
    return { app: { nodeId: input.nodeId, number: next.number }, required: newer }
  },
  run(tx, input, { next, there, before, opened }, point) {
    tx.node(input.nodeId)
    // Old versions are cleaned up, and this one may have become one while its server was tried out.
    if (!there()) fail.invalid([{ path: 'buildId', message: t.issues.noBuild }])
    const app = tx.get(appsTable, { node_id: input.nodeId }) ?? fail.notFound()
    if (app.live === (next?.id ?? null)) fail.notAllowed(next ? t.issues.alreadyLive : t.issues.notLive)
    tx.put(appsTable, { ...app, live: next?.id ?? null })
    const detail = { change: 'app_published', number: next?.number ?? null, before } as const
    tx.detail({ ...detail, ...(opened.length && { opened }), ...(point && { point }) })
    const live = next && { buildId: next.id, number: next.number }
    return { live, ...(point === null && { noPoint: true as const }) }
  },
  landed: ({ landed }) => landed(),
})

export const setAccess = defineAction({
  name: 'apps.set_access',
  summary: t.actions.setAccess,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({
    ...target,
    level: z.enum(accessLevels),
    buildId: BuildIdSchema.nullable().default(null),
    /** The ids of `access.exposes` in apps.get, as they were on the screen. */
    shown: z.array(z.string().max(100)).max(1000).default([]),
    /** For `link`: the outside sites visitors may reach too. None unless the owner ticked them. */
    visitorSites: z.array(z.string().max(253)).max(maxSites).default([]),
    /** The outside sites that could be ticked, as they were on the screen: these are not asked about again. */
    shownSites: z.array(z.string().max(253)).max(maxSites).default([]),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode, level: 'link', buildId: exampleBuild, shown: [] },
  run: ({ handle, meta, services }, { nodeId, level, ...seen }) =>
    services.appAccess.set(handle, meta, nodeId, level, seen),
})

export const renewLink = defineAction({
  name: 'apps.renew_link',
  summary: t.actions.renewLink,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object(target),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run: ({ handle, meta, services }, input) => services.appAccess.renew(handle, meta, input.nodeId),
})

const Nodes = z.array(NodeIdSchema).max(100).default([])

/**
 * What an open page asks every few seconds: whether anything it shows has changed. `ifThere` is what it
 * shows something of but can do without, such as the other end of a relation. One that is deleted, not
 * declared, hidden or made up is null alike, so the answer tells none of them apart.
 */
export const nodeVersions = defineAction({
  name: 'apps.versions',
  summary: t.actions.versions,
  mcp: null,
  app: true,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({ projectId: ProjectIdSchema, nodeIds: Nodes, ifThere: Nodes }),
  example: { projectId: exampleProject, nodeIds: [exampleNode] },
  run: (view, input) => ({
    basis: view.basis(),
    changedAt: Object.fromEntries<number | null>([
      ...input.ifThere.map((id) => [id, view.findNode(id) && view.changedAt(id)] as const),
      ...input.nodeIds.map((id) => [id, view.changedAt(id)] as const),
    ]),
  }),
})

export const setReach = defineAction({
  name: 'apps.set_reach',
  summary: t.actions.setReach,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ ...target, address: z.string().max(300), open: z.boolean() }),
  example: { projectId: exampleProject, nodeId: exampleNode, address: 'https://tiles.example.com', open: false },
  run: ({ handle, meta, services }, { nodeId, address, open }) =>
    services.appReach.set(handle, meta, nodeId, address, open),
})

export const setAutoPublish = defineAction({
  name: 'apps.set_auto_publish',
  summary: t.actions.setAutoPublish,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, on: z.boolean() }),
  example: { projectId: exampleProject, on: false },
  run: ({ handle, meta, services }, { on }) => services.members.setAutoPublish(handle, meta, on),
})

export const appNotices = defineAction({
  name: 'apps.notices',
  summary: t.actions.notices,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: ({ session, services }) => ({ notices: services.appNotices(session) }),
})

export const dismissAppNotice = defineAction({
  name: 'apps.dismiss_notice',
  summary: t.actions.dismissNotice,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'owner',
  mutates: true,
  /** `number`: the version they were told of. One that went live since then is still news. */
  input: z.object({ ...target, number: z.number().int().positive() }),
  example: { projectId: exampleProject, nodeId: exampleNode, number: 1 },
  run: ({ handle, services }, { nodeId, number }) => services.apps.dismissNotice(handle, nodeId, number),
})

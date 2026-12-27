/**
 * The browser in a project's tree. The node only marks where to watch: what is in the browser belongs to
 * one person and is never project content, so nothing here is stored in data.db.
 *
 * The first seven are the agents' tools and need a permission of their own (`requires: 'browser'`). The rest
 * is what the person does on the web, for themselves only.
 */
import { defineAction } from '../../actions/define'
import { consoleLevels, longestTypedByKeys, tabSizes } from '../../core/browse'
import { siteChanges } from '../../core/browse-view'
import { fail } from '../../core/errors'
import { idPrefix } from '../../core/ids'
import { AgentIdSchema, FileIdSchema, NodeIdSchema, ProjectIdSchema, SecretIdSchema, z } from '../../core/schema'
import { secretLimits } from '../../core/secret-fields'
import { text } from '../../core/text'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleAgent = `${idPrefix.agent}01JEXAMPLE0000000000000000`
const exampleFile = `${idPrefix.file}01JEXAMPLE0000000000000000`
const project = { projectId: ProjectIdSchema }
const said = text.browser.actions

const TabSchema = z.string().regex(/^t\d{1,9}$/)
const RefSchema = z.string().regex(/^e\d{1,9}$/)
const UrlSchema = z.string().min(1).max(4000)
const WaitSchema = z.number().int().min(0).max(50).optional()
const FilesSchema = z.array(FileIdSchema).min(1).max(20)
const SentenceSchema = z.string().trim().min(1).max(300)

/** What every agent tool shares. `write`: a retired project's agents stop working in the browser too. */
const tool = { scope: 'project', effect: 'platform', mode: 'write', role: 'use', requires: 'browser' } as const

export const browserOpen = defineAction({
  ...tool,
  name: 'browser.open',
  summary: said.open,
  mcp: { tool: 'browser_open' },
  impact: 'destroys',
  mutates: false,
  input: z.object({
    ...project,
    url: UrlSchema.optional(),
    app: z
      .strictObject({
        nodeId: NodeIdSchema,
        version: z.enum(['preview', 'live']),
        path: z.string().min(1).max(2000).optional(),
      })
      .optional(),
    tab: TabSchema.optional(),
    read: z.boolean().optional(),
  }),
  example: { projectId: exampleProject, url: 'https://example.com/', read: true },
  run({ handle, services }, i) {
    const { url, app } = i
    if ((url === undefined) === (app === undefined)) {
      return fail.invalid([{ path: 'url', message: text.browser.rules.urlOrApp }])
    }
    const to = app ? { app: { ...app, path: app.path ?? '/' } } : { url: url ?? '' }
    return services.browser.agent.open(handle, { to, tab: i.tab ?? null, read: i.read ?? false })
  },
})

export const browserRead = defineAction({
  ...tool,
  name: 'browser.read',
  summary: said.read,
  mcp: { tool: 'browser_read' },
  mutates: false,
  input: z.object({ ...project, tab: TabSchema, from: z.number().int().min(0).optional() }),
  example: { projectId: exampleProject, tab: 't1' },
  run: ({ handle, services }, i) => services.browser.agent.read(handle, { tab: i.tab, from: i.from ?? 0 }),
})

const actionNames = [
  ...(['click', 'click_at', 'type', 'fill', 'select', 'scroll', 'press'] as const),
  ...(['back', 'reload', 'resize', 'upload', 'close'] as const),
] as const

export const browserAct = defineAction({
  ...tool,
  name: 'browser.act',
  summary: said.act,
  mcp: { tool: 'browser_act' },
  mutates: true,
  // One flat object rather than a union per action: every MCP client can show it, and models fill it better.
  input: z.object({
    ...project,
    tab: TabSchema,
    action: z.enum(actionNames),
    ref: RefSchema.optional(),
    x: z.number().min(0).max(4000).optional(),
    y: z.number().min(0).max(4000).optional(),
    text: z.string().max(20_000).optional(),
    append: z.boolean().optional(),
    keys: z.boolean().optional(),
    secretId: SecretIdSchema.optional(),
    field: z.string().min(1).max(secretLimits.fieldNameChars).optional(),
    options: z.array(z.string().max(500)).min(1).max(50).optional(),
    direction: z.enum(['up', 'down']).optional(),
    key: z.string().min(1).max(40).optional(),
    fileIds: FilesSchema.optional(),
    size: z.enum(tabSizes).optional(),
    approvalId: z.string().max(40).optional(),
    read: z.boolean().optional(),
  }),
  example: { projectId: exampleProject, tab: 't1', action: 'click', ref: 'e12' },
  async run({ handle, services, meta }, i) {
    if (i.action === 'close') return services.browser.agent.closeTab(handle, i.tab)
    const need = <T>(value: T | undefined, name: string): T =>
      value ?? fail.invalid([{ path: name, message: text.browser.rules.actionNeeds(i.action, name) }])
    const action = () => {
      switch (i.action) {
        case 'click':
          return { type: 'click', ref: need(i.ref, 'ref') } as const
        case 'click_at':
          return { type: 'click_at', x: need(i.x, 'x'), y: need(i.y, 'y') } as const
        case 'type': {
          const typed = need(i.text, 'text')
          if (i.keys && typed.length > longestTypedByKeys) {
            fail.invalid([{ path: 'text', message: text.browser.rules.tooLongForKeys(String(longestTypedByKeys)) }])
          }
          return {
            type: 'type',
            ref: need(i.ref, 'ref'),
            text: typed,
            append: i.append ?? false,
            keys: i.keys ?? false,
          } as const
        }
        case 'fill':
          return {
            type: 'fill',
            ref: need(i.ref, 'ref'),
            secretId: need(i.secretId, 'secretId'),
            field: need(i.field, 'field'),
          } as const
        case 'select':
          return { type: 'select', ref: need(i.ref, 'ref'), options: need(i.options, 'options') } as const
        case 'scroll':
          return { type: 'scroll', ref: i.ref ?? null, direction: i.direction ?? 'down' } as const
        case 'press':
          return { type: 'press', key: need(i.key, 'key') } as const
        case 'resize':
          return { type: 'resize', size: need(i.size, 'size') } as const
        case 'upload':
          return { type: 'upload', ref: need(i.ref, 'ref'), fileIds: need(i.fileIds, 'fileIds') } as const
        case 'back':
        case 'reload':
        case 'close':
          return { type: i.action === 'back' ? 'back' : 'reload' } as const
      }
    }
    return services.browser.agent.act(handle, {
      tab: i.tab,
      action: action(),
      approvalId: i.approvalId ?? null,
      reason: meta.reason,
      read: i.read ?? false,
    })
  },
})

export const browserScreenshot = defineAction({
  ...tool,
  name: 'browser.screenshot',
  summary: said.screenshot,
  mcp: { tool: 'browser_screenshot' },
  mutates: false,
  input: z.object({ ...project, tab: TabSchema }),
  example: { projectId: exampleProject, tab: 't1' },
  run: ({ handle, services }, i) => services.browser.agent.screenshot(handle, i.tab),
})

export const browserDevtools = defineAction({
  ...tool,
  name: 'browser.devtools',
  summary: said.devtools,
  mcp: { tool: 'browser_devtools' },
  mutates: false,
  input: z.object({
    ...project,
    tab: TabSchema,
    show: z.enum(['console', 'network', 'request']),
    request: z.number().int().min(1).optional(),
    level: z.enum(consoleLevels).optional(),
    contains: z.string().max(200).optional(),
    since: z.number().int().min(0).optional(),
    waitSeconds: z.number().int().min(0).max(30).optional(),
  }),
  example: { projectId: exampleProject, tab: 't1', show: 'console', level: 'error' },
  run({ handle, services }, i) {
    if (i.show === 'request' && i.request === undefined) {
      return fail.invalid([{ path: 'request', message: text.browser.rules.requestMissing }])
    }
    return services.browser.agent.devtools(handle, i.tab, {
      show: i.show,
      request: i.request ?? null,
      level: i.level ?? 'info',
      contains: i.contains ?? '',
      since: i.since ?? null,
      waitMs: (i.waitSeconds ?? 0) * 1000,
    })
  },
})

export const requestHelp = defineAction({
  ...tool,
  name: 'browser.request_help',
  summary: said.requestHelp,
  mcp: { tool: 'request_help' },
  impact: 'adds',
  mutates: false,
  input: z.object({
    ...project,
    why: z.enum(['login', 'captcha', 'other']),
    message: SentenceSchema,
    waitSeconds: WaitSchema,
  }),
  example: { projectId: exampleProject, why: 'login', message: text.examples.signIn, waitSeconds: 0 },
  run: ({ handle, services }, i) =>
    services.browser.agent.requestHelp(handle, { why: i.why, message: i.message, waitSeconds: i.waitSeconds ?? 45 }),
})

export const requestApproval = defineAction({
  ...tool,
  name: 'browser.request_approval',
  summary: said.requestApproval,
  mcp: { tool: 'request_approval' },
  impact: 'adds',
  mutates: false,
  input: z.object({
    ...project,
    approvalId: z.string().max(40).optional(),
    tab: TabSchema.optional(),
    ref: RefSchema.optional(),
    secretId: SecretIdSchema.optional(),
    request: z.number().int().min(1).optional(),
    kind: z.enum(['pay', 'send', 'publish', 'delete', 'other']).optional(),
    what: SentenceSchema.optional(),
    target: SentenceSchema.optional(),
    amount: z.string().trim().max(60).optional(),
    waitSeconds: WaitSchema,
  }),
  example: {
    projectId: exampleProject,
    tab: 't1',
    ref: 'e12',
    kind: 'pay',
    what: text.examples.order,
    amount: 'NT$1,290',
    waitSeconds: 0,
  },
  run({ handle, services }, i) {
    const waitSeconds = i.waitSeconds ?? 45
    if (i.approvalId !== undefined) {
      return services.browser.agent.requestApproval(handle, { approvalId: i.approvalId, waitSeconds })
    }
    if (i.request !== undefined) {
      if (!i.tab) return fail.invalid([{ path: 'tab', message: text.browser.rules.approvalMissing }])
      const about = { tab: i.tab, request: i.request, what: i.what ?? null }
      return services.browser.agent.requestContents(handle, { ...about, waitSeconds })
    }
    if (i.secretId !== undefined && i.tab && i.ref) {
      const about = { secretId: i.secretId, tab: i.tab, ref: i.ref, what: i.what ?? null }
      return services.browser.agent.requestSite(handle, { ...about, waitSeconds })
    }
    if (!i.tab || !i.ref || !i.what) {
      return fail.invalid([
        { path: i.tab ? (i.ref ? 'what' : 'ref') : 'tab', message: text.browser.rules.approvalMissing },
      ])
    }
    return services.browser.agent.requestApproval(handle, {
      approvalId: null,
      tab: i.tab,
      ref: i.ref,
      kind: i.kind ?? 'other',
      what: i.what,
      target: i.target ?? null,
      amount: i.amount ?? null,
      waitSeconds,
    })
  },
})

/** People only, never MCP tools: an agent must not be able to unpause, approve or watch itself. */
const own = { scope: 'project', effect: 'platform', mode: 'read', mcp: null, humanOnly: true } as const

export const browserState = defineAction({
  ...own,
  name: 'browser.state',
  summary: said.state,
  role: 'view',
  mutates: false,
  input: z.object(project),
  example: { projectId: exampleProject },
  run: ({ handle, services }) => services.browser.person.state(handle),
})

export const browserPreview = defineAction({
  ...own,
  name: 'browser.preview',
  summary: said.preview,
  role: 'view',
  mutates: false,
  input: z.object({ ...project, have: z.string().max(100).optional() }),
  example: { projectId: exampleProject },
  run: ({ handle, services }, i) => services.browser.person.preview(handle, i.have ?? null),
})

export const browserControl = defineAction({
  ...own,
  name: 'browser.control',
  summary: said.control,
  role: 'view',
  mutates: true,
  input: z.object({
    ...project,
    agentId: AgentIdSchema,
    to: z.enum(['pause', 'resume', 'take', 'give_back', 'dismiss', 'close']),
  }),
  example: { projectId: exampleProject, agentId: exampleAgent, to: 'pause' },
  run: ({ handle, services }, i) => services.browser.person.control(handle, { agentId: i.agentId, to: i.to }),
})

export const browserDecide = defineAction({
  ...own,
  name: 'browser.decide',
  summary: said.decide,
  role: 'view',
  mutates: true,
  input: z.object({ ...project, approvalId: z.string().max(40), decision: z.enum(['approve', 'reject', 'take']) }),
  example: { projectId: exampleProject, approvalId: 'ap_example', decision: 'approve' },
  run: ({ handle, services }, i) =>
    services.browser.person.decide(handle, { approvalId: i.approvalId, decision: i.decision }),
})

export const browserVisit = defineAction({
  ...own,
  name: 'browser.visit',
  summary: said.visit,
  role: 'use',
  mutates: true,
  input: z.object({
    ...project,
    tab: TabSchema.nullable(),
    url: UrlSchema.nullable(),
    beside: TabSchema.nullable().default(null),
  }),
  example: { projectId: exampleProject, tab: null, url: 'https://example.com/', beside: null },
  run: ({ handle, services }, i) => services.browser.person.visit(handle, { tab: i.tab, url: i.url, beside: i.beside }),
})

export const browserCloseTab = defineAction({
  ...own,
  name: 'browser.close_tab',
  summary: said.closeTab,
  role: 'view',
  mutates: true,
  input: z.object({ ...project, tab: TabSchema }),
  example: { projectId: exampleProject, tab: 't1' },
  run: ({ handle, services }, i) => services.browser.person.closeTab(handle, i.tab),
})

export const browserMoveTab = defineAction({
  ...own,
  name: 'browser.move_tab',
  summary: said.moveTab,
  role: 'view',
  mutates: true,
  input: z.object({ ...project, tab: TabSchema, before: TabSchema.nullable() }),
  example: { projectId: exampleProject, tab: 't2', before: 't1' },
  run: ({ handle, services }, i) => services.browser.person.moveTab(handle, i.tab, i.before),
})

export const browserSites = defineAction({
  ...own,
  name: 'browser.sites',
  summary: said.sites,
  role: 'view',
  mutates: false,
  input: z.object(project),
  example: { projectId: exampleProject },
  run: ({ handle, services }) => services.browser.person.sites(handle),
})

export const browserSetSite = defineAction({
  ...own,
  name: 'browser.set_site',
  summary: said.setSite,
  role: 'view',
  mutates: true,
  input: z.object({ ...project, url: UrlSchema, to: z.enum(siteChanges) }),
  example: { projectId: exampleProject, url: 'https://example.com/', to: 'pin' },
  run: ({ handle, services }, i) => services.browser.person.setSite(handle, { url: i.url, to: i.to }),
})

export const browserHistory = defineAction({
  ...own,
  name: 'browser.history',
  summary: said.history,
  role: 'view',
  mutates: false,
  input: z.object({
    ...project,
    find: z.string().max(200).default(''),
    before: z.number().int().nullable().default(null),
  }),
  example: { projectId: exampleProject, find: '', before: null },
  run: ({ handle, services }, i) => services.browser.person.history(handle, { find: i.find, before: i.before }),
})

export const browserSuggest = defineAction({
  ...own,
  name: 'browser.suggest',
  summary: said.suggest,
  role: 'view',
  mutates: false,
  input: z.object({ ...project, typed: z.string().max(200) }),
  example: { projectId: exampleProject, typed: 'exa' },
  run: ({ handle, services }, i) => services.browser.person.suggest(handle, i.typed),
})

export const browserForgetHistory = defineAction({
  ...own,
  name: 'browser.forget_history',
  summary: said.forgetHistory,
  role: 'view',
  mutates: true,
  input: z.object({ ...project, url: UrlSchema.nullable() }),
  example: { projectId: exampleProject, url: 'https://example.com/' },
  run: ({ handle, services }, i) => services.browser.person.forgetHistory(handle, i.url),
})

export const browserAttach = defineAction({
  ...own,
  name: 'browser.attach',
  summary: said.attach,
  role: 'use',
  mutates: true,
  input: z.object({ ...project, tab: TabSchema, fileIds: FilesSchema }),
  example: { projectId: exampleProject, tab: 't1', fileIds: [exampleFile] },
  run: ({ handle, services }, i) => services.browser.person.attach(handle, { tab: i.tab, fileIds: i.fileIds }),
})

export const browserWipe = defineAction({
  ...own,
  name: 'browser.wipe',
  summary: said.wipe,
  role: 'view',
  mutates: true,
  input: z.object(project),
  example: { projectId: exampleProject },
  run: ({ handle, services }) => services.browser.person.wipe(handle),
})

const account = { scope: 'account', mcp: null, humanOnly: true } as const

export const browserOverview = defineAction({
  ...account,
  name: 'browser.overview',
  summary: said.overview,
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.browser.overview(ctx.session),
})

export const browserStatus = defineAction({
  ...account,
  name: 'admin.browser',
  summary: said.admin,
  adminOnly: true,
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.browser.status(),
})

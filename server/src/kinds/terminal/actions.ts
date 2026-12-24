/**
 * The terminal in a project's tree. The node marks where to look; what runs, the working folder and what
 * commands wrote are the terminal program's, so nothing here is stored in data.db.
 *
 * The first six are the agents' tools. The rest is what people do on the web.
 */
import { defineAction } from '../../actions/define'
import { terminalPolicy } from '../../actions/terminal'
import { fail } from '../../core/errors'
import { idPrefix } from '../../core/ids'
import { AddressIdSchema, AgentIdSchema, FileIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleAgent = `${idPrefix.agent}01JEXAMPLE0000000000000000`
const exampleFile = `${idPrefix.file}01JEXAMPLE0000000000000000`
const exampleAddress = `${idPrefix.address}01JEXAMPLE0000000000000000`
const project = { projectId: ProjectIdSchema }
const said = text.terminal.actions

const CommandIdSchema = z.string().regex(/^[0-9a-f]{8}$/)
const PathSchema = z.string().min(1).max(4000)
const WaitSchema = z.number().int().min(0).max(terminalPolicy.maxWaitSeconds).optional()
const { defaultWaitSeconds, readLines } = terminalPolicy

const tool = { scope: 'project', effect: 'platform', mode: 'write', role: 'develop' } as const

export const terminalRun = defineAction({
  ...tool,
  name: 'terminal.run',
  summary: said.run,
  mcp: { tool: 'run_command' },
  mutates: true,
  input: z.object({
    ...project,
    command: z.string().min(1).max(100_000),
    timeout: z.number().int().min(1).max(86_400).optional(),
    waitSeconds: WaitSchema,
  }),
  example: { projectId: exampleProject, command: 'python3 --version' },
  run: ({ handle, services, meta }, i) =>
    services.terminal.agent.run(handle, meta, {
      command: i.command,
      wait: i.waitSeconds ?? defaultWaitSeconds,
      timeout: i.timeout ?? null,
    }),
})

export const terminalCheck = defineAction({
  ...tool,
  name: 'terminal.check',
  summary: said.check,
  mcp: { tool: 'check_command' },
  impact: 'destroys',
  mutates: false,
  input: z.object({
    ...project,
    id: CommandIdSchema,
    waitSeconds: WaitSchema,
    stop: z.boolean().optional(),
    all: z.boolean().optional(),
  }),
  example: { projectId: exampleProject, id: '1a2b3c4d' },
  run: ({ handle, services }, i) =>
    services.terminal.agent.check(handle, {
      id: i.id,
      wait: i.waitSeconds ?? defaultWaitSeconds,
      stop: i.stop ?? false,
      all: i.all ?? false,
    }),
})

export const terminalReadFile = defineAction({
  ...tool,
  name: 'terminal.read_file',
  summary: said.readFile,
  mcp: { tool: 'read_file' },
  mutates: false,
  input: z.object({
    ...project,
    path: PathSchema,
    offset: z.number().int().min(1).optional(),
    limit: z.number().int().min(1).max(readLines).optional(),
  }),
  example: { projectId: exampleProject, path: 'src/main.py' },
  run: ({ handle, services, meta }, i) =>
    services.terminal.agent.readFile(handle, meta, {
      path: i.path,
      offset: i.offset ?? 1,
      limit: i.limit ?? readLines,
    }),
})

export const terminalWriteFile = defineAction({
  ...tool,
  name: 'terminal.write_file',
  summary: said.writeFile,
  mcp: { tool: 'write_file' },
  mutates: true,
  input: z.object({
    ...project,
    path: PathSchema,
    content: z.string().max(5_000_000),
  }),
  example: { projectId: exampleProject, path: 'src/main.py', content: 'print("hello")\n' },
  run: ({ handle, services, meta }, { path, content }) =>
    services.terminal.agent.writeFile(handle, meta, { path, content }),
})

export const terminalEditFile = defineAction({
  ...tool,
  name: 'terminal.edit_file',
  summary: said.editFile,
  mcp: { tool: 'edit_file' },
  mutates: true,
  input: z.object({
    ...project,
    path: PathSchema,
    oldText: z.string().min(1).max(1_000_000),
    newText: z.string().max(1_000_000),
  }),
  example: { projectId: exampleProject, path: 'src/main.py', oldText: 'hello', newText: 'world' },
  run: ({ handle, services, meta }, { path, oldText, newText }) =>
    services.terminal.agent.editFile(handle, meta, { path, oldText, newText }),
})

export const terminalCopyFile = defineAction({
  ...tool,
  name: 'terminal.copy_file',
  summary: said.copyFile,
  mcp: { tool: 'copy_file' },
  mutates: true,
  input: z.object({
    ...project,
    to: z.enum(['terminal', 'library']),
    path: PathSchema.optional(),
    fileId: FileIdSchema.optional(),
    version: z.number().int().min(1).optional(),
    folder: z.string().max(1000).optional(),
    name: z.string().max(255).optional(),
  }),
  example: { projectId: exampleProject, to: 'terminal', fileId: exampleFile },
  async run({ handle, services, meta }, i) {
    if (i.to === 'terminal') {
      const fileId = i.fileId ?? fail.invalid([{ path: 'fileId', message: text.terminal.rules.copyNeeds('fileId') }])
      return services.terminal.agent.fetchFile(handle, meta, {
        fileId,
        version: i.version ?? null,
        path: i.path ?? null,
      })
    }
    const path = i.path ?? fail.invalid([{ path: 'path', message: text.terminal.rules.copyNeeds('path') }])
    return services.terminal.agent.saveFile(handle, meta, {
      path,
      folder: i.folder ?? '',
      name: i.name ?? null,
      reason: meta.reason ?? '',
    })
  },
})

const person = { scope: 'project', effect: 'platform', mcp: null, humanOnly: true } as const

export const terminalState = defineAction({
  ...person,
  mode: 'read',
  role: 'view',
  name: 'terminal.state',
  summary: said.state,
  mutates: false,
  input: z.object({ ...project }),
  example: { projectId: exampleProject },
  run: ({ handle, services }) => services.terminal.person.state(handle),
})

export const terminalPreview = defineAction({
  ...person,
  mode: 'read',
  // Refused inside as not found to whoever does not develop: a card says nothing of why.
  role: 'view',
  name: 'terminal.preview',
  summary: said.preview,
  mutates: false,
  input: z.object({ ...project, have: z.string().max(100).optional() }),
  example: { projectId: exampleProject },
  run: ({ handle, services }, i) => services.terminal.person.preview(handle, i.have ?? null),
})

export const terminalOpenShell = defineAction({
  ...person,
  mode: 'write',
  role: 'develop',
  name: 'terminal.open_shell',
  summary: said.openShell,
  mutates: true,
  input: z.object({
    ...project,
    cols: z.number().int().min(10).max(500),
    rows: z.number().int().min(4).max(300),
  }),
  example: { projectId: exampleProject, cols: 100, rows: 30 },
  run: ({ handle, services, meta }, { cols, rows }) => services.terminal.person.openShell(handle, meta, { cols, rows }),
})

export const terminalStop = defineAction({
  ...person,
  mode: 'write',
  role: 'develop',
  name: 'terminal.stop',
  summary: said.stop,
  mutates: true,
  input: z.object({ ...project, id: CommandIdSchema.nullable() }),
  example: { projectId: exampleProject, id: null },
  run: ({ handle, services }, i) => services.terminal.person.stop(handle, i.id),
})

export const terminalPause = defineAction({
  ...person,
  mode: 'read',
  role: 'view',
  name: 'terminal.pause',
  summary: said.pause,
  mutates: true,
  input: z.object({ ...project, agentId: AgentIdSchema, paused: z.boolean() }),
  example: { projectId: exampleProject, agentId: exampleAgent, paused: true },
  run: ({ handle, services, meta }, { agentId, paused }) =>
    services.terminal.person.pause(handle, meta, { agentId, paused }),
})

export const terminalSetSite = defineAction({
  ...person,
  mode: 'write',
  role: 'owner',
  name: 'terminal.set_site',
  summary: said.setSite,
  mutates: true,
  input: z.object({ ...project, site: z.string().trim().min(1).max(300), allowed: z.boolean() }),
  example: { projectId: exampleProject, site: 'github.com', allowed: true },
  run: ({ handle, services, meta }, { site, allowed }) =>
    services.terminal.person.setSite(handle, meta, { site, allowed }),
})

export const terminalSetAddress = defineAction({
  ...person,
  mode: 'write',
  role: 'owner',
  name: 'terminal.set_address',
  summary: said.setAddress,
  mutates: true,
  input: z.object({ ...project, addressId: AddressIdSchema, allowed: z.boolean() }),
  example: { projectId: exampleProject, addressId: exampleAddress, allowed: true },
  run: ({ handle, services, meta }, { addressId, allowed }) =>
    services.terminal.person.setAddress(handle, meta, { addressId, allowed }),
})

export const terminalOverview = defineAction({
  scope: 'account',
  name: 'terminal.overview',
  summary: said.overview,
  mcp: null,
  humanOnly: true,
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.terminal.overview(ctx.session),
})

export const terminalStatus = defineAction({
  scope: 'account',
  name: 'admin.terminal',
  summary: said.admin,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.terminal.status(),
})

/** Beside the terminal's, whose service runs it. null: it runs. */
export const backendStatus = defineAction({
  scope: 'account',
  name: 'admin.backend',
  summary: said.adminBackend,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  mutates: false,
  input: z.object({}),
  example: {},
  run: async (ctx) => ({ problem: await ctx.services.backends.problem() }),
})

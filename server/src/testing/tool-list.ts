import { createWorld } from './world'

export type ListedTool = {
  readonly name: string
  readonly description?: string | undefined
  readonly inputSchema: unknown
  readonly annotations?: unknown
}

/**
 * What an agent that may do all an agent can is told there is: the longest tool list this Aina gives.
 * The script that prints its size and the test that keeps it from growing back both ask here.
 */
export async function listedTools(groups = ''): Promise<ListedTool[]> {
  const w = createWorld()
  const agent = w.agent(w.user('小安'), '小波')
  w.aina.aina.updateAgent(agent.id, { name: '小波', canCreateProjects: true, canBrowse: true })
  const mcp = await w.mcp(w.agentSession(agent), groups)
  const tools = await mcp.list()
  await mcp.close()
  w.close()
  return tools
}

/** Characters as they are sent, in JSON. */
export function sizeOf(tools: readonly ListedTool[]) {
  const sum = (of: (t: ListedTool) => unknown) =>
    tools.reduce((n, t) => n + (of(t) === undefined ? 0 : JSON.stringify(of(t)).length), 0)
  return {
    tools: tools.length,
    description: tools.reduce((n, t) => n + (t.description?.length ?? 0), 0),
    schema: sum((t) => t.inputSchema),
    annotations: sum((t) => t.annotations),
    total: JSON.stringify(tools).length,
  }
}

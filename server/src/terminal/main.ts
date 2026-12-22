/**
 * The terminal program's own entry. Beside aina in compose (`AINA_TERMINAL_SOCKET` names the shared
 * socket), or on a Mac started by aina, in which case it ends when aina does. The same file also is the
 * two small helpers that run inside a project.
 */
export {}

const [, entry = '', job, first = '', second = '', third = '', fourth = ''] = process.argv

if (job === '--bridge') {
  const { startBridge, startWayIn } = await import('./bridge')
  startBridge(first, Number(second))
  startWayIn(third, Number(fourth))
} else if (job === '--files') {
  const { fileJob } = await import('./files')
  await fileJob(first, Bun.stdin.stream(), async (b) => {
    if (!process.stdout.write(b)) await new Promise((r) => process.stdout.once('drain', r))
  })
} else {
  const { join } = await import('node:path')
  const { untilStopped } = await import('../programs/serve')
  const { hostConfig } = await import('./config')
  const { text } = await import('../core/text')
  const { startHost } = await import('./host')
  const { createLinux } = await import('./linux')
  const { createMacos } = await import('./macos')
  const socket = process.env.AINA_TERMINAL_SOCKET
  if (!socket) throw new Error('AINA_TERMINAL_SOCKET is required')
  const config = hostConfig(process.env, {
    workspaces: process.env.AINA_TERMINAL_WORKSPACES ?? join(process.env.AINA_DATA ?? 'data', 'workspaces'),
    socket,
    self: [process.execPath, entry],
  })
  const places = { ...config, processes: config.limits.processes, log: console.error }
  const host = await startHost(config, process.platform === 'darwin' ? createMacos(places) : createLinux(places))
  const problem = host.problem()
  console.error(
    problem
      ? `terminal program: not offered, ${problem.problem} ${problem.detail || text.terminal.notReady[problem.problem]}`
      : 'terminal program ready',
  )
  untilStopped(host)
}

/**
 * Peak memory of the real server while it is sent request bodies, one fresh server per case. Run:
 *   bun src/testing/body-bench.ts [path to another checkout's main.ts, to compare]
 */
import { connect } from 'node:net'
import { join } from 'node:path'
import { issueScimToken } from '../auth/tokens'
import { cleanupTempDirs, tempDir } from './tmp'
import { createWorld } from './world'

const main = process.argv[2] ?? join(import.meta.dir, '..', 'main.ts')
const port = Number(process.env.PORT ?? 6000)
const site = `http://localhost:${port}`
const issuer = 'http://127.0.0.1:9/idp'
const MB = 1e6

const dir = tempDir('aina-body-bench')
const w = createWorld(dir)
const ann = w.user('小安', { admin: true })
const cookie = `cookie: aina_login=${w.login(ann.id)}\r\norigin: ${site}`
const agent = `authorization: Bearer ${w.agentToken(w.agent(ann, 'Rakazo'))}\r\naccept: application/json, text/event-stream`
const scim = `authorization: Bearer ${issueScimToken(w.aina.aina, issuer, ann.id)}`
w.close()

type Case = {
  readonly what: string
  readonly path: string
  readonly headers: string
  readonly bytes: number
  /** Bytes per chunk, or null to send a Content-Length. */
  readonly chunk: number | null
  readonly connections: number
}
const actions = '/api/actions/account.me'
const evil = 'origin: https://evil.example'
const cases: Case[] = [
  { what: 'nothing sent', path: '', headers: '', bytes: 0, chunk: null, connections: 0 },
  ...[
    { what: 'wrong Host', path: actions, headers: 'host: evil.example' },
    { what: 'wrong Origin', path: actions, headers: evil },
    { what: 'no login', path: actions, headers: `origin: ${site}` },
    { what: '/mcp, no token', path: '/mcp', headers: `origin: ${site}` },
    { what: '/scim, no token', path: '/scim/v2/Users', headers: `origin: ${site}` },
    { what: '/auth/password', path: '/auth/password', headers: `origin: ${site}` },
    { what: 'action, logged in', path: actions, headers: cookie },
    { what: '/mcp, agent', path: '/mcp', headers: agent },
    { what: '/scim, its token', path: '/scim/v2/Users', headers: scim },
  ].map((c) => ({ ...c, bytes: 15 * MB, chunk: 1, connections: 1 })),
  { what: 'wrong Origin', path: actions, headers: evil, bytes: 130 * MB, chunk: 65_536, connections: 8 },
  { what: 'wrong Origin', path: actions, headers: evil, bytes: 130 * MB, chunk: null, connections: 8 },
  {
    what: '/auth/password',
    path: '/auth/password',
    headers: `origin: ${site}`,
    bytes: 130 * MB,
    chunk: 65_536,
    connections: 8,
  },
  { what: 'action, logged in', path: actions, headers: cookie, bytes: 100 * MB, chunk: 65_536, connections: 1 },
  { what: 'action, logged in', path: actions, headers: cookie, bytes: 100 * MB, chunk: null, connections: 1 },
  { what: '/mcp, agent', path: '/mcp', headers: agent, bytes: 100 * MB, chunk: 65_536, connections: 1 },
  { what: '/scim, its token', path: '/scim/v2/Users', headers: scim, bytes: 100 * MB, chunk: 65_536, connections: 1 },
]

/** Sends one request as fast as the server takes it and gives the status it answered with. */
function send(c: Case): Promise<string> {
  const one = c.chunk === null ? 'x'.repeat(65_536) : `${c.chunk.toString(16)}\r\n${'x'.repeat(c.chunk)}\r\n`
  const perWrite = Math.ceil(65_536 / one.length)
  const piece = Buffer.from(one.repeat(perWrite))
  const carried = perWrite * (c.chunk ?? 65_536)
  const length = Math.ceil(c.bytes / carried) * carried
  const host = c.headers.startsWith('host:') ? '' : `host: localhost:${port}\r\n`
  const framing = c.chunk === null ? `content-length: ${length}` : 'transfer-encoding: chunked'
  return new Promise((resolve) => {
    let answer = ''
    const socket = connect(port, '127.0.0.1')
    const finish = () => {
      resolve(answer.match(/^HTTP\/1\.1 (\d+)/)?.[1] ?? 'closed')
      socket.destroy()
    }
    socket.on('error', finish)
    socket.on('close', finish)
    socket.on('data', (d) => {
      answer += d.toString('latin1')
      setTimeout(finish, 300)
    })
    socket.write(
      `POST ${c.path} HTTP/1.1\r\n${host}${c.headers}\r\ncontent-type: application/json\r\n${framing}\r\n\r\n`,
    )
    let sent = 0
    const pump = () => {
      while (sent < length && !socket.destroyed) {
        sent += carried
        if (!socket.write(piece)) return void socket.once('drain', pump)
      }
      if (c.chunk !== null && !socket.destroyed) socket.write('0\r\n\r\n')
    }
    pump()
  })
}

const label = (c: Case) =>
  c.connections === 0
    ? ''
    : `${c.connections} × ${c.bytes / MB} MB, ${c.chunk === null ? 'with a length' : `${c.chunk}-byte chunks`}`
for (const c of cases) {
  const server = Bun.spawn(['bun', main], {
    env: {
      ...process.env,
      AINA_DATA: dir,
      PORT: String(port),
      AINA_ORIGIN: site,
      AINA_OIDC_ISSUER: issuer,
      AINA_OIDC_CLIENT_ID: 'bench',
    },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  for (let up = false; !up; await Bun.sleep(50)) {
    if (server.exitCode !== null) throw new Error(`${main} did not start`)
    up = await fetch(`${site}/healthz`).then(
      (r) => r.ok,
      () => false,
    )
  }
  const t = performance.now()
  const answers = await Promise.all(Array.from({ length: c.connections }, () => send(c)))
  const ms = performance.now() - t
  server.kill('SIGKILL')
  await server.exited
  const peak = (server.resourceUsage()?.maxRSS ?? 0) / MB
  console.log(
    `${peak.toFixed(0).padStart(5)} MB  ${c.what.padEnd(18)} ${label(c).padEnd(34)} ${[...new Set(answers)].join(' ')}  ${ms.toFixed(0)} ms`,
  )
}
cleanupTempDirs()

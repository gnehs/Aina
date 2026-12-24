/**
 * The MCP client the model under test holds, bundled into the only folder it is told of: what a client shows
 * its model (the server's instructions, its tools), and calls. Every use goes to ../calls.jsonl.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Spoken, words } from './words'

const home = import.meta.dir
const [cmd, name, given] = process.argv.slice(2)
const { url, token, language }: { url: string; token: string; language: Spoken } = JSON.parse(
  readFileSync(join(home, '.connection.json'), 'utf8'),
)
const t = words[language]

if (!(cmd === 'tools' || (cmd === 'call' && name))) {
  console.log(t.usage)
  process.exit(1)
}
const client = new Client({ name: 'aina', version: '1.0.0' })
await client.connect(
  new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
)
const log = (use: object) =>
  appendFileSync(
    join(home, '..', 'calls.jsonl'),
    `${JSON.stringify({ at: new Date().toISOString(), cmd, name, ...use })}\n`,
  )

/**
 * A client of its own gives its model each answer by itself. Here one command may ask for several, and past
 * about 30 KB whoever runs the model shows it the first lines of them all and no more. So what does not fit in
 * one command waits, and comes before the answers of the next. How much a command has said is kept by its shell.
 */
const ROOM = 27_000
const file = join(home, `.said-${process.ppid}`)
const waiting = join(home, '.waiting')
const textOf = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '')
function say(said: string, now = false): void {
  const before = Number(textOf(file))
  const all = now ? said : `${textOf(waiting)}${said}\n`
  let end = 0
  let size = 0
  for (const c of all) {
    const more = size + Buffer.byteLength(c)
    if (!now && before + more > ROOM) break
    size = more
    end += c.length
  }
  if (end) console.log(all.slice(0, end))
  writeFileSync(file, String(before + size))
  if (now) return
  writeFileSync(waiting, all.slice(end))
  if (end < all.length) console.log(t.more)
}
const reads = /^(read|get|list|query)_/

if (cmd === 'tools') {
  const { tools } = await client.listTools()
  if (!name) {
    say(`${t.instructions}\n${client.getInstructions() ?? ''}\n\n${t.tools}`)
    // Any other client shows its model the parameters at once.
    const takes = ({ inputSchema: { properties = {}, required = [] } }: (typeof tools)[number]) =>
      Object.keys(properties)
        .map((k) => (required.includes(k) ? k : `${k}?`))
        .join(', ')
    for (const tool of tools)
      say(`- ${tool.name}(${takes(tool)})：${(tool.description ?? '').split(/。|\. /)[0]?.slice(0, 120)}`)
  }
  for (const tool of tools.filter((tool) => tool.name === name))
    say(`${tool.name}\n${tool.description}\n${JSON.stringify(tool.inputSchema)}`)
  log({})
} else {
  const args = JSON.parse(!given || given === '-' ? await Bun.stdin.text() : given)
  const { content, isError = false } = (await client.callTool({ name: name ?? '', arguments: args })) as {
    content: { type: string; text?: string; data?: string }[]
    isError?: boolean
  }
  const said = content.map((c, i) => {
    if (!c.data) return c.text ?? ''
    const picture = join(home, `picture-${Date.now()}-${i}.png`)
    writeFileSync(picture, Buffer.from(c.data, 'base64'))
    return t.picture(picture)
  })
  const out = said.join('\n')
  // What a write did is told at once.
  say(out, !reads.test(name ?? ''))
  log({ args, isError, out: out.slice(0, 4000) })
}
await client.close()

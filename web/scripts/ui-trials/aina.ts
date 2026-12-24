/**
 * The MCP client the model under test holds, bundled into the only folder it is told of: what a client shows
 * its model (the server's instructions, its tools), and calls. Every use goes to ../calls.jsonl.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const home = import.meta.dir
const [cmd, name, given] = process.argv.slice(2)
const usage = `用法：
  ./aina tools               伺服器的說明和工具清單
  ./aina tools <工具名稱>      一個工具的完整說明和參數
  ./aina call <工具名稱> -     呼叫工具，JSON 參數從 stdin 讀`

if (!(cmd === 'tools' || (cmd === 'call' && name))) {
  console.log(usage)
  process.exit(1)
}
const { url, token }: { url: string; token: string } = JSON.parse(readFileSync(join(home, '.connection.json'), 'utf8'))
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
  if (end < all.length) console.log('（還沒印完，剩下的會接在下一道指令的最前面。）')
}
const reads = /^(read|get|list|query)_/

if (cmd === 'tools') {
  const { tools } = await client.listTools()
  if (!name) {
    say(`# 伺服器的說明\n${client.getInstructions() ?? ''}\n\n# 工具`)
    // Any other client shows its model the parameters at once.
    const takes = ({ inputSchema: { properties = {}, required = [] } }: (typeof tools)[number]) =>
      Object.keys(properties)
        .map((k) => (required.includes(k) ? k : `${k}?`))
        .join(', ')
    for (const t of tools) say(`- ${t.name}(${takes(t)})：${(t.description ?? '').split('。')[0]?.slice(0, 120)}`)
  }
  for (const t of tools.filter((t) => t.name === name))
    say(`${t.name}\n${t.description}\n${JSON.stringify(t.inputSchema)}`)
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
    return `圖片存在 ${picture}`
  })
  const out = said.join('\n')
  // What a write did is told at once.
  say(out, !reads.test(name ?? ''))
  log({ args, isError, out: out.slice(0, 4000) })
}
await client.close()

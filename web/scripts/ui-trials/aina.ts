/**
 * The MCP client the model under test holds, bundled into the only folder it is told of: what a client shows
 * its model (the server's instructions, its tools), and calls. Every use goes to ../calls.jsonl.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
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

if (cmd === 'tools') {
  const { tools } = await client.listTools()
  if (!name) {
    console.log(`# 伺服器的說明\n${client.getInstructions() ?? ''}\n\n# 工具`)
    // Any other client shows its model the parameters at once.
    const takes = ({ inputSchema: { properties = {}, required = [] } }: (typeof tools)[number]) =>
      Object.keys(properties)
        .map((k) => (required.includes(k) ? k : `${k}?`))
        .join(', ')
    for (const t of tools)
      console.log(`- ${t.name}(${takes(t)})：${(t.description ?? '').split('。')[0]?.slice(0, 120)}`)
  }
  for (const t of tools.filter((t) => t.name === name))
    console.log(`${t.name}\n${t.description}\n${JSON.stringify(t.inputSchema)}`)
  log({})
} else {
  const args = JSON.parse(!given || given === '-' ? await Bun.stdin.text() : given)
  const { content, isError = false } = (await client.callTool({ name: name ?? '', arguments: args })) as {
    content: { type: string; text?: string; data?: string }[]
    isError?: boolean
  }
  const said = content.map((c, i) => {
    if (!c.data) return c.text ?? ''
    const file = join(home, `picture-${Date.now()}-${i}.png`)
    writeFileSync(file, Buffer.from(c.data, 'base64'))
    return `圖片存在 ${file}`
  })
  console.log(said.join('\n'))
  log({ args, isError, out: said.join('\n').slice(0, 4000) })
}
await client.close()

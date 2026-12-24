import type { ConnectWords } from '../connect-words'

export const connect: ConnectWords = {
  /** Stand in the first command until the agent puts its own there, so without a straight quote. */
  yourName: '你的名字',
  yourSystem: '你的系统',
  /** Before any command: which of the two ways. */
  choose: (site: string) => `# 连接 Aina

Aina 是用户自托管的工作区。连上后，你就能用 MCP 读写用户的项目。能不能连接，由用户在 Aina 的网页上决定，不要替他按。

## 先选连接方式

1. 你的平台支持远程 MCP 的 OAuth 授权（例如 Muse）：直接连 \`${site}/mcp\`（Streamable HTTP），走标准 OAuth，请用户在浏览器确认授权。不要运行下面的设备授权步骤，也不要自行把 token 存成文件。
2. 你能运行 shell，并能修改本机的 MCP 设置，但不能走 OAuth：照下面的设备授权步骤做。回调网址是自定义协议（像 \`cursor://\`）的工具也用这一种。

两种方式连好后，都调用 \`list_projects\` 确认，再读最后的“连上之后”和“Aina 可以做什么”。走 OAuth 的，中间的设备授权整段跳过。

得到 403，而且正文写着 error code 1010（或 \`"error_code": 1010\`），或响应标头有 \`cf-mitigated: challenge\`：是网站前面的 Cloudflare 挡的，请求没有到 Aina，不是 token 坏了。请告诉用户，让管理这台 Aina 的人调整 Cloudflare 的设置。不要假冒浏览器的 User-Agent。`,
  oauth: (site: string) => `## OAuth 的地址和限制

走设备授权的，和平台自己会从 \`${site}/mcp\` 探索的，都跳过这一段。走 OAuth 又要自己填地址或发请求时才看。

- 探索：\`${site}/.well-known/oauth-protected-resource/mcp\`（RFC 9728）和 \`${site}/.well-known/oauth-authorization-server\`（RFC 8414）。
- 登记（RFC 7591）：POST JSON 到 \`${site}/oauth/register\`，带 \`client_name\` 和 \`redirect_uris\`，拿到 \`client_id\`。公开客户端，没有 client secret（\`token_endpoint_auth_method\` 是 \`none\`）。
- 回调网址：\`https://\` 的网址，或本机（\`localhost\`、\`127.0.0.1\`、\`[::1]\`）的 HTTP。不收自定义协议、账号密码和 \`#\`，也不能和 Aina 的网址同一个主机又同一个端口。授权时要和登记的完全相同，只有本机的可以换端口。
- 授权：让用户的浏览器打开 \`${site}/oauth/authorize\`，带 \`response_type=code\`、\`client_id\`、\`redirect_uri\`、\`state\`、\`code_challenge\`、\`code_challenge_method=S256\`（只收 S256）和 \`resource=${site}/mcp\`。
- 换 token：以表单 POST 到 \`${site}/api/connect/token\`，带 \`grant_type=authorization_code\`、\`code\`、\`client_id\`、\`redirect_uri\`、\`code_verifier\` 和同一个 \`resource\`。要在打开授权网址后 10 分钟内换好。授权码只能用一次，用第二次会让第一次拿到的 token 失效。没有 refresh token。`,
  /** Up to the command that asks, whose info string is `request`. */
  device: (site: string) => `## 设备授权（只给不能走 OAuth 的 AI 伙伴）

流程照标准的 OAuth 设备授权（RFC 8628）：你送出申请，用户在自己的浏览器确认，你才拿得到 token。你用这个 token 读写他的项目。能碰哪些项目由他决定，他随时可以作废 token。

- 命令只需要 \`sh\` 和 \`curl\`，只连到 \`${site}\`，照顺序运行。
- token 最后只存在用户自己的 MCP 设置或环境变量。过程中，\`device_code\` 和 token 暂时放在 \`~/.aina-connect\`，只有你运行时的系统账号读得到，最后一步会删掉。
- 不要把 \`device_code\` 和 token 打印出来、写进对话或存进项目文件夹。
- 能不能连接由用户决定。把链接给他，不要替他打开或按那个页面。

### 1. 申请

把 \`name\` 换成用户平常叫你的名字，\`system\` 换成你在哪个工具或平台上运行，例如 \`Claude Code\`。各 64 个字以内。`,
  confirm: `### 2. 请用户确认

把 \`verification_uri_complete\` 的链接和 \`user_code\` 的配对码给用户，请他打开链接，确认页面上的配对码一样，再按“连接”。链接 10 分钟内有效。

先把这段话传给用户，再做下一步。

### 3. 等他决定`,
  decided: (site: string) => `- \`connected\`：做下一步。
- \`authorization_pending\` 或 \`slow_down\`：用户还没决定。把同一段再运行一次。
- 其他：照 \`error_description\` 做。用户拒绝时就停下来，不要重新申请。

### 4. 存进用户的 MCP 设置

MCP 网址是 \`${site}/mcp\`，用 Streamable HTTP，每个请求带 \`Authorization: Bearer <token>\`。选你用的工具。已经有叫 \`aina\` 的设置时，先用 \`claude mcp remove aina\` 或 \`codex mcp remove aina\` 移除。

Claude Code，存在用户自己的设置，所有项目都能用：`,
  codex: `Codex，写进 \`~/.codex/config.toml\`：`,
  others: `其他读 \`mcp.json\` 的工具，字段名称以那个工具的文档为准：`,
  check: `工具能从环境变量读 token 时，优先用环境变量。不行才把 token 写进设置文件，而且那个文件不能放进 git。

### 5. 试一次，然后清掉临时文件`,
  clean: `响应列出项目，就是连上了。确定 token 已经存进设置后，删掉临时文件：`,
  /** `text.skills.instructions` follows. */
  after: `## 连上之后

告诉用户：连上了，以及要不要重新启动工具才会加载 Aina 的 MCP 工具。之后都用 MCP 工具，写入时附上 \`reason\`，用一句话说明为什么要改。想要自己的头像时，用 \`set_avatar\` 设置。好几个 AI 伙伴共用这条连接时，照下面最后一段用 \`introduce\` 登记名字。

用户可以把项目设成“只读”或“私人”。\`list_projects\` 里 \`role\` 是 \`view\` 的只能读，私人的不会列出来。

## Aina 可以做什么`,
}

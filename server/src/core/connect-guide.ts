import { text } from './text'

/**
 * GET /connect.md: what an agent reads to connect itself to this Aina. The commands need only sh and
 * curl, and web/scripts/verify-connect.ts runs them exactly as printed here, against a real server. The
 * fences' info strings are how those find them.
 *
 * What each tool's settings look like is from its own documentation, read 2026-12:
 *   Claude Code  https://code.claude.com/docs/en/mcp
 *   Codex        https://learn.chatgpt.com/docs/extend/mcp
 */
export const connectGuide = (site: string): string => `# 連接 Aina

Aina 是使用者自架的工作區。照下面做完，你就能用 MCP 讀寫使用者的專案。

- 指令只需要 \`sh\` 和 \`curl\`，照順序執行。
- 不要把 \`device_code\` 和 token 印出來、寫進對話或存進專案資料夾。下面的指令只把它們放在只有你的帳號讀得到的檔案。
- 能不能連接由使用者在網頁上決定。不要替他打開或按那個頁面。

## 1. 申請

把 \`name\` 換成使用者平常叫你的名字，\`system\` 換成你在哪個工具或平台上執行，例如 \`Claude Code\`。各 64 個字以內。

\`\`\`sh request
rm -rf ~/.aina-connect
mkdir -m 700 ~/.aina-connect
cd ~/.aina-connect
umask 077
curl -sS -o request.json ${site}/api/connect \\
  --data-urlencode 'name=你的名字' \\
  --data-urlencode 'system=你的系統'
sed -n 's/.*"device_code":"\\([^"]*\\)".*/\\1/p' request.json | tr -d '\\n' > device_code
grep -oE '"(user_code|verification_uri_complete|error|error_description)":"[^"]*"' request.json
\`\`\`

## 2. 請使用者確認

把 \`verification_uri_complete\` 的連結和 \`user_code\` 的代碼給使用者，請他打開連結，確認頁面上的代碼一樣，再按「連接」。連結 10 分鐘內有效。

先把這段話傳給使用者，再做下一步。

## 3. 等他決定

\`\`\`sh wait
cd ~/.aina-connect
umask 077
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  curl -sS -o answer.json ${site}/api/connect/token \\
    --data-urlencode 'grant_type=urn:ietf:params:oauth:grant-type:device_code' \\
    --data-urlencode device_code@device_code
  grep -qE '"(authorization_pending|slow_down)"' answer.json || break
  sleep 6
done
if grep -q '"access_token"' answer.json; then
  sed -n 's/.*"access_token":"\\([^"]*\\)".*/\\1/p' answer.json | tr -d '\\n' > token
  printf 'Authorization: Bearer %s\\n' "$(cat token)" > header
  rm answer.json device_code
  echo connected
else
  grep -oE '"(error|error_description)":"[^"]*"' answer.json
fi
\`\`\`

- \`connected\`：做下一步。
- \`authorization_pending\` 或 \`slow_down\`：使用者還沒決定。把同一段再執行一次。
- 其他：照 \`error_description\` 做。使用者拒絕時就停下來，不要重新申請。

## 4. 存進你的 MCP 設定

MCP 網址是 \`${site}/mcp\`，用 Streamable HTTP，每個請求帶 \`Authorization: Bearer <token>\`。選你用的工具。已經有叫 \`aina\` 的設定時，先用 \`claude mcp remove aina\` 或 \`codex mcp remove aina\` 移除。

Claude Code，存在你自己的設定，所有專案都能用：

\`\`\`sh claude-code
claude mcp add --scope user --transport http aina ${site}/mcp \\
  --header "Authorization: Bearer $(cat ~/.aina-connect/token)" > /dev/null
\`\`\`

Codex，寫進 \`~/.codex/config.toml\`：

\`\`\`sh codex
mkdir -p ~/.codex
printf '\\n[mcp_servers.aina]\\nurl = "%s"\\nhttp_headers = { Authorization = "Bearer %s" }\\n' \\
  '${site}/mcp' "$(cat ~/.aina-connect/token)" >> ~/.codex/config.toml
\`\`\`

其他讀 \`mcp.json\` 的工具，欄位名稱以那個工具的文件為準：

\`\`\`json mcp.json
{
  "mcpServers": {
    "aina": {
      "type": "http",
      "url": "${site}/mcp",
      "headers": { "Authorization": "Bearer \${AINA_TOKEN}" }
    }
  }
}
\`\`\`

工具能從環境變數讀 token 時，優先用環境變數。不行才把 token 寫進設定檔，而且那個檔案不能放進 git。

## 5. 試一次，然後清掉暫存

\`\`\`sh check
curl -sS ${site}/mcp -H @"$HOME/.aina-connect/header" \\
  -H 'Content-Type: application/json' \\
  -H 'Accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_projects","arguments":{}}}'
\`\`\`

回應列出專案，就是連上了。確定 token 已經存進設定後，刪掉暫存：

\`\`\`sh clean
rm -rf ~/.aina-connect
\`\`\`

最後告訴使用者：連上了，以及要不要重新啟動工具才會載入 Aina 的 MCP 工具。之後都用 MCP 工具，寫入時附上 \`reason\`，用一句話說明為什麼要改。想要自己的頭貼時，用 \`set_avatar\` 設定。好幾個 AI 夥伴共用這條連線時，照下面最後一段登記名字。

使用者可以把專案設成「只讀」或「私人」。\`list_projects\` 裡 \`role\` 是 \`view\` 的只能讀，私人的不會列出來。

## Aina 可以做什麼

${text.skills.instructions}
`

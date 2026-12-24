import { connectWords } from './connect-words'
import { currentLanguage } from './speaking'
import { text } from './text'

/**
 * GET /connect.md: what an agent reads to connect itself to this Aina. The choice comes before any command:
 * an agent whose platform does OAuth (docs/decisions/43) needs none of them, and one that is careful may
 * stop at the first it is told to run (docs/decisions/18). The commands need only sh and curl, and
 * web/scripts/verify-connect.ts runs them exactly as printed here, against a real server. The fences' info
 * strings are how those find them. It is in the language of now; the commands are the same in all of them.
 *
 * What each tool's settings look like is from its own documentation, read 2026-12:
 *   Claude Code  https://code.claude.com/docs/en/mcp
 *   Codex        https://learn.chatgpt.com/docs/extend/mcp
 */
export function connectGuide(site: string): string {
  const w = connectWords[currentLanguage()]
  const parts = [
    w.choose(site),
    w.oauth(site),
    w.device(site),
    request(site, w.yourName, w.yourSystem),
    w.confirm,
    wait(site),
    w.decided(site),
    claudeCode(site),
    w.codex,
    codex(site),
    w.others,
    mcpJson(site),
    w.check,
    check(site),
    w.clean,
    clean,
    w.after,
    text.skills.instructions,
  ]
  return `${parts.join('\n\n')}\n`
}

const request = (site: string, name: string, system: string) => `\`\`\`sh request
rm -rf ~/.aina-connect
mkdir -m 700 ~/.aina-connect
cd ~/.aina-connect
umask 077
curl -sS -o request.json ${site}/api/connect \\
  --data-urlencode 'name=${name}' \\
  --data-urlencode 'system=${system}'
sed -n 's/.*"device_code":"\\([^"]*\\)".*/\\1/p' request.json | tr -d '\\n' > device_code
grep -oE '"(user_code|verification_uri_complete|error|error_description)":"[^"]*"' request.json
\`\`\``

const wait = (site: string) => `\`\`\`sh wait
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
\`\`\``

const claudeCode = (site: string) => `\`\`\`sh claude-code
claude mcp add --scope user --transport http aina ${site}/mcp \\
  --header "Authorization: Bearer $(cat ~/.aina-connect/token)" > /dev/null
\`\`\``

const codex = (site: string) => `\`\`\`sh codex
mkdir -p ~/.codex
printf '\\n[mcp_servers.aina]\\nurl = "%s"\\nhttp_headers = { Authorization = "Bearer %s" }\\n' \\
  '${site}/mcp' "$(cat ~/.aina-connect/token)" >> ~/.codex/config.toml
\`\`\``

const mcpJson = (site: string) => `\`\`\`json mcp.json
{
  "mcpServers": {
    "aina": {
      "type": "http",
      "url": "${site}/mcp",
      "headers": { "Authorization": "Bearer \${AINA_TOKEN}" }
    }
  }
}
\`\`\``

const check = (site: string) => `\`\`\`sh check
curl -sS ${site}/mcp -H @"$HOME/.aina-connect/header" \\
  -H 'Content-Type: application/json' \\
  -H 'Accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_projects","arguments":{}}}'
\`\`\``

const clean = `\`\`\`sh clean
rm -rf ~/.aina-connect
\`\`\``

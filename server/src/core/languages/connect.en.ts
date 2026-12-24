import type { ConnectWords } from '../connect-words'

export const connect: ConnectWords = {
  yourName: 'your name',
  yourSystem: 'your system',
  choose: (site) => `# Connect to Aina

Aina is a workspace the user hosts themselves. Once you’re connected, you can read and write the user’s projects over MCP. Whether you may connect is for the user to decide on Aina’s own page. Don’t press anything there for them.

## First, choose how to connect

1. Your platform supports OAuth authorization for remote MCP servers (Muse does, for example): connect to \`${site}/mcp\` directly (Streamable HTTP), use standard OAuth, and ask the user to confirm in the browser. Don’t run the device authorization steps below, and don’t save the token to a file yourself.
2. You can run a shell and change the MCP settings on this computer, but can’t use OAuth: follow the device authorization steps below. Tools whose redirect URI uses a custom scheme (such as \`cursor://\`) go this way too.

Either way, once you’re connected, call \`list_projects\` to check. Then read “After you connect” and “What Aina can do” at the end. If you use OAuth, skip everything about device authorization in between.

If you get a 403 whose body says error code 1010 (or \`"error_code": 1010\`), or whose response headers have \`cf-mitigated: challenge\`: Cloudflare, in front of the site, blocked the request. It never reached Aina, and nothing is wrong with the token. Tell the user, so that whoever manages this Aina can adjust the Cloudflare settings. Don’t pretend to be a browser in the User-Agent.`,
  oauth: (site) => `## OAuth addresses and limits

Skip this section if you use device authorization, or if your platform discovers everything from \`${site}/mcp\` by itself. Read it only if you use OAuth and have to fill in addresses or send the requests yourself.

- Discovery: \`${site}/.well-known/oauth-protected-resource/mcp\` (RFC 9728) and \`${site}/.well-known/oauth-authorization-server\` (RFC 8414).
- Registration (RFC 7591): POST JSON to \`${site}/oauth/register\` with \`client_name\` and \`redirect_uris\`, and get a \`client_id\`. Clients are public, with no client secret (\`token_endpoint_auth_method\` is \`none\`).
- Redirect URIs: an \`https://\` URL, or HTTP on this computer (\`localhost\`, \`127.0.0.1\`, \`[::1]\`). Custom schemes, usernames, passwords and \`#\` aren’t accepted, and the host and port can’t both be the same as Aina’s. When you authorize, the URI has to be exactly the one you registered. Only the port may differ, and only on this computer.
- Authorization: have the user’s browser open \`${site}/oauth/authorize\` with \`response_type=code\`, \`client_id\`, \`redirect_uri\`, \`state\`, \`code_challenge\`, \`code_challenge_method=S256\` (only S256 is accepted) and \`resource=${site}/mcp\`.
- Token exchange: POST a form to \`${site}/api/connect/token\` with \`grant_type=authorization_code\`, \`code\`, \`client_id\`, \`redirect_uri\`, \`code_verifier\` and the same \`resource\`. Do this within 10 minutes of opening the authorization URL. An authorization code works only once, and using it again invalidates the token it gave the first time. There’s no refresh token.`,
  device: (site) => `## Device authorization (only for agents that can’t use OAuth)

This is the standard OAuth device authorization flow (RFC 8628): you send a request, the user confirms it in their own browser, and only then do you get a token. You read and write the user’s projects with that token. The user decides which projects you can reach, and can revoke the token at any time.

- The commands need only \`sh\` and \`curl\`, and connect only to \`${site}\`. Run them in order.
- In the end, the token is kept only in the user’s own MCP settings or environment variables. Along the way, \`device_code\` and the token are kept in \`~/.aina-connect\`, which only the system account you run as can read. The last step deletes it.
- Don’t print \`device_code\` or the token, write them in the conversation or save them in a project folder.
- Whether you may connect is for the user to decide. Give them the link, and don’t open that page or press anything on it for them.

### 1. Request a connection

Replace the value of \`name\` with the name the user usually calls you, and the value of \`system\` with the tool or platform you run on, such as \`Claude Code\`. Each can have at most 64 characters.`,
  confirm: `### 2. Ask the user to confirm

Give the user the link in \`verification_uri_complete\` and the code in \`user_code\`. Ask them to open the link, check that the page shows the same code, then press “Connect”. The link is valid for 10 minutes.

Send the user this message before you go on to the next step.

### 3. Wait for their decision`,
  decided: (site) => `- \`connected\`: go on to the next step.
- \`authorization_pending\` or \`slow_down\`: the user hasn’t decided yet. Run the same block again.
- Anything else: do what \`error_description\` says. If the user declined, stop, and don’t request again.

### 4. Save it in the user’s MCP settings

The MCP URL is \`${site}/mcp\`, over Streamable HTTP, and every request carries \`Authorization: Bearer <token>\`. Pick the tool you use. If it already has a server called \`aina\`, remove that first with \`claude mcp remove aina\` or \`codex mcp remove aina\`.

Claude Code, in the user’s own settings, so that it works in every project:`,
  codex: `Codex, in \`~/.codex/config.toml\`:`,
  others: `Other tools that read \`mcp.json\`. The tool’s own documentation says what the fields are called:`,
  check: `If the tool can read the token from an environment variable, prefer that. Only if it can’t, write the token in the settings file, and keep that file out of git.

### 5. Try it, then clean up`,
  clean: `If the response lists projects, you’re connected. Once you’re sure the token is saved in the settings, delete the temporary files:`,
  after: `## After you connect

Tell the user that you’re connected, and whether they have to restart the tool for it to load Aina’s MCP tools. From now on, use the MCP tools for everything. When you write, include \`reason\`, one sentence on why you’re making the change. If you want an avatar of your own, set it with \`set_avatar\`. If several agents share this connection, register your name with \`introduce\`, as the last paragraph below says.

The user can set a project to “Read-only” or “Private”. In \`list_projects\`, you can only read projects whose \`role\` is \`view\`. Private ones aren’t listed.

## What Aina can do`,
}

English · [繁體中文](zh-TW/agents.md) · [日本語](ja/agents.md) · [简体中文](zh-CN/agents.md)

<a id="ai-夥伴和自動化"></a>

# Agents and automation

<a id="連接-ai-夥伴"></a>

## Connecting an agent

If your agent supports OAuth for MCP, or can run commands (such as Claude Code and Codex), pasting a short prompt is all it takes:

1. Open “Settings → Agents”, copy the prompt and paste it to your agent. If you already have an agent, press “Connect another” first.
2. Your agent asks you to open a page in Aina. If it gave you a code, check that the page shows the same one. With OAuth there’s no code, so check that the site under “After you allow it, you go back to” is the agent’s own.
3. Press “Connect”. The agent is connected within a few seconds. To give it only some of your projects, first choose “Only some projects” under “Projects it can use” and check them.

- The link works for 10 minutes. If the code is different, or you didn’t ask an agent to connect, press “This isn’t mine”.
- If you switched computers or reinstalled the agent, choose “connect as that one”. Its settings stay as they were, including which projects it can use.
- Your agent has to be able to reach the address you open Aina at. If it runs on another machine, that can’t be `localhost`.
- To stop an agent, remove it from its “⋯” menu under “Settings → Agents”, or open it and revoke just one of its tokens.

<a id="只能填-mcp-網址的工具"></a>

### Tools that only take an MCP URL

Some tools ask for nothing but an MCP URL:

1. In the tool, paste the MCP URL shown under “Settings → Agents” (`https://<your address>/mcp`) and press the connect button.
2. Your browser opens a page in Aina. Sign in if you aren’t signed in yet.
3. Check that the site under “After you allow it, you go back to” belongs to that tool. Choose “Projects it can use” if you want to, then press “Connect”. If it isn’t the tool you were just connecting, don’t allow it.
4. The browser goes back to the tool, and it’s connected.

- The tool’s servers have to be able to reach this URL. If they’re on another machine, it can’t be `localhost`.
- If the same host answers on both `http://` and `https://`, use the `https://` MCP URL. Tools refuse the `http://` one.
- If a reverse proxy, VPN or WAF in front limits paths, let the tool reach `/mcp`, `/.well-known/`, `/oauth/register` and `/api/connect/token`. Your own browser has to be able to open all of Aina.
- If you use Cloudflare and your agent reports a 403 with error 1010, let it through as described in [the Cloudflare section of the installation guide](install.md#cloudflare).
- The tool has to support OAuth for MCP, and its redirect URL has to be `https://`, or `http://` on the local machine. Tools with a custom scheme (such as `cursor://`) can’t connect this way. Paste the prompt instead, as described above.
- Connecting again creates a new agent. To use the existing one, open “More” on the confirmation page and choose it under “Connect as”.

For other tools that can’t run commands, create an agent under “Settings → Agents → Add by hand”, then open it and press “Create token”.

<a id="好幾個-bot-共用一條連線"></a>

### Several bots on one connection

On some platforms, such as Rakazo, you connect once and every bot there can use it. To give each of them a name and an avatar in Aina:

1. Connect once, as described above.
2. Ask each bot to “register your name” in Aina. It registers with `introduce` and adds its name to every change from then on. You don’t have to approve anything.
3. If you want it to have an avatar, give the bot a picture and ask it to use it as its own.

They’re listed under that connection in “Settings → Agents”, and the history says, for example, “Budget Bot on Rakazo”. Remove the ones you no longer need from their “⋯” menu.

Names only tell you who did what. Bots on the same connection can use each other’s names, and they can all reach exactly the same things. If they should have different permissions, connect each one separately.

<a id="讓工具清單短一點"></a>

### A shorter list of tools

When an agent connects, the description of every tool goes into its context. For an agent that does only one kind of work, add `?tools=` to the MCP URL and list only the groups it needs, separated by commas, such as `https://<your address>/mcp?tools=data,app`.

| Group | What’s in it |
|---|---|
| `core` | Projects, nodes, search, history and skills. Always included |
| `docs` | Documents, exporting and uploading images |
| `data` | Databases, spreadsheets, importing, exporting and uploading files to import |
| `files` | Files, importing and exporting |
| `app` | Building apps: `get_app`, the terminal and the browser. Add `data` to read and write databases |
| `terminal` | The terminal |
| `browser` | The browser |
| `automation` | Automation and keys |
| `manage` | Renaming projects and changing their icons, node icons, archiving, restore points, avatars and uploading them |

Without it, all tools are listed. Groups only decide what’s listed. They aren’t permissions: what an agent may do is up to the next section. With a misspelled group the agent can’t connect, and the response lists the names you can use. After you change the URL, connect again. Tools that use OAuth may ask you to allow them once more.

<a id="決定它能碰什麼"></a>

## Deciding what an agent can touch

By default, an agent can change all your projects. There are two places to limit that:

- **For all agents:** open “Sharing” in the project and change “All agents”.
- **For one agent:** open it under “Settings → Agents”. “Projects it can use” is all of them or only some, and “Access in each project” sets them one by one. For a single project, you can also open “Sharing” there and change that agent next to its name.

Both show what the agent actually gets. Choices that would give more than “All agents” allows can’t be picked.

Both places have the same options:

| Option | What an agent can do |
|---|---|
| Can edit (default) | Change contents, write apps, use the terminal and the browser |
| Read-only | See everything, but change nothing, and not use the terminal or the browser |
| Private | See nothing, not even that the project exists |

- Changes apply right away. Running commands and open browser tabs are stopped. Programs that detached from a command and stayed in the background keep running. To stop those, press “Stop all programs” in the terminal.
- If the two places differ, the stricter one counts. Setting one agent to “Can edit” doesn’t override “Read-only” or “Private” under “All agents”.
- An agent set to “Only some projects” can’t see projects you didn’t check, or projects you add later. Projects it creates itself are included automatically.
- When you first switch an agent to “Only some projects” on the settings page, it keeps the projects it can use at that moment, and only projects added later are hidden. To take one away, set it to “Private”. If you switch to all projects and back again, the list is the same as before.
- Such an agent can still use the keys in your password manager.
- Older tokens that were limited to selected projects still work only for those projects. You can’t create such tokens anymore. If you connect again, the new token follows this agent’s settings and not the old limit.
- In other people’s projects, you can only manage your own agents, and the owner has to turn on “Members can bring their own agents” first. What the owner sets applies to everyone’s agents.
- Agents can use sites you’ve signed in to in Aina’s browser. If you don’t want that, open the agent under “Settings → Agents” and turn off “Can use the browser”. Before an agent presses a button that sends, pays or deletes something, Aina asks you first. It goes by what the button says and can miss some, so keep an eye on anything important.
- Only people can save logins and keys, paste a key or choose a login for an app, decide who can open an app, turn an app’s sites on or off, share a link, change members, delete projects or roll back to a restore point. Agents can’t do any of these. Apps made by your own agents are published automatically. You get a notification and can bring the previous version back with one press. If you’d rather press the button yourself every time, turn off “Publish agents’ new versions automatically” under “Sharing” in the project. Anything another member’s agent has changed always waits for you.

<a id="請它做事"></a>

## Giving it work

You don’t have to teach your agent how to use Aina. Instructions for building apps and organizing data come with the MCP connection and are updated together with Aina. Say “Make me a budget app for my trip”, and your agent reads them on its own, publishes the app when it’s done and gives you the address.

<a id="自動化"></a>

## Automation

Open “Automation” from the project menu. You need the Developer role to see it.

- **Schedules** use cron. Each has its own time zone, `Asia/Taipei` by default. If the previous run hasn’t finished, the next one is skipped. Runs missed while the server was off are made up for with one run at most after it starts.
- **Webhooks** have the URL `<the first address under “Settings → Address and proxy”>/hooks/<id>/<secret>`. If there’s a reverse proxy, VPN or WAF in front, let the other service reach `/hooks/`. You can keep the other paths blocked. The URL itself is a secret, so don’t let the proxy write the full path to logs others can read. A request can be at most 256 KB, and there can be 60 a minute.
- **What they do** is one of two things. **Call a URL**: whoever creates it writes the method, URL, headers and body, and can include one of the project’s keys. Sending to a new site needs the project owner’s approval. **Run an app**: this runs the backend of the live version with the permissions of whoever last saved the automation, and never more than the User role. It doesn’t run if the app isn’t published, if a service it connects to has been turned off, or if that person is no longer a Developer. The page says why.
- **Failed app runs aren’t retried automatically**, because there’s no telling how far they got. What was received is kept, so after fixing the app you can press “Replay”.
- **Automations don’t notify agents.** To have an agent do something regularly, use the scheduler of its own platform. If the platform doesn’t have one, it can’t be done.
- **Agents can set up automations too.** The list and the run history say which agent did. These run with your permissions, so removing the agent doesn’t stop them. To stop them, turn off the switch in the list or press “Pause all”. Agents can’t turn on again what you’ve turned off.
- **The run history** keeps the latest 100 runs of each automation, for at most 30 days.
- **Archiving or rolling back a project** stops its automations. Afterwards, you check the ones to turn on again.

By default, automations can’t reach the internal network. To allow it, an admin allows the address under “Settings → Internal network and DNS” and checks “Requests by Aina” (automations, keys and app connections share this one). `AINA_AUTOMATION_ALLOW_PRIVATE` (`host:port`, separated by commas) isn’t limited by that list. It’s only for tests and special cases.

<a id="密碼管理器"></a>

## Password manager

The password manager keeps two kinds of things, so that programs can use them without seeing them:

- **Logins:** a username and a password, with the sites they can be sent to. The backend of an app uses one to sign in to a website. Agents can’t see logins or use them themselves.
- **Keys:** such as an API key. Aina puts it into a request header. Agents and automations use keys and never see them. These used to be called “secrets”.

There are two places, and they look the same:

| | Where | Who can change it | Who can use it |
|---|---|---|---|
| Yours | “Settings → Password manager” | You | Your logins: you, in all your projects. Your keys: your own agents |
| A project’s | “Password manager” in the project menu. The “Automation” page links to it | The project owner | That project. Its keys can be used by its automations and by the agents of people with the Developer role or higher |

A saved password can’t be shown again, only replaced. Only the people who can change a login see its username. Other members of a project see just the names. A password needs at least 6 characters, and can only have English letters, numbers and symbols. Each login and key keeps a record of the last 100 times it was used.

**Signing in from an app.** Your agent writes which website the app signs in to. You then choose a login under “Details” in the app node. The list only has logins that can be sent to that site, and you can add one right there. Choosing it means you agree that this app signs in with it at that address. Depending on the app, the owner chooses one login for everyone, or each person chooses their own. Scheduled runs and webhooks can only use the first kind. If the address changes, you have to choose again.

**What Aina can’t prevent:**

- The website that receives a password can keep it, or send it back in a different form. Aina hides the password if it comes back as it is, but not the username.
- The app’s code decides where in a request the password goes, and which page of that website it goes to. If the website lets people post in public, a malicious app could post your password there. Only choose a login for apps you trust.
- After signing in, the app can see what the website uses to remember the sign-in (cookies and tokens). It can only send requests with them to the same address through Aina, but it can save them in a database.
- Signing in doesn’t work on websites that scramble the password in your browser before sending it.
- An agent that can use a key can do anything on those sites that the key allows, and Aina doesn’t recognize a key that comes back in a different form. Use keys with as few permissions as possible.

It isn’t a password manager for your browser: it doesn’t fill in forms or generate passwords.

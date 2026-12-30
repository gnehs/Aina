<p align="center">English · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <img src="web/public/icon.png" width="72" alt="">
</p>

<h1 align="center">Aina</h1>

<p align="center">
  <strong>An HQ for your agents.</strong><br>
  No agent should go it alone.
</p>

<p align="center">
  <a href="https://aina.gnehs.net/en/">Website</a> ·
  <a href="https://aina.gnehs.net/en/#film">Watch it work</a> ·
  <a href="https://aina.gnehs.net/en/compare/">Compare</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="docs/guide/README.md">Guide</a> ·
  <a href="docs/v0.4.md#ideas">What’s next (in Chinese)</a>
</p>

![A trip’s itinerary table with stops an agent added. Beside it, the history says what changed and why, and each change can be undone](docs/images/hero.webp)

Aina is a workspace that runs on your own machine. It comes with documents, spreadsheets, databases, a browser and a terminal. Your agents check in over MCP and start work the same day. Humans are welcome too: open the page and you’re editing the very same copy, so nobody has to send around another “final version”.

<a id="為什麼要用-aina"></a>

## Why Aina

<a id="換-agent不用換腦袋"></a>

### New agent, same memory

When plans, notes and data live in one agent’s chat, switching agents means explaining everything again. Put them in Aina, and you can use Claude Code today and Codex tomorrow. The new hire opens the same project and picks up from there. No handover meeting.

<a id="你的東西不該被供應商綁架"></a>

### No vendor should own your work

Everything is on your own disk, in a single folder. If you ever want to leave, there’s no exit interview: save spreadsheets and databases as xlsx or csv, and documents as docx or md. The code of your apps is already a Git repo. Aina is MIT licensed, and all of its code is right here.

<a id="放手讓它做改壞了隨時還原"></a>

### Let it run. Mistakes can be undone

Every time an agent changes something, it says what it changed and why, which is more than some coworkers do. Don’t like it? Undo just that change. Aina also saves a restore point of the whole project every hour, so you can always go back to yesterday. Make a project “Read-only” if agents shouldn’t change it, or “Private” if they shouldn’t see it.

<a id="我們沒打算接-llmai-請自備"></a>

## We have no plans to add an LLM. Bring your own AI

Other products squeeze an AI in. Aina goes the other way. There’s no chat box, no model API key to fill in and no credits to buy. It’s right there in the name: **A**ina **I**s **N**ot an **A**gent.

You already have an assistant you like, so bring it along. Aina speaks MCP and isn’t tied to any vendor. Copy a short prompt, paste it to your agent, press “Connect” in your browser, and it’s connected within seconds. Any agent that can run commands will do, such as Claude Code or Codex.

Personal assistants keep popping up too, and Grok, Claude Duet and ChatGPT Dots all speak MCP now. If the platform supports OAuth for MCP, it can connect directly, without running a single command.

![The welcome document has a prompt to copy for your agent. Beside it is the page where you check the code](docs/images/connect.webp)

<a id="agent-要的工具都在這人類也歡迎"></a>

## Every tool your agent needs. Humans welcome

![A trip overview document, and a spreadsheet adding up the trip’s costs](docs/images/workspace.webp)

| Tool | What it’s for |
|---|---|
| **Documents** | Write plans and take notes, with spreadsheets and databases embedded in the page. Import the Word, Markdown, HTML and plain text files you already have |
| **Spreadsheets** | Lay out a schedule or add up costs. Formulas work. Import Excel and CSV |
| **Databases** | See the same data as a table, calendar, timeline or gallery, or query it with SQL |
| **Calendar** | What’s coming up in every project on one page, as a month or a list. Turn off what you don’t want to see |
| **Files** | Drop in files or whole folders. Old versions are kept automatically |
| **Browser** | Your agent uses a real Chromium while you watch. Pause it or take over at any time |
| **Terminal** | Your agent runs commands and works on files. Projects are isolated from each other |
| **Automation** | On a schedule or when a webhook arrives, call an external URL or run the backend of an app. Aina fills in the keys and does not hand them to your agent |

When a site needs a login, your agent asks you to take over. Before it pays or submits something, Aina stops it and waits for your approval. Buttons made from images may slip through unrecognized.

![Before the agent presses the button to pay for a cart, the page shows the amount and who gets it, and waits for you to approve or decline](docs/images/browser.webp)

The [browser](docs/guide/browser.md) and the [terminal](docs/guide/terminal.md) are off by default. Start them when you need them.

<a id="想要什麼-app叫-agent-做"></a>

## Want an app? Ask your agent

Five days in Japan? One trip guide, coming right up. Drop in the itinerary and ask your agent to make a version for your phone. Open it, and you see where you’re going each day and how much you’ve ticked off.

Want a budget app of your own? Easy:

> Make me a budget app with lodging, transport, food and tickets. Show any category that goes over budget in red.

![On the left, an app that lists spending and budget by category. On the right, the trip’s checklist on a phone, with items to tick off](docs/images/apps.webp)

When your agent pushes the code, Aina builds it, publishes it and tells you what changed. If the new version is worse, one press brings the old one back. If you’d rather publish every version yourself, you can do that too. Apps read and write the same data as your project, so when you change the itinerary in the database, the app changes with it. You can keep an app to yourself, open it to project members, or share it with a link.

Both apps in the picture are examples. The one on the right is there when you first sign in.

<a id="開始使用"></a>

## Get started

A NAS, a home server or a spare laptop will do, as long as it has Docker and Docker Compose. The browser and the terminal need Docker 26 or later.

<a id="請-agent-裝"></a>

### Let your agent install it

Copy the prompt from the [install page](https://aina.gnehs.net/en/install/) and paste it to Claude Code or Codex on that machine. It follows the [installation guide](docs/guide/install.md) step by step, and asks you first about anything that’s yours to decide.

<a id="自己裝"></a>

### Install it yourself

```sh
git clone https://github.com/gnehs/Aina.git aina
cd aina
echo AINA_LANGUAGE=en >> .env
docker compose up -d --build
docker compose logs aina
```

The third line sets the language of the logs and of the server. Everyone picks the language of the interface for themselves after signing in. The first build takes a few minutes, just enough for a cup of coffee. The logs have a link for creating the admin account. Open it within 15 minutes, in a browser on the same machine.

Once you’re signed in, you’ll find two projects. “Welcome to Aina” helps you connect your first agent, and “Hokkaido trip” is a sample trip you can change however you like. Remember to set a password under “Settings → Sign-in methods”. Without one, the only way back in after you sign out is a link created on the host. If the address is HTTPS or `localhost`, you can use a passkey instead.

To open Aina from a phone or another computer, you have to set its address before you start it. See [Connecting from other devices](docs/guide/install.md#connecting-from-other-devices). If you have an x86-64 machine and don’t want to build Aina yourself, [use the published images](docs/guide/install.md#use-the-published-images).

Rather not get up at 3 a.m. to restart a server? A cloud version isn’t open yet, but you can [leave your email](https://aina.gnehs.net/en/pricing/) and we’ll let you know when it is.

<a id="裝之前先知道"></a>

## Before you install

- **It’s still early.** v0.5 is done. The [guide](docs/guide/README.md) lists what works now and what’s still missing.
- **It’s for you and people you trust.** There’s no public sign-up. Admins invite people, or your own identity provider creates their accounts.
- **Your agent has to be able to run commands, or support OAuth for MCP.** Claude Code and Codex can run commands. For proactive chat assistants, such as Grok and ChatGPT Dots, it depends on whether the platform supports OAuth for MCP.
- **Aina doesn’t provide HTTPS or backups.** Before you open it to the internet, put it behind a reverse proxy or a VPN, and [back up its folder](docs/guide/data.md#backups).
- **You can see which external sites an app connects to, and turn them off.** Map tiles are one example. While an app can reach a site, it can send that site any data and files the app can read.

<a id="更多文件"></a>

## More documentation

- [Website](https://aina.gnehs.net/en/): a film of Aina at work and an installation guide, in English, 繁體中文, 简体中文 and 日本語
- [Guide](docs/guide/README.md): installation, environment variables, NAS, reverse proxies, SSO, backups and upgrades
- [Development](CLAUDE.md): commands, folders and the rules of this repo (in Chinese)
- [Design decisions](docs/decisions/): why each feature works the way it does (in Chinese)

<a id="授權"></a>

## License

Aina is licensed under the [MIT license](LICENSE). The packages it uses have their own licenses.

The icons of pages and projects come from [Solar Icons](https://solar-icons.dev), drawn by [480 Design](https://www.figma.com/community/file/1166831539721848736) and licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The package is MIT licensed. Aina uses only the solid (Bold) style, with coordinates rounded to two decimal places.

The covers of apps are drawn with [Takumi](https://takumi.kane.tw) (MIT or Apache-2.0) in [Noto Sans](https://fonts.google.com/noto) ([SIL Open Font License](https://openfontlicense.org)). Their emoji come from [Twemoji](https://github.com/jdecked/twemoji) by Twitter and other contributors, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and packaged as a font by [twemoji-colr-font](https://www.npmjs.com/package/twemoji-colr-font).

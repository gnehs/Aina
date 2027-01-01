English · [繁體中文](zh-TW/README.md) · [日本語](ja/README.md) · [简体中文](zh-CN/README.md)

<a id="使用說明"></a>

# Guide

Aina is a self-hosted workspace where people and several AI agents work in the same place. This guide covers how to install it, how to set it up, and the limits to know about.

| Page | What’s in it |
|---|---|
| [Installation and settings](install.md) | Docker, addresses, languages, all settings, who owns the files, reverse proxies, NAS, upgrades, and the risks of plain HTTP |
| [Agents and automation](agents.md) | Connecting your agents, schedules, webhooks, password manager |
| [Browser](browser.md) | Starting the browser service, graphics acceleration, checks |
| [Terminal](terminal.md) | Starting the terminal service, what it can connect to, checks |
| [Accounts and sign-in](accounts.md) | What admins can do, passkeys, SSO and SCIM |
| [Data and backups](data.md) | What’s in `/data`, the master key, backing up and restoring |

<a id="目前的狀態"></a>

## Where things stand

Aina is still in early development. v0.6 is done. This is what works today:

- **Accounts:** Sign in with a username and password, a passkey, a one-time link or an OIDC identity provider such as Pocket ID. See your other sessions under “Devices” and sign them out. Admins invite people and manage accounts under “Settings → Accounts and invites”. If your identity provider supports SCIM, people you remove there are disabled here automatically.
- **Projects and members:** Create, archive and unarchive projects. Add members by picking or searching for people on this server, give them roles, and transfer ownership.
- **View links:** Show a whole project, or one page and the pages under it, to people without an account. They can only look. Hidden content is readable too. The owner can close the link at any time. Only the names of apps, browsers and terminals are shown.
- **Sample projects:** On their first sign-in, everyone gets two projects of their own. “Welcome to Aina” helps you connect an agent and give it its first task. “Hokkaido trip” is a sample trip, filled in with a document, a database and an app with a map. Both apps build on an Aina without a network; the map underneath them is downloaded when first needed, about 130 MB for Taiwan and much less for the parts of Hokkaido. Rename them, archive them or delete them. They won’t come back on their own, but you can add a fresh copy from “New project”. “New project” also has a food map of Taiwan: an app with a map, a database behind it, and made-up places and awards that you can ask your agent to replace with a real list.
- **Agents:** Paste a prompt to your agent and confirm on a web page, and it’s connected. See [Connecting an agent](agents.md#connecting-an-agent). You can also add an agent and a token by hand in the settings. Agents read and write through the MCP endpoint (`/mcp`). Projects they create start as drafts.
- **Documents and databases:** Edit both right on the page. When a person and an agent change the same spot, Aina points out the conflict. Databases have table, calendar, timeline and gallery views, and can be queried with SQL.
- **Calendar:** See what’s coming up in all your projects, or in one of them, as a month or a list. Drag an item to change its date. Turn off the projects and databases you don’t want to see; your account remembers. Dates come from the calendar and timeline views of your databases, and agents can ask for the same events. You can [subscribe to it](#calendar-subscriptions) from the calendar app on your phone.
- **Import and export:** Import xlsx, csv, tsv, docx, md, html and txt. Excel and CSV files become databases, with the results of formulas rather than the formulas. Export xlsx, csv, docx, md and pdf. Saving a document as PDF needs the [browser service](browser.md#pdf).
- **Files:** Drop in files or folders, resume interrupted uploads, preview, tag, and keep old versions. Agents can list, download and upload files too.
- **History and restore points:** Every change is recorded. Undo a single change or a whole group. Restore points are created every hour, or by hand, and the whole project can be rolled back to one.
- **Apps:** Agents write apps with Git. After a push, Aina builds the app, publishes it and lets you know, and one press brings the old version back. Before a new version goes live, Aina makes a restore point, so if that version writes bad data, you can roll the whole project back along with it, after being shown what would be lost. If the restore point can’t be made, the new version doesn’t go live. You can also choose to publish every version yourself. An app reads and writes project data with the permissions of whoever opens it. It can keep files of its own, and read and write Files. Keep it to yourself, open it to project members, or to anyone with the link. If it loads external content such as map tiles, you can see which sites it connects to and turn them off at any time. Apps can also have a backend that connects to other services with each person’s own key. This needs the terminal service. See [App backends](terminal.md#app-backends).
- **Browser:** Agents open web pages in a real Chromium while you watch live, pause, take over and approve. The browser service has to be started separately. See [Browser](browser.md).
- **Terminal:** Agents run commands, write code and work on files. You see the output, can stop them at any time, and can open a shell of your own. Each project is isolated and can’t reach any site by default. This is off by default too. See [Terminal](terminal.md).
- **Automation:** On a schedule or when a webhook arrives, call an external URL or run the backend of an app. Every run is recorded. See [Automation](agents.md#automation).
- **Password manager:** Sign-in details, identity details and API keys, your own or a project’s. Agents fill in web forms with them, apps sign in with them, and hidden fields are never shown to either. See [Password manager](agents.md#password-manager).
- **Languages:** The interface comes in 繁體中文, English, 日本語 and 简体中文, and everyone picks their own. See [Languages](install.md#languages).
- **Server settings:** Admins change addresses, SSO, file limits, the browser and the terminal on a web page, and most changes apply right away. See [Settings](install.md#settings).
- **Search:** Finds titles, text in documents, database rows, file names and tags. It doesn’t find what’s inside files.

This is still missing:

- Sharing just one part of a project with members.
- Generating images, and bringing other calendars into Aina.
- Copies of a project to try things in.
- Built-in HTTPS. For an encrypted connection, put Aina behind a reverse proxy or a VPN.

Ideas for later are under [“還在想” in the v0.4 requirements](../v0.4.md#ideas) (in Chinese). None of them is decided yet.

<a id="calendar-subscriptions"></a>

## Calendar subscriptions

Your phone or computer can show an Aina calendar in its own calendar app. Open a calendar, press “Subscribe” and create an address. It only goes one way: you change things in Aina, and the calendar app picks them up when it next asks. How often that is depends on the app, and Google Calendar can take hours.

- **The address works like a password.** Anyone who has it can read that calendar without logging in. It is part of the path, so proxies and tunnels in front of Aina write it in their logs. If it gets out, change it or turn the subscription off.
- **The app has to reach Aina.** An iPhone or a Mac fetches the address itself, so away from home it needs an address that works from there. Google Calendar fetches from Google’s servers, so Aina has to be reachable from the internet.
- **Another sign-in in front of Aina blocks it.** Calendar apps can’t get past the login page of a reverse proxy or an access gateway. Let requests under `/calendar-feed/` through without it.

Changes to `AINA_ORIGIN` or the port change the address, and calendars that subscribed have to be added again.

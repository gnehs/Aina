---
name: build-app
description: All the steps to build an app from nothing until it’s live, with an example you can change. Read this before you build or change an app.
---

# Build an app

The steps below build a reading list. Follow them for your own topic and keep the order: when data goes in a database, you need its id before you can write the code. Each piece of JSON is exactly what to pass to that tool, so you don’t have to look the tool up first.

When the user left something open, build the most likely version, and tell them at the end. Before you start, decide three things: what they’ll do most often, which number or list they want to see most, and the unit of the numbers (a currency, kilograms).

If you’re changing an existing app and its `aina.json` has no `look`, first read “Move an older app to a new style” in `app-ui`. Until that’s done, no change can go live.

## 1. See what the project has

Look at the tree with `get_project`, and at the existing tables with `list_tables`. If people already keep this data here, use it. Don’t create a second copy.

- To push code, your role has to be `develop`. If it isn’t, stop and ask the user to change it.
- Every write needs a `reason`. Writes to the tree and to databases also need a `basis`: the first time, use the one from `get_project`, and after that, `change.rev` from the last response. The id of a new node is `value.id` in the response.

## 2. Create the database

```json create_node
{ "projectId": "prj_…", "basis": 0, "parentId": null, "kind": "database", "title": "Reading list data", "reason": "Data for the reading list app" }
```

A new database has one empty table, “Table 1”. Add your own tables and delete that one in the same call:

```json change_tables
{
  "projectId": "prj_…",
  "nodeId": "nd_…",
  "basis": 0,
  "reason": "Tables for the reading list app",
  "ops": [
    {
      "op": "add",
      "name": "Books",
      "columns": [
        { "name": "Title", "type": "text" },
        { "name": "Author", "type": "text" },
        { "name": "Status", "type": "select", "options": ["Want to read", "Reading", "Finished"] },
        { "name": "Current chapter", "type": "number" },
        { "name": "Date finished", "type": "date" }
      ]
    },
    { "op": "delete", "table": "Table 1" }
  ]
}
```

- Use one database per app. Things that have data of their own (people, shops, places) get their own table. Link to it with a `relation` column. Don’t repeat them as text. Tables you add in the same call can link to each other.
- The first column is the name of the row. Relations and search show it. Put text there that people understand, not an id.
- Don’t store numbers you can calculate (totals, balances) in a column. Calculate them on the screen.
- People also read and change these tables themselves, so give tables and columns plain English names.
- Don’t add made-up data. People would have to delete it themselves.

## 3. Create the app and get its code

```json create_node
{ "projectId": "prj_…", "basis": 0, "parentId": null, "kind": "app", "title": "My reading list", "reason": "The user wants a reading list app" }
```

```json get_app
{ "projectId": "prj_…", "nodeId": "nd_…" }
```

Remember `folder`. Below it’s written as `apps/…`. If `howTo` tells you to `git clone`, this Aina has no terminal, so follow the last section instead. Otherwise the project’s tree needs a terminal node. Create one only if there isn’t one yet:

```json create_node
{ "projectId": "prj_…", "basis": 0, "parentId": null, "kind": "terminal", "title": "Terminal", "reason": "For writing the app" }
```

The repo is put in `~/app` automatically. Always read this file before you write any file. It has the rules of this repo, and reading it also updates `~/app`, so that your new app is there:

```json read_file
{ "projectId": "prj_…", "path": "app/AGENTS.md" }
```

In an older repo, `AGENTS.md` and `types/` can be out of date. What counts is the attached [AGENTS.md](AGENTS.md) and the types attached to `app-data` and `app-ui`.

## 4. Write the code

Read these two first, then the example. The first says which component to use when. The second lists all components, each with a one-line example:

```json read_skill
{ "skill": "app-ui" }
```

```json read_skill
{ "skill": "app-ui", "file": "components.md" }
```

If you need totals, relations or several tables, read `app-data` too.

The example is attached. Change it to fit your app, keep the way it’s written, and save it under `app/apps/…/` with `write_file`:

| File | Attached file |
|---|---|
| `aina.json` | [example/aina.json](example/aina.json) |
| `src/App.tsx` | [example/App.tsx](example/App.tsx) |

`src/main.tsx` only puts `App` on the screen. A new app starts out in Traditional Chinese, so make one change there: write `document.documentElement.lang = 'en'` as the first line and keep the rest. Then the words, dates and numbers of `@aina/ui` are in English too. The template’s `src/App.tsx` is also in Chinese, and yours replaces all of it.

To connect to another service with a key (such as a photo library) or to sign in to another site, you also have to write `server/index.ts`. First read “Backend” in `AGENTS.md`. If the data is in that service, you don’t need a database. After you push, ask the people who will use the app to press “Connect” on the project’s page and paste their key. Then try it once with `call_app`, as described in `debug-app`. For signing in, see “Signing in to a site” in `AGENTS.md` instead: check with `list_secrets` which fields the item for that site has, list the ones you need in `fields` under `connect`, have the program put them into the body with `field()`, and after you push, suggest that item with `suggest_login` and tell the user to press it on the project’s page.

`look` in `aina.json` decides how the screens look, and it’s required. Choose it by “Choose a style” in `app-ui`, with a color that fits the subject. `cover` is the app’s cover. It shows on the project’s page and in the preview of a shared link. Change the sentence to fit your app. Say what the app does, and leave out anything from the data. Without it, the app gets a default cover. The other options are in “Cover” in `AGENTS.md`.

The example only has one table and one list. Filter, load more rows and change numbers in place the way it does. For the rest, choose components that fit your data. “Easy to scan” in `app-ui` says how to decide what’s the largest on each screen and how to group things.

## 5. Check and push

Once you push and the build succeeds, the app is live, and people who are using it get the new version. Push only when what you have works, never when it’s half done. Before you change a lot on the screens of an app people use, show the user first, as described in “Look before it goes live” in `debug-app`.

```json run_command
{ "projectId": "prj_…", "command": "cd ~/app && bun run typecheck && git add -A && git commit -m 'First version of the reading list' && git push", "reason": "Check and push" }
```

Read the output:

- “version N is live” comes with the URL. Version 1 is the empty template.
- “isn’t live” is followed by the reason. Ask the owner to publish it, as described in step 7.
- A failed build lists the file, the line and how to fix it. Fix it and push again.
- “There are N things to watch out for” means that it builds but something breaks in use, such as styles that are blocked. Even if the version is live, fix those lines and push again. Components and colors you wrote yourself are listed here too. “Screens” in `AGENTS.md` says what to do with them.

Neither the type check nor the build tells you about a misspelled table or column name, so compare them with `list_tables` once more before you push.

## 6. Look at the screen

```json browser_open
{ "projectId": "prj_…", "app": { "nodeId": "nd_…", "version": "preview" }, "read": true }
```

The tree needs a browser node (its `kind` is `browser`). Create one only if there isn’t one yet. If `browser_open` isn’t in your list of tools, your user turned off the browser for you: skip this step, and tell the user at the end that you haven’t seen the screen. If you see a problem, read `debug-app`. If you broke an app that’s in use, first go back to the previous version with `publish_app` and `number`, then fix it.

Look at the cover too. The answer comes with the picture. If the text is cut off or the color doesn’t fit, change `aina.json`:

```json get_app
{ "projectId": "prj_…", "nodeId": "nd_…", "cover": "preview" }
```

If the user wants to watch while you make changes, read “Let the user watch” in `debug-app`.

## 7. Tell the user

Give them the URL from the output of the push. Don’t put a URL together yourself, and don’t explain how to find the app in the sidebar. Say:

1. What’s on the screen, which data it reads and writes, and which external sites it connects to.
2. That only the owner and developers can open it. To let others use it, the owner changes “Access” in the app node.
3. What you haven’t tried yourself.

If the push said “isn’t live”, leave a note with `publish_app` and give the `url` from the response to the owner. When they open it, they see your note, can look at a preview and then press “Publish”. You don’t have to wait:

```json publish_app
{
  "projectId": "prj_…",
  "nodeId": "nd_…",
  "note": "Lists all your books. You can add them, change their status and delete them. It reads and writes “Reading list data”.",
  "reason": "The first version is ready"
}
```

In `note`, write what changes for them and which data is affected.

## Without a terminal

Do steps 4 and 5 on your own computer. Make an empty folder first, and clone inside it. Put the token you use for MCP in the environment variable `AINA_TOKEN`. Written this way, it isn’t saved in the repo or the keychain. `git push` uses it later too, so set it again whenever you open a new shell. `REPO` is `repo` from `get_app`:

```sh clone
git clone \
  -c credential.helper= \
  -c credential.helper='!f() { echo username=agent; echo "password=$AINA_TOKEN"; }; f' \
  "$REPO" aina-app
```

The files are in `aina-app/apps/…/`. To check types, first do what “Check types on your own computer” in `AGENTS.md` says: install the packages in the folder above the repo. If you don’t have a computer to use either, tell the user.

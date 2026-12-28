---
name: debug-app
description: What to check when an app doesn’t build, opens blank, has backend errors or can’t read or write data, how to look at the screen yourself, how to look before it goes live, and how to let the user watch while you make changes.
---

# When something is wrong with an app

First call `get_app`, and look at these in order:

| Look at | What it means |
|---|---|
| `ok` in `latest` is `false` | The build failed. `issues` has the file, the line and how to fix it. The older version that’s live isn’t affected |
| `runtimeErrors` | Errors that were thrown when someone opened the app. `stack` already points to your files and lines. `number` is the version. Errors of old versions stay in the list after you fix them |
| `live` is `null` | The app isn’t live yet, or the owner unpublished it |
| `access` | Who can open the live version. Look here first when someone says they can’t open it. Only the owner can change it |

`runtimeErrors` only has errors that nothing caught. An empty `catch` hides them from you, so always show them.

## Symptoms

| Symptom | Cause | Fix |
|---|---|---|
| The build fails and says that `aina.json` has no `look` | This is an older app. Its screens have to use the current components before a new version can go live. The list after it says where the app has components and colors of its own | Follow “Move an older app to a new style” in `app-ui`. Don’t just add `look` and push: it builds, but the live screens would be a mix of old and new |
| A column is always empty | Its name isn’t the same as in the table. Reading gives no error | Compare the names with `list_tables` |
| A relation column is empty | It links to another database that isn’t declared | Add that database to `read` in `aina.json` |
| A file column is empty | The file isn’t in this app’s own folder | Save files with `files.upload()`. Set `files` in `aina.json` to `true` only if you need to read the rest of Files |
| `not_found` | The node isn’t in `aina.json`, was deleted, or this person can’t see it | Declare it and push again |
| An external image or `fetch` is blocked, and the console says it violates the Content Security Policy | The host name isn’t in `sites`, this version isn’t live yet, or the owner turned the site off | Look at `reach.open` from `get_app`. If the site is in `reach.closed`, ask the owner to turn it on in the app under “Details”, then “Connections”, then open the screen again |
| External images or `fetch` fail only in your browser, but `reach.open` has the host | Your browser doesn’t send `Authorization` for the app. In a preview it only sends `GET` and `HEAD`. It doesn’t accept files of 16 MB or more, or `EventSource` | If it’s one of these, nothing is broken. Ask the user to open `preview` and check. Don’t change the code because of it |
| Pressing an external link doesn’t show “Open an external site?” | The line in the console that starts with “Aina didn’t open the link” gives the reason. In your browser this always happens | Do what that line says. When you test it yourself, seeing that line is enough. Ask the user to check that the link opens |
| Pressing an external link makes the screen blank, and the console doesn’t say “Aina didn’t open the link” | This is an old version, built before external links worked | Change any file of that app and push again |
| `fetch` to an external site fails because of CORS | That site doesn’t accept `Origin: null` | Use another service, or fetch the data yourself and write it to a database |
| `not_allowed` when writing in a preview | A preview can only read | Hide the button with `canWrite` |
| `invalid` | A value doesn’t fit its column | `issues` says which cell, and how to fix it |
| A total is lower than it should be | You only added up the rows you got | Use `sql()`, as described in `app-data` |
| Data is read again and again | A dependency of an effect is a new object each time | Put the query options outside the component |
| Styles don’t show up | They’re in `<style>`, in CSS-in-JS, in `style="…"` in an HTML string, or set with `setAttribute('style', …)` | Use a class from a CSS file, or set `el.style`. `issues` from `get_app` says which line of the app it is |
| The type check can’t find a package, in code you got with `git pull` | Someone else added a package | Run `pnpm install` in `~/app` |
| `aina-dev` or the build says the lockfile doesn’t match | Only `package.json` was committed | Run `pnpm install`, then commit `pnpm-lock.yaml` too |
| Settings are gone after a refresh | They were stored in the browser | Write them to a database |
| You fixed it, but others still see the old version | The new version isn’t live. The output of the push says why | Try once more with `publish_app`. If that doesn’t work either, it leaves a note. Give the `url` to the owner |
| The version that just went live is broken | | First go back to the previous version with `publish_app` and `number`, then fix it. You can only go back to the version the owner chose last, or to one that went live after it |

## Look at the screen yourself

After a push that builds, open `preview` with `browser_open`. Your user can turn off the browser for you. If they did, say that you haven’t seen the screen. Don’t put together a page on your own computer to look at instead.

1. Read text and buttons with `browser_read`. Use `browser_screenshot` only for the layout. After the desktop size, use `resize` of `browser_act` with `size` set to `phone`. Read once more and take another screenshot. Check that no text is squeezed, nothing goes past the edge of the screen and every button can be pressed. Then set it back to `desktop`.
2. With `browser_devtools`, set `show` to `console` to see errors, and to `network` to see requests.
3. `preview` can only read, so buttons and forms that write don’t appear. To test what you write, use the MCP tool `write_rows` with `dry_run`. It checks the values and saves nothing. Tell the user that you haven’t tried the form. You can see maps, images and data of external sites, but only those in `reach.open` from `get_app`. A site you just added to `sites` can be reached once that version is live.
4. To see the screen with data, create a database of your own with made-up data, and point a trial app to it (see “Look before it goes live”). Upload photos to Files first, and set `files` to `true`. Delete the made-up data afterwards.
5. With `version` set to `live`, you really write to the user’s data. Unless they agreed, only look and don’t press anything. Don’t write test rows to their database either.

Put calculations such as money, splitting costs and dates in a file that doesn’t import the SDK, and test it with `bun test`. Keep the test files outside `~/app`.

## Look before it goes live

What you push to main goes live, and your browser can’t open a screen in development. Before you change a lot on the screens of an app people use, make a trial app next to it. Pushing that one doesn’t touch the original:

1. Create a node whose `kind` is `app` with `create_node`, with “(trial)” after the name. Get its `folder` with `get_app`, then run `git pull`.
2. Copy the files from the folder of the original, but keep the `name` in `package.json` of the trial. If the app uses other packages, run `pnpm install` again. In `aina.json` of the trial, move every node from `write` to `read`, so it can’t change real data. If the app has files of its own, set `files` to `true`.
3. Change the trial and push. Open `preview` of both and compare. Then give the user the address from the output of the push, and say that nothing can be saved in this one. Only the owner and developers can open it.
4. Once the user agrees, delete the node of the trial with `delete_node`, move the files of the screens back to the original folder, delete the folder of the trial, and push. Keep `write` and `files` in `aina.json` as they were in the original.

Don’t change `packages/` during the trial: that changes the original too. If the app has `connect`, someone has to connect the trial again, and what it writes to that service is real. Take those calls out first.

## Let the user watch

Use this when the user wants to see the screen while you make changes together:

```json run_command
{ "projectId": "prj_…", "command": "cd ~/app/apps/… && aina-dev", "timeout": 3600, "waitSeconds": 2, "reason": "Let the user watch while I make changes" }
```

The server is running when the output shows an address that ends in `/dev/`. Then give the user `devUrl` from `get_app`. If the address isn’t there yet, keep looking with `check_command`. From then on, their screen updates every time you save a file.

- Only people with the Developer role or higher can open it. Your own browser can’t. To look at the screen yourself, push and open `preview`. You can try the backend with `call_app`.
- It can only read data, and only what `aina.json` of the last successful build declares. If you change that file, push first. Only `look` counts as soon as you save.
- A project can only have one app in development at a time, for at most 60 minutes. After that, start it again. Use `check_command` to see the output and to stop it.
- If the output says there’s no such directory, or to run it in the folder of an app, `~/app` doesn’t have this app yet. Run `git pull` with `run_command` first.
- You still have to push when you’re done. What goes live is the code you pushed, not this screen.

## When something is wrong with the backend

1. Call the path with `call_app`, and look at the status and the response. For errors in a preview or in development, the response has the file and the line. You don’t need the browser.
2. See what that run printed with `get_app_logs`. To find errors other people got, set `failedOnly`. For other people’s requests to the live version, you only get the status and where the error happened. Go to that place, and cause the same error with a request of your own.
3. Fix it, push, and call it again with `call_app`. For code you haven’t pushed, set `version` to `dev`, and start `aina-dev` in the terminal first (see “Let the user watch”).

```json call_app
{ "projectId": "prj_…", "nodeId": "nd_…", "path": "/api/albums", "version": "dev" }
```

```json get_app_logs
{ "projectId": "prj_…", "nodeId": "nd_…", "limit": 5 }
```

`call_app` uses the preview, so writes always fail. If the response is `not_connected`: for a key, ask the user to press “Connect” on the project’s page and paste it; for a login, find the item with `list_secrets`, suggest it with `suggest_login`, and tell the user the project’s page is waiting for them. If it’s `not_agreed`, look at `reach.closed`: if the address is there, the owner turned it off, and if not, this version isn’t live yet. Don’t print personal data with `console`.

A preview can’t send the sign-in of a `login` connection. “Signing in to a site” in `AGENTS.md` says how to try it. Errors once it’s live:

| What you see | What to do |
|---|---|
| `not_connected` | No item was chosen, the chosen one was deleted, lacks a field or had its sites changed, or the connection’s settings changed. Suggest the item with `suggest_login` and ask the user to press it on the project’s page |
| `field_not_declared` | A field that isn’t in `fields` is in the body. Add it, and once it’s live, ask the user to choose again |
| `bad_request` | Most likely a stand-in is where it can’t go. See the type notes on `Connection` |
| Sent back to the sign-in page after signing in | Usually the next request didn’t send the cookies, or a 3xx from signing in wasn’t handled |

## When a push is refused

| You see | What to do |
|---|---|
| `non-fast-forward` or `fetch first` | Run `git pull --rebase` and push again. Only main is accepted, and force pushes aren’t |
| `repo` in the response says that `~/app` is behind | Do what it says. Usually that’s to commit first, then pull |
| 403 or 404 | That command has already ended, or your permissions changed. Start a new `run_command` |

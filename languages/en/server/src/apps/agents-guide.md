# What this repo is

The apps of an Aina project. Each `apps/<name>/` is one app, and belongs to one app node in the tree. After a `git push` to main, the platform builds static files. If the build succeeds, the app goes live, and people who are using it get the new version. For some versions the project owner has to press “Publish”, and the output of the push says why.

The screens are static files. Only write code that runs on the server when you need it, such as to connect to another service with a key or to sign in to another site (see “Backend”). Data goes in Aina’s databases and spreadsheets, and files go in this app’s own folder. Read and write both with `@aina/sdk`. Documents are read-only.

**Before you start, read `build-app` with the MCP tool `read_skill`.** It has the steps, an example and help with debugging, and it’s updated together with Aina. This file and `types/` stay as they were on the day the repo was created. After Aina is updated, the files attached in `read_skill` are the ones that count.

## Folders

| Location | What it’s for |
|---|---|
| `apps/<name>/src/App.tsx` | Start writing the screens here |
| `apps/<name>/src/main.tsx` | The entry point, which puts `App` into `<div id="root">`. Its first line sets the language of `@aina/ui`: `document.documentElement.lang = 'en'`. Add it if it’s missing, and leave the rest as it is |
| `apps/<name>/aina.json` | Which nodes this app uses |
| `packages/<name>/` | Code shared by several apps. Import it by the name in its package.json. The entry point is `src/index.ts` |
| `types/aina-sdk.d.ts` | Types and descriptions of the SDK. Read it before you write code |
| `types/aina-ui.d.ts` | Types, uses and examples of the components. Read it before you write code |

Don’t rename the folder `apps/<name>/`. The platform uses that name to find the app.

## aina.json

```json
{
  "read": ["nd_only_read"],
  "write": ["nd_database_or_spreadsheet_to_write"],
  "files": false,
  "sites": [],
  "connect": {},
  "maps": {},
  "look": { "style": "tool" },
  "cover": {}
}
```

- An app can’t read or write a node that isn’t listed. `write` only takes databases and spreadsheets, and what’s in it can be read too.
- Find the ids of nodes with the MCP tool `get_project`, and the tables and columns of a database with `list_tables`. When you declare a database, you can use all its tables.
- Files this app uploaded don’t have to be declared. Only set `files` to true if you need to read the rest of Files. Those files are read-only.
- `sites` are the external sites the screens connect to. See the next section. Leave it empty if there are none.
- `maps` are the areas the screens show a map of, such as `{ "area": { "bbox": [135.72, 34.95, 135.79, 35.02] } }` (west, south, east, north: longitude first). Aina downloads them itself, with nothing to add to `sites`. `maps.md` of the `app-ui` skill shows how.
- `connect` are the services the backend connects to. See “Backend”. Leave it empty if there’s no backend.
- `look` is the style, spacing and color of the screens. It’s required. See “Screens”.
- `cover` is the cover and its color. It’s optional. See “Cover”.

## Connecting to external sites

By default, an app can only reach Aina. Maps come from `maps` above and need no external site. To load external images, to call a public API, or for tiles `maps` doesn’t have (satellite imagery, for one), add the site to `sites`, such as `["tiles.example.com", "api.example.com"]`.

If book covers always come from the same image host, add that host to `sites`, such as `["covers.example.com"]`. Use the host in the image URLs, not the home page of the service. Store the URL of the image in the database, and show it with `<Image src={url} alt="Book title" />`. Data added later then has a cover too. If images come from hosts that change, save the images to Files first.

- Write the exact host name in lowercase, at most {{sites}} of them. Leave out `https://`, paths and ports. `*`, IP addresses, `localhost` and Aina itself aren’t accepted. List every subdomain.
- New sites can be reached once this version is live, without asking anyone. The owner sees which ones were added. Before that, neither the preview nor `aina-dev` can reach them.
- The owner can turn off any of them. Those are in `reach.closed` from `get_app`. Moving a site to `connect`, using another name for it or pushing a new version doesn’t turn it on again. If you need it, tell the owner why.
- Only https on port 443 works, and only for images, video, audio and `fetch`. Code, styles and fonts still have to be in the repo. WebSocket doesn’t work.
- A URL can’t redirect, because Chrome blocks that. Use the URL it redirects to.
- The other site gets requests without a `Referer`, and with `null` as the `Origin`. For `fetch`, it has to answer with `Access-Control-Allow-Origin: *`. Services that check the `Referer` or a list of allowed domains refuse these requests.
- Requests for images, video and audio, and requests with `credentials: 'include'`, may carry the sign-in that the person who opened the app has on that site. Don’t rely on it to get data, and don’t do anything in that person’s name.
- Your own browser can also reach the sites that are turned on, but without any sign-in or `Authorization`. In a preview it only sends `GET` and `HEAD`. It passes a response on only when all of it has arrived, so `EventSource` and files of 16 MB or more don’t work.
- There’s nowhere to hide a key in a screen. Everyone who opens the app can see a key that’s in its code. For services that need a key or a sign-in, use a backend, as described below.
- By default, the app can’t reach these sites for visitors who opened it with its link. When a request fails, say so on the screen, such as “Can’t load the map”, and keep everything else working.
- The app can send all data it can read to these sites, so only list the ones you really use.

## External links

A plain `<a href="https://…">` is all you need, with no `target` and no “Copy link” button. When a person presses it, Aina shows them the full address and asks. It opens in a new tab only after they press “Open”. The site doesn’t have to be in `sites`.

- `window.open` asks in the same way, but only works right after a person pressed something on the screen. It always returns `null`. The app can’t tell whether the person opened the link or canceled.
- Only `https` and `http` work. Aina doesn’t ask for addresses with a username or password, addresses longer than 2000 characters, and addresses of Aina itself or of this computer. A line in the console that starts with “Aina didn’t open the link” gives the reason.
- Forms and `location` can’t go to another site. Aina ignores links for which your own code calls `preventDefault()`.
- Your own browser doesn’t show this question. When you press a link there, you only see the message in the console. After you push, ask the user to open the preview and check.

## Backend

Only write one to connect to another service with a key (such as Immich), to sign in to another site, or for calculations that don’t belong on the screen. It goes in `apps/<name>/server/index.ts` and has the same shape as a Cloudflare Worker. Its type is `Backend` in `types/aina-sdk.d.ts`. The screens call it with `api('/api/…')`. For the URLs of images and video, use `apiUrl('/api/…')`.

List the services in `connect`. The backend reaches them with `env.<name>.fetch`. Give only the path, and Aina adds the key (for sites that need a username and password, see “Signing in to a site”):

```json
{
  "read": [],
  "write": [],
  "files": false,
  "sites": [],
  "connect": {
    "immich": { "url": "http://192.168.1.20:2283", "key": "each", "header": "x-api-key" }
  }
}
```

- `url` is only the host and the port, without a path. There can be at most {{connections}} connections.
- `key`: with `each`, everyone pastes their own key. With `project`, the owner adds one key for everyone. Leave it out if no key is needed. With `key`, you also have to give `header`. For headers such as `Authorization`, use `"prefix": "Bearer "`.
- By default, only GET and HEAD can be sent. Only add `"write": true` if you need other methods.
- Services without a key work like `sites`: they can be reached once the version is live. For services with a key, ask people to press “Connect” on the project’s page and paste it (“Details”, then “Connections”, in the app node works too). There they choose “Only read” or “Also make changes”. If `url`, `header`, `prefix` or `write` changes, the key has to be pasted again, so get them right the first time.
- Don’t ask people to give the key to you, to paste it on a screen of the app or to put it in the code. The backend can’t see the key either. If it appears in a response, it’s replaced with `*`.
- `fetch` throws `not_agreed` when the address can’t be connected to yet, `not_connected` when no key was pasted, no item was chosen or the chosen one can no longer be used, and `read_only_key` when the app sends a write but the person who pasted the key only lets it read. Say on the screen where to go to fix it.
- While your user has taken over or paused your tab, every `fetch` of the backend throws `held`, even for GET. GET requests to the backend can still read data in Aina. When the tab is closed, its unfinished requests stop, and so does `waitUntil`.
- An admin first has to allow internal addresses for “Requests by Aina”. Until then, `fetch` throws `address_not_opened`. Tell the user to ask an admin to allow the address under “Internal network and DNS” in “Settings”. For a service on the same machine as Aina, use the machine’s IP on the local network and the published port.
- For connections with `each`, your own requests (`call_app`, your tabs) use the key your user pasted or the item they chose, and only GET and HEAD work.
- A response from `env.<name>.fetch` is already decompressed. You can `return` it to the screen as it is. Only connections with `login` get cookies.
- The backend is part of the version, so it changes together with the screens, in the preview and when it goes live. In a preview, it can’t write, and it can only send GET and HEAD to other services. The same limit on other services applies when your own browser opens the live version. With `aina-dev`, the screens can call the backend too. It runs what’s in `server/` and `packages/` in the terminal right now, so the next request after you save uses the new code. It has the same permissions as a preview. `connect`, `read` and `write` come from the last successful build, so push first if you changed them.
- The backend runs in the terminal service. If `backendOff` from `get_app` has text, this Aina can’t run backends, and versions with a backend can’t go live.

Put data files that the backend needs and the repo can’t hold (a model or a large dictionary, for example) in Files, and read them with `env.readFile`.

If you know Cloudflare Workers, this is what’s different:

| Workers | Here |
|---|---|
| `export default { fetch, scheduled }`, `ctx.waitUntil` | The same. `waitUntil` is at most 30 seconds |
| KV, D1 | Not available. Use `env.database()` and `env.sql` |
| R2 | Not available. Use Files. A backend reads it with `env.listFiles` and `env.readFile`, and can’t write to it |
| Secrets in `env` | Not available. Use `connect`, and Aina adds the key or what’s in the password manager |
| The global `fetch` | Has no network. Use `env.<name>.fetch` |
| cron in `wrangler.toml` | Not in a configuration file. Set up schedules and webhooks in Aina’s automation |
| `wrangler dev`, `wrangler tail` | `aina-dev`, and the MCP tools `call_app` and `get_app_logs` |
| WebSocket, Durable Objects | Not available |

### Signing in to a site

For a site that needs things like a username and password or a national ID number, give the connection `login`. It uses an item that a person saved in the password manager. The program never gets its contents.

```json
{
  "connect": {
    "bank": {
      "url": "https://www.example.com",
      "login": "project",
      "write": true,
      "fields": ["National ID number", "username", "password"]
    }
  }
}
```

```ts
import type { Env } from '@aina/sdk'

async function fetchStatement(env: Env) {
  const { bank } = env
  const signedIn = await bank.fetch('/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: bank.field('National ID number'), user: bank.username, password: bank.password }),
  })
  // You have to send the cookies yourself
  const cookie = signedIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  return bank.fetch('/statement', { headers: { cookie } })
}
```

- `login`: with `project`, the owner chooses one item for everyone. With `each`, everyone chooses their own. It can’t go together with `key`, and it needs `"write": true`, or the build fails.
- `fields` lists the fields the program uses, 1 to 10 of them. Without it, it’s `["username", "password"]`. For a site that only needs a password, write `["password"]`. A field that isn’t listed, put into the body, is `field_not_declared`, and nothing is sent.
- Fields are found by name, which has to be exactly the one in the item. You can check what people call them with `list_secrets`. `username` and `password` are the exception: in an item of the login kind they’re found even if the field was renamed.
- After you push, find the item for that site with `list_secrets` and suggest it for this connection with `suggest_login`, instead of asking people to look for it. It only suggests and binds nothing: tell the user there is a card on the project’s page, and one press puts it to use. Do the same on `not_connected`.

```json suggest_login
{ "projectId": "prj_…", "nodeId": "nd_…", "name": "bank", "secretId": "sec_…", "note": "The one you usually sign in to your bank with", "reason": "So the app can read the statement" }
```

- `ready: false` means the item doesn’t list this site, or lacks a field in `fields`; `lacks` says which. The suggestion is kept: ask the user to complete the item in the password manager. If no item fits, ask them to press “Connect” on the card on the project’s page and add one there. Don’t ask them to paste a password or an ID number to you, on a screen of the app or into a database. If `url`, `login` or what’s in `fields` changes, they have to choose again, and you suggest again.
- `username`, `password` and `field()` give stand-ins. The type notes on `Connection` say where they can go, and anywhere else is `bad_request`. Don’t put them in a JSON string inside JSON: they’re escaped only once, so the site gets the wrong contents.
- These connections don’t follow redirects. For a 3xx, read `location` yourself and fetch its path. Sites often set cookies in the response that redirects.
- Previews, `call_app` and your browser can only send GET and HEAD to other services, so signing in can only be tried once the version is live, when a person opens the app or a schedule runs it. Ask the user to try it once you’ve written it. Have the screen say which step failed and the error’s `code`: for other people’s requests, `get_app_logs` only gives the status and where the error happened, not `console`.

### Schedules and webhooks

When nobody has the app open, Aina’s automation can run the backend of the live version. Set the time or the URL with `save_trigger` (`"kind": "app"`), not in `aina.json`.

- A schedule calls `scheduled(controller, env, ctx)`. `controller.cron` is a cron expression with five fields. If many runs were missed, they’re made up for with one run only. So process everything since the last run, and don’t assume that every run happened.
- A webhook arrives as a request to `POST /api/hooks/<hook>`. Tell webhooks apart by their path in `fetch`. If a person turned on signatures in Aina, every request you get here was already verified. If not, anyone who knows the URL can send one. The only headers left are `content-type` and `idempotency-key`, so anything else you need has to be in the body. A replay has the same key, so use it to check whether you already handled the request. Only a 2xx response counts as success. Everything else is recorded as failed.
- In the live version, `/api/hooks/` only accepts what the automation sends. Your screens can’t call it. In a preview, you can test it with `api('/api/hooks/<hook>', { method: 'POST' })`, but it can’t write.
- It runs with the permissions of whoever last saved the automation, and never more than the User role and `aina.json` allow. `env.me()` is that person, not the one who sent the data. Connections with `each` for `key` or `login` always throw `not_connected`, so use `project`.
- If it fails partway, it isn’t tried again automatically. Write it so that running it again doesn’t do anything twice. See the results with `list_runs`, and the error messages with `get_run`.

## Reading and writing databases

A database has one or more tables. Choose one with `table('Table name')`.

```tsx
import { database, newRowId, useRows } from '@aina/sdk'
import { List, ListItem, Loading, Notice } from '@aina/ui'

const trip = 'nd_…'

function Expenses() {
  const from = { database: trip, table: 'Expenses' }
  const { data, error } = useRows(from, { sort: [{ column: 'Date', direction: 'desc' }] })
  if (error) return <Notice tone="danger">{error.message}</Notice>
  if (!data) return <Loading />
  return (
    <List label="Expenses">
      {data.rows.map((r) => <ListItem key={r.rowId} title={r.cells['Name']} meta={r.cells['Date']} />)}
    </List>
  )
}

const expenses = database(trip).table('Expenses')
const rowId = await expenses.insert({ Name: 'Lunch', Amount: 32 })
await expenses.update(rowId, { Amount: 35 })
// Use change when the new value depends on the old one: if someone else changes it too, it reads again and recalculates
await expenses.change(rowId, (cells) => ({ Amount: Number(cells['Amount'] ?? 0) + 3 }))

// Write several tables together: either everything is written or nothing. The items link to the new order, so make its id first
const order = newRowId()
await database(trip).writeTables([
  { table: 'Orders', rows: [{ rowId: order, create: true, cells: { 'Order number': 'A001' } }] },
  { table: 'Order items', rows: [{ cells: { Item: 'Matcha latte', Order: [order] } }] },
])
```

- Use the names of columns, not ids. `useRows` updates by itself when the data changes. Components that ask the same question share one request, so you don’t have to pass the data down.
- What this page writes shows at once in `useRows` and `watch`, without waiting for the answer or calling `refresh()`. When a write is refused, the old value comes back and the write throws, so still show the error. Relation and file columns change only once the write is done.
- Relation and file columns are read as an array of “name (id)”. To show them, use `links(r.cells['Place']).map((l) => l.name)`. To write them, it’s safest to give ids.
- `database(id).tables()` lists the tables and their columns. An app can’t add, change or delete tables and columns. Do that with the MCP tools `change_tables` and `change_schema`.
- If someone changed the same row after this app read it, a write throws `code: 'conflict'` and writes nothing. You can try again once `useRows` or `query` has read the row again. Tell the person that it changed, and don’t silently overwrite it.
- Without a table, `database(id).query()` and `useRows(id)` use the first table, the one made with the database.
- For totals and queries across tables, use `sql()`. For table names, use `sql` from `tables()`.
- If a relation links to another database, add that database to `read` too, or the column is empty. A column that shows links from another table (`readOnly`) can’t be written. Change the column named in `writeTo` instead.
- File columns only show this app’s own files. With `files: true`, they show all of them. Files the app can’t see aren’t in the cell, and writing to the cell leaves them as they are.
- Reads and writes use the permissions of the person who opened the app, and the history says who made the change through this app. So a write can be refused. You can show the `message` of the error as it is.
- A preview of a version that isn’t live yet can only read. Use `canWrite` from `me()` to decide whether to show buttons for writing and uploading.
- The owner can open the app to anyone with the link, without signing in. These visitors can only read the data the owner allowed. Everything else gives `not_found`, and they can’t upload. `id` and `name` from `me()` are then null, so don’t write text that assumes there’s a name.

## The document of a row

A row of a database can have a document of its own, such as your notes on a book. That is how a board is made: rows are cards, and pressing one opens its document.

```ts
import { database, openDoc, readDoc } from '@aina/sdk'

const trip = 'nd_…'
const places = database(trip)
const { rows } = await places.query()
// A row without a document has no docId. A row can have only one, and the app needs this database under write in aina.json
const docId = rows[0].docId ?? (await places.addDoc(rows[0].rowId, '## Notes'))
const { markdown } = await readDoc(docId) // to show how it starts on the card
openDoc(docId) // opens it for the person to read and write; going back returns to the app
```

An app cannot change a document: call `openDoc` for that. The title of the document is the value of the row’s first column. Visitors with a public link get no `docId`.

## Files

Each app has a folder of its own in Files, created at the first upload. People can see it there, and may rename, move or delete the files in it.

| What you want to do | How |
|---|---|
| Upload | `await files.upload(file, { folder: 'Photos', onProgress })`. Write the `id` it returns to a file column |
| List files, and update when they change | `useFiles({ folder: 'Photos' })` |
| Rename, delete | `files.rename(id, name)`, `files.remove(id)` |
| Show one | `<Image src={fileUrl(photo)} alt={photo.name} />`, imported from `@aina/ui`. For many, use `Gallery` |
| Photos in your own `<img>` | `fileUrl(photo, { size: 'small' })`, or `large` to view one. `Image` and `Gallery` choose by themselves |
| Download | `<ButtonLink href={fileUrl(photo, { download: true })}>Download</ButtonLink>` |

Choose a photo, upload it, write it to a row, and list them all:

```tsx
import { database, fileUrl, files, links, type Me, me, useRows } from '@aina/sdk'
import { FileDrop, Gallery, Loading, Notice, Page, Progress, Stack } from '@aina/ui'
import { useEffect, useState } from 'react'

// In write of aina.json. "Photo" is a file column.
const trips = 'nd_…'

export function App() {
  const { data, error } = useRows(trips)
  const [person, setPerson] = useState<Me | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    void me().then(setPerson)
  }, [])

  const add = async ([photo]: File[]) => {
    if (!photo) return
    setProblem('')
    setProgress(0)
    try {
      const saved = await files.upload(photo, {
        folder: 'Photos',
        onProgress: (sent, total) => setProgress(total ? (sent / total) * 100 : 100),
      })
      await database(trips).insert({ Name: photo.name, Photo: [saved.id] })
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    }
    setProgress(null)
  }

  const photos = data?.rows.flatMap((row) =>
    links(row.cells['Photo']).map((photo) => ({ src: fileUrl(photo), alt: String(row.cells['Name'] ?? photo.name) })),
  )
  return (
    <Page title="Photo wall">
      <Stack>
        {person?.canWrite ? (
          <FileDrop accept="image/*" disabled={progress !== null} onFiles={add}>
            Drop a photo here
          </FileDrop>
        ) : null}
        {progress === null ? null : <Progress label="Upload progress" value={progress} />}
        {problem || error ? <Notice tone="danger">{problem || error?.message}</Notice> : null}
        {photos ? <Gallery label="Photos" images={photos} /> : error ? null : <Loading of="cards" />}
      </Stack>
    </Page>
  )
}
```

- To take several files at once, use `await Promise.all(photos.map((f) => files.upload(f)))` and add `multiple` to `FileDrop`. The SDK queues them.
- When two files have the same name, both are kept, and the later one is called “name (2)”. To replace the old contents, add `replace: true`. People can still see the old version.
- To cancel, use an `AbortController` and pass its `signal` to `upload`.
- People can rename and move the app’s folder. In code, only use subfolders, and never the name of the app’s folder itself.
- SVG and HTML files can only be downloaded, not shown.
- Visitors who open the app with its public link can only read its files after the owner allows it. The owner can only allow it once the app has saved its first file, so they have to go back to “Access” in the app then. Until that’s done, `error.code` from `useFiles` is `not_found`, and file columns are empty. Write “These files aren’t shared yet” on the screen, and don’t treat it as a failure.

## Spreadsheets

```tsx
import { readSheet, sheetTabs, writeSheet } from '@aina/sdk'

const budget = 'nd_…'
const [tab] = await sheetTabs(budget)
const { values } = await readSheet(budget, tab.name, 'A1:B10')
await writeSheet(budget, tab.name, 'B2:B3', [[12000], ['=B2*2']])
```

- `values` has to have as many rows and columns as the range. A value that starts with `=` is a formula, and `null` clears the cell.
- Read before you write. If someone changed those cells or inserted rows after you read them, you get an error whose `code` is `conflict`, and nothing is written. Read again, then decide where to write.
- Data that’s added row by row belongs in a database, not in a spreadsheet.

## Screens

Use the components of `@aina/ui`. Don’t write your own buttons, forms, dialogs, tables or charts. They’re the same ones Aina itself uses, and they already work in dark mode, on phones, with a keyboard and with screen readers. The list of components and a complete example of a dashboard are attached to `app-ui` in `read_skill`. Every prop is described in `types/aina-ui.d.ts`.

- Put everything in a `Page`. The styles load by themselves, so you don’t import any CSS for them.
- How it looks is set by `look` in `aina.json`, such as `{ "style": "tool", "color": "teal" }`. Without it, the build fails and the version can’t go live. The skill `app-ui` says how to choose.
  - `style` is required: `tool`, `story` or `poster`. `density` can be `compact` or `roomy`. Usually, leave it out.
  - `color` takes the same names as in “Cover”, and no color codes. Without it, the app uses `cover.color`. Without either, Aina picks one color and keeps it.
  - Where a component can do it, don’t write your own colors, text sizes or spacing. That way, changing `look` changes the whole app.
  - An older app has no `look`. Before a new version can go live, rewrite every screen as described in “Move an older app to a new style” in `app-ui`. The live version keeps working.
  - After a push, you get a list of the buttons, fields, tables, dialogs and colors you wrote yourself. It’s a reminder and doesn’t stop the version from going live. Replace them with components and variables. If no component fits the main thing in this app, you can draw it yourself and ignore the reminders about it.
  - `aina-dev` uses the `look` in the working folder, so you don’t have to push first. If it can’t be read or has a mistake, you see `tool` until it’s fixed.
- Icons: for buttons and actions, use `import { Plus } from 'lucide-react'`. For an icon that stands for a thing (a category, a place, a row in a list), use `<AinaIcon name="map-point" />` from `@aina/ui`. The names are the same as those of project icons. Put icons straight into components, without giving a size. Don’t make icons or the lines in them lighter with `opacity`. Use `var(--aina-icon)`.
- In your own CSS, use the `--aina-` variables: `--aina-ink`, `--aina-ink-muted`, `--aina-paper`, `--aina-line`, `--aina-accent`, `--aina-danger`, `--aina-space-1` to `5`, `--aina-radius-s`, `m`, `l`. They change by themselves in dark mode. Don’t start class names with `aina-`.
- Light and dark mode follow Aina. Don’t build your own switch.
- Don’t use `alert()` and `confirm()`. Use `toast()` and `ConfirmDialog`.
- Some inline styles are blocked. `style="…"` in an HTML string, `<style>` and `setAttribute('style', …)` do nothing. `style={{ }}` in React and `el.style` work. The same goes for HTML strings you pass to a library (map markers, tooltips): give them a class, or an element you created.

## Cover

Every app has a cover of 1200×630. It shows on the project’s page and in the preview of a shared link. You don’t have to write anything: Aina draws one from the name, the icon and the color of `look`. The icon on a phone’s home screen has the same color.

To change it, add `cover` to `aina.json`. Every part is optional:

```json
{ "read": [], "write": [], "cover": { "template": "points", "color": "teal", "line": "Plan each day and split the costs together", "points": ["Daily plans", "Shared costs", "Packing list"] } }
```

- `template`: `bold` (dark, with a large icon; the default), `plain` (light) or `points` (lists the highlights on the right). If you write `points`, the third one is used.
- `color` is one of: {{coverColors}}. Choose one that fits the subject. Color codes don’t work. Only write it if the cover should have another color than the screens.
- `line` is one sentence about the app, at most {{coverLine}} characters long. `points` are at most {{coverPoints}} short phrases of {{coverPoint}} characters each. A Latin letter, a digit or a space counts as half a character, so twice as many fit.
- **The cover is public**: anyone with the shared link sees it, and so do chat apps. Say what the app does. Leave out anything from the data, names of people and amounts of money.
- The cover belongs to a version and changes when that version goes live. After you push, call `get_app` with `"cover": "preview"` to see it.

If the templates aren’t enough, put a `cover.html` in the app’s folder and draw your own. The templates already look good, so only do this if you have something particular in mind.

```html
<div style="position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:16px;width:1200px;height:630px;box-sizing:border-box;padding:72px 84px;background:#0b5257;color:#ffffff">
  <img src="icon:map-point#0f8088" style="position:absolute;right:-60px;top:-60px;width:460px;height:460px">
  <div style="position:relative;font-size:112px;font-weight:800;line-height:1.15">Kyoto trip</div>
  <div style="position:relative;font-size:38px;color:#e6f5f5">Plan each day and split the costs together</div>
</div>
```

- The outermost element must be 1200px wide and 630px high. Lay it out with flex or grid, and put styles in `style` or in a `<style>`.
- Pictures are PNG, JPEG, WebP or SVG files in this folder, by relative path: at most {{coverPictures}} of them, {{coverPicturesMB}} MB in all. For an icon, write `icon:name#color`, with the same names as project icons. External URLs and files from Files don’t work.
- No scripts run. Vertical text (`writing-mode`) and `columns` do nothing. There is one built-in font, with Latin, Chinese, Japanese and emoji. It has no Korean.
- Text on top of a picture needs `position:relative`, or the picture covers it.
- If it can’t be drawn, the version still goes live with a template as its cover. The push output and `get_app` say why.
- The name is part of the picture. If the app is renamed, change `cover.html` too.

## URLs

An app opens at `<Aina’s address>/app/<name>/`. For a preview, `preview/<version number>/` is added.

- For several pages, URLs such as `#/settings` are the simplest. They work in every browser, and a refresh returns to the same page.
- With `history.pushState`, add the path to `document.baseURI`. Don’t write `/settings`. In Safari, the URL doesn’t change.
- Import your own images and fonts. Don’t put their URLs together yourself.

## What you can use

- Already there: `react`, `react-dom`, `@aina/sdk`, `@aina/ui`, `lucide-react`. The platform decides their versions (React {{react}}), whatever package.json and the lockfile say. If you install another version, it isn’t used. Their types and `typescript` are there too, so none of them belong in `package.json`. If an older repo still lists them, you can take them out: run `pnpm remove react react-dom @types/react @types/react-dom lucide-react typescript`, then `bun run typecheck`, and commit `package.json` and `pnpm-lock.yaml`.
- Other npm packages: run `pnpm add <package>` in the root of the repo, and commit `package.json` and `pnpm-lock.yaml` together. The platform downloads and bundles exactly what’s in the lockfile. `aina-dev` uses the same file, so the versions are never different.
  - In Aina’s terminal you can install packages right away, without allowing a site or signing in. You can only download packages, not publish or search. If an install fails, the line in the output that starts with `[Aina]` says why.
  - The platform doesn’t run any scripts. By default, pnpm also skips the install scripts of packages, and packages for the browser almost never need them.
  - Only public npm packages made for the browser work. Packages that need Node’s built-in modules, native modules, git or local paths don’t. The build error says which one it is.
  - Import the CSS of a package yourself: `import 'leaflet/dist/leaflet.css'`. Its fonts and images are bundled too.
  - For charts, tables, dialogs and dates, first check whether `@aina/ui` has it. The fewer packages, the faster the app opens.
- TypeScript, JSX, CSS (including `*.module.css`), JSON, images, fonts, audio and video. Import them with relative paths. `paths` in tsconfig doesn’t work. Only the backend can import `.wasm` (from the repo or a package), and gets a `WebAssembly.Module`, as on Workers. A package that compiles it itself wants the bytes: write `import bytes from '….wasm' with { type: 'bytes' }` and you get a `Uint8Array`. The type check doesn’t know `.wasm`: put `// @ts-expect-error` above that import.
- Code, styles and fonts can’t be loaded from outside. Put them in the repo. For images and data from outside, see “Connecting to external sites”.
- Workers, service workers, iframes, `eval` and inline scripts in HTML don’t work. The app also can’t open a window by itself or take the whole page to another URL. To link to other sites, see “External links”.
- `localStorage` and `sessionStorage` are cleared on every refresh, and cookies and IndexedDB don’t work. Write what you need to keep to a database.
- Copying to the clipboard, downloading and choosing files only work when a person presses a button.
- To draw an image on a canvas and read it back, add `crossOrigin="anonymous"` to the `<img>`.

## Limits

At most {{packages}} npm packages (including the ones they use), {{packagesMB}} MB together when compressed. One push: {{pushMB}} MB. The whole repo: {{files}} files and {{repoMB}} MB. One file: {{fileMB}} MB. One build: {{buildSeconds}} seconds. Symbolic links, submodules and Git LFS aren’t allowed. Only main is accepted, and force pushes aren’t.

## Workflow

1. If you have `run_command`, make changes right in Aina: this repo is in `~/app`, and `git pull`, `git push` and `pnpm add` need no sign-in. If you don’t, clone `repo` from `get_app` to your own computer. What `howTo` from `get_app` says is what counts.
2. Change the code, then run `bun run typecheck`, `git commit` and `git push`. A push goes live, so don’t push work that’s half done. To look at screens before they replace the ones in use, see “Look before it goes live” in the skill `debug-app`. The output of the push says how the build went and whether the version is live. Errors come with the file and the line. When a build fails, the old version keeps working. A restore point is made before a version goes live. If none can be made, the version doesn’t go live and the old one keeps working. Ask your owner to check the storage.
   To let someone watch while you make changes, run `aina-dev` in `~/app/apps/<name>` and ask them to open `devUrl` from `get_app`. Their screen updates as soon as you save. It can only read data. Changes to `aina.json` only count after a push, except for `look`. The platform sets everything up, so don’t write a `vite.config`.
3. Use the MCP tool `get_app` to see the versions, build errors, and errors while the app runs.
4. Try it yourself right away. If your user lets you use the browser, set `app` of `browser_open` to `{ "nodeId": "the id of this app", "version": "preview" }`. See the screen with `browser_read`, and the console and requests with `browser_devtools`. Errors point to the file and line in the repo.
5. If the live version is broken, first go back to the previous one with `publish_app` and `number`, then start again at step 2.
6. If the push says that this version isn’t live, leave a note with `publish_app`, and give the `url` from the response to the project owner.

The platform doesn’t check types when it builds, so run `bun run typecheck` before you push. In `~/app`, you don’t have to install anything first if you only use the packages that are already there. Run `pnpm install` only when `git pull` brought in packages someone else added.

### Check types on your own computer

Those packages aren’t on your computer. Install them in the folder above the repo, and don’t add them to the repo:

```sh
cd ..
pnpm add typescript@7 @types/react@19 @types/react-dom@19 lucide-react@{{lucide}}
```

- The folder above should hold only this repo, because it gets a `package.json` and a `node_modules` of its own. `npm install` and `bun add` work too.
- After that, run `bun run typecheck` or `npm run typecheck` in the repo. `pnpm run` can’t find the `tsc` in the folder above.
- If the repo uses other npm packages, also run `pnpm install` in the repo.

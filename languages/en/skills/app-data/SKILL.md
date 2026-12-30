---
name: app-data
description: What apps often get wrong when they read and write data, such as how to read, totals, relations, files, and changes others make at the same time.
---

# Reading and writing data in an app

First read “Reading and writing databases” in the repo’s `AGENTS.md`. This only covers what isn’t there. Every function is described in full in `types/aina-sdk.d.ts`. After Aina is updated, the attached [aina-sdk.d.ts](aina-sdk.d.ts) is the one that counts. If yours is different, replace the whole file.

## Choose how to read

| What you need | Use |
|---|---|
| Show the rows of one table, and update when they change | `useRows()` |
| Totals, groups, or several tables joined | `sql()`, and `watch()` to query again |
| Query once when a button is pressed | `query()` |
| Photos and files the user uploads | `useFiles()`, `files.upload()`. They’re kept in this app’s own folder and don’t need to be declared |
| Files that were already in Files | `listFiles()`. Read-only, and `aina.json` needs `files`. A backend reads the contents with `env.readFile` |
| A spreadsheet a person has already laid out | `readSheet()`, `writeSheet()` |
| The contents of a document | `readDoc()`. Read-only |
| The document of a row (a board whose cards open one) | The row’s `docId`, `addDoc()`, `readDoc()`, `openDoc()`. See “The document of a row” in `AGENTS.md` |

Put data that people record and edit in a database, not in a spreadsheet. Upload photos and files separately, then write their `id` to the file column of the row.

## Use SQL for totals

`useRows()` gets 100 rows by default and 500 at most. If you add up `rows` yourself, the total is too low as soon as there are more.

```tsx
import { type AinaError, sql, watch } from '@aina/sdk'
import { useEffect, useState } from 'react'

const trip = 'nd_…'

/** How much each person paid. "Paid by" is a relation column that links to the table "Travelers". */
const paidByPerson = `
  SELECT p."Name", SUM(e."Amount") AS total
  FROM "Travelers" p
  JOIN "Expenses" e ON p._row_id IN (SELECT value FROM json_each(e."Paid by"))
  GROUP BY p._row_id
  ORDER BY total DESC`

export function usePaid() {
  const [paid, setPaid] = useState<{ name: string; total: number }[] | null>(null)
  const [error, setError] = useState<AinaError | null>(null)
  useEffect(() => {
    const load = () =>
      sql(paidByPerson).then(
        ({ rows }) => setPaid(rows.map(([name, total]) => ({ name: String(name ?? ''), total: Number(total) }))),
        setError,
      )
    void load()
    return watch([trip], load)
  }, [])
  return { paid, error }
}
```

- Try the same statement with the MCP tool `query_sql` first. Put it in the code once you’ve seen real results.
- You only need to write `"Database"."Table"` when `aina.json` declares several databases and they have tables with the same name.
- You get at most 500 rows at once. If `more` is `true`, there are more rows.

A screen that lists rows also has to handle the ones it didn’t get. When `total` is higher than the number of `rows`, tell the person, or load them in parts with `filter` and `offset`.

## Values

- A column without a value isn’t in `cells`, and neither is a checkbox that isn’t checked. Treat `cells.Paid` as possibly `undefined`.
- Number columns only take numbers. A form gives you a string, so convert it with `Number()` first.
- Don’t make dates with `toISOString()`. It uses UTC, so for part of each day the date is a day off. Use `new Date().toLocaleDateString('sv')`.
- Writing an option that doesn’t exist to a select or multi-select column is refused. To let people add their own options, write with `addOptions`.
- Filter a relation column with `contains`, and put the name of the other row in `value`, not its id.
- When a row that others link to is deleted, it disappears from their cells without an error. For calculations such as amounts of money, handle an empty “Paid by”.

## Writing

- Give `update()` only the columns that changed. Sending the whole row back overwrites cells someone else just changed.
- When the new value depends on the old one (add one, toggle, remove an item from a list), use `change()`. Don’t read first and then call `update()`.
- When several rows have to succeed together, use one `write()`, and for several tables use `writeTables()`. Don’t call `insert()` in a loop. Writes to different databases can’t succeed or fail together, so keep all tables of an app in one database.
- When you get an error whose `code` is `conflict`, show its `message`, and let the person look at the new contents before they press again. Don’t resend the same contents automatically.
- Show the data of `useRows()` as it is, and don’t keep what you just wrote in a state of your own. That copy would hide other people’s changes, and wouldn’t go back when a write is refused.
- People can undo every write in Aina, so you don’t need to build an undo or a history. Still ask for confirmation before you delete something.

## Only declare the data you need

Everyone who can open the app can read everything `aina.json` declares, not only what’s on the screen. That’s also true when the owner opens the app to anyone with the link, and it means every table of the database. With `files` set to `true`, it’s everything in Files, so leave it off if you only use files the app uploaded. Put data that not everyone should see in another database.

## Running a model in the backend

The backend can run ONNX models with `onnxruntime-web`, such as for classifying images or predicting numbers. Run `pnpm add onnxruntime-web` (1.24.3 or newer), ask a person to upload the model to the file library, and write `"files": true` in `aina.json`.

```ts
import type { Backend, BackendData } from '@aina/sdk'
import * as ort from 'onnxruntime-web/wasm'
// @ts-expect-error the type check doesn’t know .wasm
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm' with { type: 'bytes' }

// This .wasm declares a shared memory of up to 4 GB, more than the backend can give, so lower it. In units of 64 KB: 8192 is 512 MB.
const Memory = WebAssembly.Memory
WebAssembly.Memory = class extends Memory {
  constructor(d: WebAssembly.MemoryDescriptor) {
    super(d.shared ? { ...d, maximum: Math.min(d.maximum ?? 8192, 8192) } : d)
  }
}
ort.env.wasm.numThreads = 1
ort.env.wasm.wasmBinary = wasm

let session: ort.InferenceSession | undefined
async function loaded(env: BackendData) {
  if (session) return session
  const { files } = await env.listFiles({ query: 'model.onnx' })
  const file = files.find((f) => f.name === 'model.onnx')
  if (!file) throw new Error('model.onnx is not in the library')
  const model = new Uint8Array(await (await env.readFile(file)).arrayBuffer())
  session = await ort.InferenceSession.create(model)
  return session
}

export default {
  async fetch(request, env) {
    const { values } = (await request.json()) as { values: number[] }
    const model = await loaded(env)
    const input = new ort.Tensor('float32', Float32Array.from(values), [1, values.length])
    const outputs = await model.run({ [model.inputNames[0]!]: input })
    return Response.json(Array.from(outputs[model.outputNames[0]!]!.data as Float32Array))
  },
} satisfies Backend
```

- Ask an admin to set “Memory of one app backend process” in Settings to 2048. At the default 512 MB it can’t even load, and the push ends in a build error.
- This runtime makes the bundled backend about 19 MB, of 25 MB at most. Import the `.wasm` once, and only as bytes.
- Keep the model’s session in a variable of the module. The next request to the same process doesn’t read it again. An idle process ends, and the next one loads it anew.

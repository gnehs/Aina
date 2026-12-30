---
name: app-data
description: APP 讀寫資料時容易做錯的地方：該用哪一種讀法、合計、關聯、檔案，以及有人同時在改的時候。
---

# 在 APP 裡讀寫資料

先讀 repo 的 `AGENTS.md`「讀寫資料庫」，這裡只寫那裡沒有的。每個函式的完整說明在 `types/aina-sdk.d.ts`。Aina 更新後以附檔 [aina-sdk.d.ts](aina-sdk.d.ts) 為準，不同就整份換掉。

## 先選讀法

| 要做的事 | 用 |
|---|---|
| 顯示一張表的列，有變就更新 | `useRows()` |
| 合計、分組、好幾張表接起來 | `sql()`，再用 `watch()` 重查 |
| 按了按鈕才查一次 | `query()` |
| 使用者上傳的照片和檔案 | `useFiles()`、`files.upload()`，存在這個 APP 自己的資料夾，不用宣告 |
| 檔案庫裡原本就有的檔案 | `listFiles()`，只能讀，`aina.json` 要有 `files`。後端讀內容用 `env.readFile` |
| 人已經排好版面的試算表 | `readSheet()`、`writeSheet()` |
| 文件的內容 | `readDoc()`，只能讀 |
| 資料列的內文（看板的卡片打開一份文件） | 列的 `docId`、`addDoc()`、`readDoc()`、`openDoc()`。寫法見 `AGENTS.md` 的「資料列的內文」 |

要給人記錄和修改的資料放資料庫，不要放試算表。照片和檔案另外上傳，再把 `id` 寫進那一列的檔案欄。

## 合計用 SQL

`useRows()` 預設只拿 100 列，最多 500。拿 `rows` 自己加總，列數一多就會少算。

```tsx
import { type AinaError, sql, watch } from '@aina/sdk'
import { useEffect, useState } from 'react'

const trip = 'nd_…'

/** 每個人付了多少。「付款人」是關聯欄，連到「旅伴」這張表。 */
const paidByPerson = `
  SELECT p."名稱", SUM(e."金額") AS total
  FROM "旅伴" p
  JOIN "開銷" e ON p._row_id IN (SELECT value FROM json_each(e."付款人"))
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

- 先用 MCP 的 `query_sql` 試同一句，看到真的結果再寫進程式。
- `aina.json` 宣告了好幾個資料庫、又有同名的表時，才要寫 `"資料庫"."表"`。
- 一次最多 500 列，`more` 是 `true` 就是沒拿完。

列出每一列的畫面也要處理沒拿完：`total` 比 `rows` 多時告訴人，或用 `filter`、`offset` 分批。

## 值

- 沒有值的欄位不會出現在 `cells`，沒勾的勾選欄也是。`cells.已付` 要當成可能是 `undefined`。
- 數字欄只收數字。表單拿到的是字串，先用 `Number()` 轉。
- 日期不要用 `toISOString()` 產生，那是 UTC，台灣早上八點前會變成前一天。用 `new Date().toLocaleDateString('sv')`。
- 單選和多選寫了不存在的選項會被退回。要讓人自己加選項，寫入時給 `addOptions`。
- 篩選關聯欄用 `contains`，`value` 放對方那一列的名稱，不是編號。
- 關聯到的那一列被刪掉後，格子裡就少了那一筆，不會報錯。計算金額這類的東西時，要處理「付款人」是空的情況。

## 寫入

- `update()` 只給有改的欄位。把整列送回去會蓋掉別人剛改的格子。
- 新的值要看舊的值（加一、切換、從清單拿掉一項）就用 `change()`，不要先讀再 `update()`。
- 好幾列要一起成功就用一次 `write()`，好幾張表用 `writeTables()`，不要用迴圈呼叫 `insert()`。跨資料庫沒有一起成功這回事，所以一個 APP 的表放在同一個資料庫。
- 收到 `code` 是 `conflict` 的錯誤：顯示 `message`，讓人看過新的內容再按一次。不要自動重送同一份內容。
- 畫面直接用 `useRows()` 的資料，不要另外用 state 記剛寫入的值。那一份會蓋住別人的修改，被拒絕時也不會退回去。
- 人可以在 Aina 撤銷每一次寫入，所以不用做「復原」和操作紀錄。刪除前仍然要確認一次。

## 只列需要的資料

`aina.json` 列出來的，打得開 APP 的人都讀得到，不只畫面上的。擁有者把 APP 開放給有連結的人時也一樣，而且是整個資料庫的每一張表。`files` 設成 `true` 就是整個檔案庫，只用自己上傳的檔案時不要開。不該給所有人看的資料放在另一個資料庫。

## 在後端跑模型

後端可以用 `onnxruntime-web` 跑 ONNX 模型，例如圖片分類或數值預測。`pnpm add onnxruntime-web`（1.24.3 以上），模型請人上傳到檔案庫，`aina.json` 寫 `"files": true`。

```ts
import type { Backend, BackendData } from '@aina/sdk'
import * as ort from 'onnxruntime-web/wasm'
// @ts-expect-error 型別檢查不認得 .wasm
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm' with { type: 'bytes' }

// 這個 .wasm 宣告的共享記憶體最大值是 4 GB，後端給不起，要壓低。單位是 64 KB，8192 是 512 MB。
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

- 請管理員把「設定」的「APP 後端一個程序的記憶體」調到 2048。預設的 512 MB 連載入都過不了，推送時就是建置錯誤。
- 這個執行環境讓打包後的後端約 19 MB，上限 25 MB。`.wasm` 只匯入一次，只匯入位元組。
- 模型和建好的 session 放在模組的變數裡。同一個程序的下一個請求不用重讀，閒置久了程序會結束，下一次重新載入。

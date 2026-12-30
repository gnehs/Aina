# 這個 repo 是什麼

Aina 專案裡的 APP。每個 `apps/<名稱>/` 是一個 APP，對應樹上一個「APP」節點。`git push` 到 main 之後，平台自動建成靜態檔，建置成功就上線，正在用的人會換到新版。有幾種版本要專案擁有者自己按上線，push 的輸出會寫原因。

畫面是靜態檔。要用金鑰連別的服務、登入別的網站等情況才寫伺服器端程式，見「後端」。資料放在 Aina 的資料庫和試算表，檔案放在這個 APP 自己的資料夾，用 `@aina/sdk` 讀寫。文件只能讀。

**動手前先用 MCP 的 `read_skill` 讀 `build-app`。** 步驟、範例和除錯在那裡，跟著 Aina 的版本更新。這個檔案和 `types/` 停在建立 repo 那天，Aina 更新後以 `read_skill` 的附檔為準。

## 資料夾

| 位置 | 用途 |
|---|---|
| `apps/<名稱>/src/App.tsx` | 畫面從這裡開始寫 |
| `apps/<名稱>/src/main.tsx` | 進入點，把 `App` 放進 `<div id="root">`。不用改 |
| `apps/<名稱>/aina.json` | 這個 APP 要用哪些節點 |
| `packages/<名稱>/` | 幾個 APP 共用的程式。用它 package.json 的 name 引用，進入點是 `src/index.ts` |
| `types/aina-sdk.d.ts` | SDK 的型別和說明，寫之前先看 |
| `types/aina-ui.d.ts` | 介面元件的型別、用途和範例，寫之前先看 |

不要改 `apps/<名稱>/` 的資料夾名稱，平台靠它找到 APP。

## aina.json

```json
{
  "read": ["nd_只讀的節點"],
  "write": ["nd_要寫入的資料庫或試算表"],
  "files": false,
  "sites": [],
  "connect": {},
  "maps": {},
  "look": { "style": "tool" },
  "cover": {}
}
```

- 沒寫的節點，APP 讀不到，也寫不進去。`write` 只能放資料庫和試算表，寫了就能讀。
- 節點編號用 MCP 的 `get_project` 查，資料庫有哪些表和欄位用 `list_tables` 查。宣告一個資料庫，裡面的表就都能用。
- 這個 APP 自己上傳的檔案不用宣告。要讀檔案庫其他地方才把 `files` 設成 true，那些只能讀。
- `sites` 是畫面要連的外部網站，見下一節。不用連外就留空。
- `maps` 是畫面要顯示的地圖範圍，例如 `{ "area": { "bbox": [135.72, 34.95, 135.79, 35.02] } }`（西、南、東、北，經度在前）。Aina 自己下載，不用寫 `sites`。寫法在 skill `app-ui` 的附檔 `maps.md`。
- `connect` 是後端要連的服務，見「後端」。沒有後端就留空。
- `look` 是畫面的風格、疏密和顏色，一定要寫，見「畫面」。
- `cover` 是封面和顏色，選填，見「封面」。

## 連外部網站

APP 預設只連得到 Aina。地圖用上面的 `maps`，不用連外部網站。要載入外部圖片、呼叫公開 API，或要 `maps` 沒有的圖磚（例如衛星影像），把網站寫在 `sites`，例如 `["tiles.example.com", "api.example.com"]`。

封面來自固定的圖片主機時，把那個主機寫進 `sites`，例如 `["covers.example.com"]`。寫圖片網址裡的主機，不是那個服務的首頁。資料庫存圖片的網址，畫面用 `<Image src={網址} alt="書名" />`，之後新增的資料也會有封面。主機不固定的圖片，先存進檔案庫再用。

- 寫確切的主機名稱，小寫，最多 {{sites}} 個。不含 `https://`、路徑和埠，不收 `*`、IP、`localhost` 和 Aina 自己。每個子網域都要列。
- 這一版上線後就連得到新寫的網站，不用問人，擁有者會看到新增了哪些。上線之前，預覽和 `aina-dev` 都連不到。
- 擁有者可以關掉任何一個，`get_app` 的 `reach.closed` 是關掉的。關掉的改寫在 `connect`、換名稱或推新版都不會再打開，要用就跟他說為什麼。
- 只走 https 的 443 埠，只能用在圖片、影音和 `fetch`。程式、樣式和字型仍然要放進 repo。不能用 WebSocket。
- 網址不能轉址，Chrome 會擋掉。用轉完之後的那個網址。
- 對方看到的請求沒有 `Referer`、`Origin` 是 `null`。`fetch` 要對方回 `Access-Control-Allow-Origin: *`。靠 `Referer` 或網域白名單放行的服務會拒絕。
- 圖片、影音和 `credentials: 'include'` 的請求，可能帶上打開的人在那個網站的登入。不要靠它拿資料，也不要用他的身分做事。
- 你自己的瀏覽器也連得到開著的，但不帶登入和 `Authorization`，預覽只送 `GET` 和 `HEAD`，要整個收完才給畫面，所以 `EventSource` 和 16 MB 以上的檔案不行。
- 畫面裡沒有地方藏金鑰：寫進程式的金鑰，打開的人都看得到。要金鑰或登入的服務用下面的後端連。
- 有連結的訪客預設連不出去。請求失敗時畫面要說得出「連不到地圖」，其他功能照常。
- APP 讀得到的資料都能送到這些網站，只寫真的要用的。

## 外部連結

一般的 `<a href="https://…">` 就能用，不用 `target`，也不用做「複製連結」的按鈕。人按下去，Aina 顯示完整網址問他，他按「開啟」才在新分頁打開。不用寫 `sites`。

- `window.open` 也會這樣問，但只在人剛按過畫面時有用，回傳一律是 `null`。APP 不知道人按了開啟還是取消。
- 只收 `https` 和 `http`。帶帳號密碼的、超過 2000 個字的、Aina 和本機的網址不會問，主控台以「Aina 沒有打開連結」開頭說原因。
- 表單和 `location` 帶不到別的網站。按下時自己呼叫 `preventDefault()` 的連結，Aina 不處理。
- 你自己的瀏覽器裡沒有這個確認，按了只會在主控台看到訊息。推送後請使用者打開預覽確認。

## 後端

要用金鑰連別的服務（例如 Immich）、登入別的網站，或計算不適合放在畫面時才寫。寫在 `apps/<名稱>/server/index.ts`，形狀和 Cloudflare Workers 一樣，型別是 `types/aina-sdk.d.ts` 的 `Backend`。畫面用 `api('/api/…')` 呼叫，圖片和影片的網址用 `apiUrl('/api/…')`。

要連的服務寫在 `connect`，後端用 `env.<名稱>.fetch` 連，只給路徑，金鑰由 Aina 加上（要帳號密碼的網站見「登入網站」）：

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

- `url` 只寫到主機和埠，不含路徑。最多 {{connections}} 個。
- `key`：`each` 是每個人貼自己的金鑰，`project` 是擁有者放一把給大家用，不寫就是不用金鑰。有 `key` 就要寫 `header`；`Authorization` 這類標頭用 `"prefix": "Bearer "`。
- 預設只能 GET 和 HEAD，要送其他方法才寫 `"write": true`。
- 不用金鑰的服務和 `sites` 一樣，上線後就連得到。要金鑰的，請人到專案首頁按「連接」貼上，APP 節點的「詳細資訊 → 連線」也可以。貼的人會選「只能讀取」或「也能修改」。`url`、`header`、`prefix` 或 `write` 改了任何一項，都要重貼，所以第一次就寫對。
- 不要請人把金鑰貼給你、貼進 APP 的畫面或寫進程式。後端也看不到金鑰，它出現在回應裡時會換成 `*`。
- 位址還不能連時，`fetch` 丟出 `not_agreed`；沒貼金鑰、沒選項目或選的不能用了是 `not_connected`；貼的人只讓 APP 讀取，卻送了寫入，是 `read_only_key`。畫面要說得出要去哪裡處理。
- 你的分頁由主人接手或暫停時，後端的 `fetch` 一律丟出 `held`，GET 也一樣。GET 的請求照常讀得到 Aina 的資料。分頁關掉時，它還沒做完的請求就停了，`waitUntil` 也是。
- 內網位址要管理員先開放給「平台代發」。沒開放時 `fetch` 丟出 `address_not_opened`，請使用者找管理員到「設定」的「內網和 DNS」開放。同一台主機上的服務，用主機的區網 IP 和對外的埠。
- `each` 的連接，你的請求（`call_app`、你的分頁）用你主人貼的金鑰或選的項目，只能 GET 和 HEAD。
- `env.<名稱>.fetch` 的回應已經解壓縮，可以直接 `return` 給畫面。只有 `login` 的連接收得到 cookie。
- 後端跟著預覽和上線一起換。預覽版不能寫入，往外只能 GET 和 HEAD。你自己的瀏覽器在上線版也只能往外 GET 和 HEAD。`aina-dev` 的畫面也叫得到後端：跑的是終端機裡現在的 `server/` 和 `packages/`，存檔後下一個請求就是新的，權限和預覽一樣。`connect`、`read` 和 `write` 看最近一次建置成功的版本，改了要先推送。
- 後端在終端機服務裡執行。`get_app` 的 `backendOff` 有字時，這台 Aina 跑不了後端，有後端的版本也不能上線。

後端要用、repo 放不下的資料檔（例如模型、大字典）放檔案庫，用 `env.readFile` 讀。

會寫 Cloudflare Workers 的話，差在這裡：

| Workers | 這裡 |
|---|---|
| `export default { fetch, scheduled }`、`ctx.waitUntil` | 一樣。`waitUntil` 最多 30 秒 |
| KV、D1 | 沒有。用 `env.database()` 和 `env.sql` |
| R2 | 沒有。用檔案庫，後端用 `env.listFiles` 和 `env.readFile` 讀，不能寫入 |
| `env` 裡的 Secrets | 沒有。用 `connect`，金鑰和密碼管理器的內容由 Aina 加上 |
| 全域的 `fetch` | 沒有網路。用 `env.<名稱>.fetch` |
| `wrangler.toml` 的 cron | 不寫在設定檔。排程和 webhook 在 Aina 的自動化設定 |
| `wrangler dev`、`wrangler tail` | `aina-dev`，以及 MCP 的 `call_app` 和 `get_app_logs` |
| WebSocket、Durable Objects | 沒有 |

### 登入網站

要帳號密碼、身分證字號這類資料才能用的網站，連接寫 `login`，用人存在密碼管理器的一個項目。程式拿不到內容。

```json
{
  "connect": {
    "bank": {
      "url": "https://www.example.com",
      "login": "project",
      "write": true,
      "fields": ["身分證字號", "username", "password"]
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
    body: JSON.stringify({ id: bank.field('身分證字號'), user: bank.username, password: bank.password }),
  })
  // cookie 要自己帶
  const cookie = signedIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  return bank.fetch('/statement', { headers: { cookie } })
}
```

- `login`：`project` 是擁有者選一個項目給大家用，`each` 是每個人選自己的。不能和 `key` 一起寫，而且一定要 `"write": true`，不然建置失敗。
- `fields` 寫程式要用的欄位，1 到 10 個，不寫就是 `["username", "password"]`。只要密碼的網站寫 `["password"]`。沒寫在裡面的欄位放進內文是 `field_not_declared`，什麼都不會送出。
- 欄位用名稱找，要和項目裡的一模一樣，可以先用 `list_secrets` 看人怎麼命名。`username` 和 `password` 例外：帳號密碼類型的項目改過欄位名稱也找得到。
- 推上去後，用 `list_secrets` 找出那個網站的項目，再用 `suggest_login` 推薦給這個連接，不要請人自己去找。它只是推薦，不會綁定：告訴使用者「專案首頁有一張卡片，按一下就能用」。遇到 `not_connected` 也一樣。

```json suggest_login
{ "projectId": "prj_…", "nodeId": "nd_…", "name": "bank", "secretId": "sec_…", "note": "你平常登入網銀用的那一組", "reason": "讓 APP 能查帳" }
```

- 回 `ready: false` 是那一項的網站沒列這個網址，或缺 `fields` 裡的欄位，`lacks` 寫了是哪個。推薦會留著，請使用者到密碼管理器補好。沒有合適的項目，就請他在專案首頁的卡片按「連接」，在那裡新增。不要請他把密碼或證號貼給你、貼進 APP 的畫面或資料庫。改了 `url`、`login` 或 `fields` 的內容要重選，也要重新推薦。
- `username`、`password` 和 `field()` 是替身，能放哪裡看 `Connection` 的型別說明，放錯是 `bad_request`。不要在 JSON 裡再包一層 JSON 字串放它們，跳脫只做一次，網站收到的內容會是錯的。
- 這種連接不自動跟著轉址。3xx 要自己看 `location`，再用它的路徑打一次。網站常在轉址的那個回應給 cookie。
- 預覽、`call_app` 和你的瀏覽器往外只能 GET 和 HEAD，登入要上線後由人打開，或由排程執行才試得到。寫好後請人試。畫面要寫出失敗在哪一步和錯誤的 `code`：`get_app_logs` 對別人的請求只給狀態和出錯的位置，看不到 `console`。

### 排程和 webhook

沒有人打開 APP 時，由 Aina 的自動化執行上線版的後端。時間和網址用 `save_trigger` 設定（`"kind": "app"`），不寫在 `aina.json`。

- 排程呼叫 `scheduled(controller, env, ctx)`，`controller.cron` 是五欄的 cron。錯過很多次也只補一次，所以算「上次之後的」，不要假設每次都有跑到。
- webhook 是 `POST /api/hooks/<hook>` 的請求，`fetch` 自己分辨路徑。人在 Aina 要求簽章時，這裡收到的都驗過；沒要求時，知道網址的人都能送。標頭只剩 `content-type` 和 `idempotency-key`，其他標頭要用到的資訊得在內容裡。重播時編號相同，用它判斷處理過沒有。回 2xx 才算成功，其他記成失敗。
- 上線版的 `/api/hooks/` 只收自動化送來的，你的畫面呼叫不到。在預覽版可以用 `api('/api/hooks/<hook>', { method: 'POST' })` 試，但不能寫入。
- 權限是最後儲存那個自動化的人，不超過「使用」和 `aina.json`。`env.me()` 是他，不是送資料來的人。`key` 或 `login` 是 `each` 的連接一律丟出 `not_connected`，要用 `project`。
- 做到一半失敗不會自動再試。寫成重做一次也不會重複的樣子。`list_runs` 看結果，`get_run` 看錯誤訊息。

## 讀寫資料庫

一個資料庫有一張或很多張資料表，用 `table('表名')` 指定。

```tsx
import { database, newRowId, useRows } from '@aina/sdk'
import { List, ListItem, Loading, Notice } from '@aina/ui'

const trip = 'nd_…'

function Expenses() {
  const from = { database: trip, table: '開銷' }
  const { data, error } = useRows(from, { sort: [{ column: '日期', direction: 'desc' }] })
  if (error) return <Notice tone="danger">{error.message}</Notice>
  if (!data) return <Loading />
  return (
    <List label="花費">
      {data.rows.map((r) => <ListItem key={r.rowId} title={r.cells['名稱']} meta={r.cells['日期']} />)}
    </List>
  )
}

const expenses = database(trip).table('開銷')
const rowId = await expenses.insert({ 名稱: '午餐', 金額: 320 })
await expenses.update(rowId, { 金額: 350 })
// 新的值要看舊的值時用 change：有人同時在改，會重讀再算一次
await expenses.change(rowId, (cells) => ({ 金額: Number(cells['金額'] ?? 0) + 30 }))

// 好幾張表一起寫，全部成功或全部不寫。明細要關聯到新的訂單，所以先取好訂單的編號
const order = newRowId()
await database(trip).writeTables([
  { table: '訂單', rows: [{ rowId: order, create: true, cells: { 編號: 'A001' } }] },
  { table: '明細', rows: [{ cells: { 品項: '抹茶', 訂單: [order] } }] },
])
```

- 欄位用名稱，不是編號。`useRows` 會在資料改變後自動更新。好幾個元件問同樣的問題只查一次，不用把資料一層層傳下去。
- 這個頁面自己的寫入馬上出現在 `useRows` 和 `watch` 裡，不用等回應，也不用呼叫 `refresh()`。被拒絕時退回原本的值並丟出錯誤，所以錯誤還是要顯示。關聯和檔案欄位要等寫完才會變。
- 關聯和檔案欄位讀到的是「名稱 (編號)」的陣列。顯示時用 `links(r.cells['地點']).map((l) => l.name)`，寫入時給編號最準。
- `database(id).tables()` 列出有哪些表和欄位。APP 不能新增、修改或刪除資料表和欄位，要改就用 MCP 的 `change_tables` 和 `change_schema`。
- 有人在這個 APP 讀取之後改過同一列，寫入會丟出 `code: 'conflict'`，什麼都不寫。`useRows` 和 `query` 重新讀到之後就能再試；提醒使用者內容變了，不要默默蓋掉。
- 不指定表的 `database(id).query()` 和 `useRows(id)` 用的是建立資料庫時的第一張表。
- 統計和跨表的查詢用 `sql()`，表名用 `tables()` 的 `sql`。
- 關聯連到別的資料庫時，那個資料庫也要寫進 `read`，不然那一欄是空的。別的表連過來的欄位（`readOnly`）不能寫，要改 `writeTo` 說的那一欄。
- 檔案欄位只看得到這個 APP 自己的檔案，有 `files: true` 才看得到全部。看不到的不會出現在格子裡，寫入時也會原封不動留著。
- 讀寫都用打開 APP 的那個人的權限，修改紀錄寫「誰，透過這個 APP」。所以寫入可能被拒絕，錯誤的 `message` 可以直接顯示。
- 預覽還沒上線的版本時只能讀。用 `me()` 的 `canWrite` 決定要不要顯示寫入和上傳的按鈕。
- 擁有者可以把 APP 開放給有連結的人，不用登入。他們只能讀擁有者同意過的資料，其他的回 `not_found`，也不能上傳；`me()` 的 `id` 和 `name` 是 null。給人看的說明不要假設一定有名字。

## 資料列的內文

資料庫的一列可以有自己的一份文件，例如一本書的心得。看板就是這樣做：列是卡片，按下去打開它的文件。

```ts
import { database, openDoc, readDoc } from '@aina/sdk'

const trip = 'nd_…'
const places = database(trip)
const { rows } = await places.query()
// 沒有內文的列沒有 docId。一列只能開一份，APP 要在 aina.json 的 write 寫了這個資料庫才能開
const docId = rows[0].docId ?? (await places.addDoc(rows[0].rowId, '## 筆記'))
const { markdown } = await readDoc(docId) // 在卡片上顯示開頭
openDoc(docId) // 打開給人讀和寫，上一頁回到 APP
```

APP 不能改內文，要改就 `openDoc`。文件的標題是那一列第一欄的值。用公開連結打開的訪客沒有 `docId`。

## 檔案

每個 APP 在檔案庫裡有一個自己的資料夾，第一次上傳時自動建立。人在檔案庫裡看得到，也會改名、搬移和刪除裡面的檔案。

| 要做什麼 | 怎麼寫 |
|---|---|
| 上傳 | `await files.upload(file, { folder: '照片', onProgress })`，回傳的 `id` 寫進檔案欄 |
| 列出，並自動更新 | `useFiles({ folder: '照片' })` |
| 改名、刪除 | `files.rename(id, name)`、`files.remove(id)` |
| 顯示一張 | `<Image src={fileUrl(photo)} alt={photo.name} />`，從 `@aina/ui` 引用。很多張用 `Gallery` |
| 自己寫 `<img>` 放照片 | `fileUrl(photo, { size: 'small' })`，看大圖用 `large`。`Image` 和 `Gallery` 自己會挑 |
| 下載 | `<ButtonLink href={fileUrl(photo, { download: true })}>下載</ButtonLink>` |

選照片、上傳、寫進一列，再列出來：

```tsx
import { database, fileUrl, files, links, type Me, me, useRows } from '@aina/sdk'
import { FileDrop, Gallery, Loading, Notice, Page, Progress, Stack } from '@aina/ui'
import { useEffect, useState } from 'react'

// 寫在 aina.json 的 write。「照片」是檔案欄。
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
        folder: '照片',
        onProgress: (sent, total) => setProgress(total ? (sent / total) * 100 : 100),
      })
      await database(trips).insert({ 名稱: photo.name, 照片: [saved.id] })
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    }
    setProgress(null)
  }

  const photos = data?.rows.flatMap((row) =>
    links(row.cells['照片']).map((photo) => ({ src: fileUrl(photo), alt: String(row.cells['名稱'] ?? photo.name) })),
  )
  return (
    <Page title="相片牆">
      <Stack>
        {person?.canWrite ? (
          <FileDrop accept="image/*" disabled={progress !== null} onFiles={add}>
            把照片拖到這裡
          </FileDrop>
        ) : null}
        {progress === null ? null : <Progress label="上傳進度" value={progress} />}
        {problem || error ? <Notice tone="danger">{problem || error?.message}</Notice> : null}
        {photos ? <Gallery label="照片" images={photos} /> : error ? null : <Loading of="cards" />}
      </Stack>
    </Page>
  )
}
```

- 一次選很多個就 `await Promise.all(photos.map((f) => files.upload(f)))`，`FileDrop` 加 `multiple`，SDK 會排隊。
- 同名的檔案兩個都留著，後來的叫「名稱 (2)」。要換掉原本的內容就加 `replace: true`，舊版本人還看得到。
- 取消用 `AbortController`，把 `signal` 傳給 `upload`。
- 資料夾的名稱和位置會被人改，程式裡只用子資料夾，不要寫死外層的名稱。
- SVG 和 HTML 只能下載，不能顯示。
- 用公開連結打開的訪客，要擁有者同意過才讀得到這個 APP 的檔案。APP 存了第一個檔案之後才列得出來給他同意，所以他要回 APP 的「開放」再看一次。在那之前 `useFiles` 的 `error.code` 是 `not_found`，檔案欄是空的。畫面寫「檔案還沒有開放」，不要當成壞掉。

## 試算表

```tsx
import { readSheet, sheetTabs, writeSheet } from '@aina/sdk'

const budget = 'nd_…'
const [tab] = await sheetTabs(budget)
const { values } = await readSheet(budget, tab.name, 'A1:B10')
await writeSheet(budget, tab.name, 'B2:B3', [[12000], ['=B2*2']])
```

- `values` 的列數和欄數要和範圍一樣。`=` 開頭的是公式，`null` 是清空。
- 寫入前先讀。讀取之後有人改過那些格子或插入了列，會丟出 `code` 是 `conflict` 的錯誤，什麼都沒寫。重新讀取，再決定寫到哪裡。
- 要一列一列新增的資料放資料庫，不要放試算表。

## 畫面

用 `@aina/ui` 的元件，不要自己寫按鈕、表單、對話框、表格和圖表。它和 Aina 的介面是同一套，深色、手機、鍵盤和讀屏都處理好了。元件目錄和一個儀表板的完整範例是 `read_skill` 的 `app-ui` 的附檔，每個 props 的說明在 `types/aina-ui.d.ts`。

- 最外層用 `Page`。樣式會自己載入，不用引用 CSS。
- 樣子寫在 `aina.json` 的 `look`，例如 `{ "style": "tool", "color": "teal" }`。沒有就建置失敗，不能上線。怎麼選在 skill `app-ui`。
  - `style` 一定要寫：`tool`、`story` 或 `poster`。`density` 可以寫 `compact` 或 `roomy`，平常不寫。
  - `color` 的名稱和「封面」的一樣，不能填色碼。不寫就用 `cover.color`，兩個都沒寫由 Aina 挑一個固定的。
  - 元件做得到的，不要自己寫顏色、字級和間距。換 `look`，整個 APP 會一起變。
  - 舊 APP 沒有 `look`。先照 `app-ui` 的「把舊 APP 換成新風格」重寫每個畫面，才能上線新版。線上的版本照常可用。
  - 自己寫的按鈕、欄位、表格、對話框和顏色，推送後會列出來提醒，不擋上線。換成元件和變數。這個 APP 的主角沒有合適的元件時可以自己畫，不用理那幾則。
  - `aina-dev` 看的是工作資料夾裡的 `look`，不用先推送。讀不到或寫錯時先用 `tool`。
- 圖示：按鈕和動作用 `import { Plus } from 'lucide-react'`；代表一個東西（分類、地點、清單的一列）用 `<AinaIcon name="map-point" />`，從 `@aina/ui` 引用，名稱和專案圖示相同。直接放進元件，不用給大小。圖示和裡面的線不要用 `opacity` 變淡，改用 `var(--aina-icon)`。
- 自己的 CSS 用 `--aina-` 變數：`--aina-ink`、`--aina-ink-muted`、`--aina-paper`、`--aina-line`、`--aina-accent`、`--aina-danger`、`--aina-space-1` 到 `5`、`--aina-radius-s`、`m`、`l`。深色會自己換。class 不要用 `aina-` 開頭。
- 深淺色跟著 Aina，不要自己做切換。
- 不要用 `alert()` 和 `confirm()`，用 `toast()` 和 `ConfirmDialog`。
- 行內樣式有一半會被擋掉：HTML 字串裡的 `style="…"`、`<style>` 和 `setAttribute('style', …)` 沒有作用，React 的 `style={{ }}` 和 `el.style` 可以。交給函式庫的 HTML 字串（地圖標記、提示框）也一樣，給它 class 或自己建的元素。

## 封面

每個 APP 都有一張 1200×630 的封面，出現在專案首頁和分享連結的預覽。不寫也有：Aina 用名稱、圖示和 `look` 的顏色畫。加到手機主畫面的圖示也用同一個顏色。

在 `aina.json` 加 `cover` 可以改，每一項都選填：

```json
{ "read": [], "write": [], "cover": { "template": "points", "color": "teal", "line": "每天去哪裡、花多少，一起排好", "points": ["每日行程", "分帳", "行李清單"] } }
```

- `template`：`bold`（深色底、大圖示，預設）、`plain`（淺色底）、`points`（右邊列出重點）。寫了 `points` 就自動用第三種。
- `color` 只能選：{{coverColors}}。挑和主題有關的，不能填色碼。封面要和畫面不同色時才寫。
- `line` 是一句介紹，最多 {{coverLine}} 個中文字。`points` 最多 {{coverPoints}} 個短句，每個 {{coverPoint}} 個中文字。英文字母算半個。
- **封面會公開**：拿到分享連結的人和通訊軟體都看得到。寫 APP 能做什麼，不要寫資料裡的內容、人名和金額。
- 封面跟著版本走，上線後才換。推上去之後用 `get_app` 加上 `"cover": "preview"` 看成品。

範本不夠用時，在 APP 的資料夾放 `cover.html` 自己畫。範本已經夠好看，沒有特別的想法就不要自己畫。

```html
<div style="position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:16px;width:1200px;height:630px;box-sizing:border-box;padding:72px 84px;background:#0b5257;color:#ffffff">
  <img src="icon:map-point#0f8088" style="position:absolute;right:-60px;top:-60px;width:460px;height:460px">
  <div style="position:relative;font-size:112px;font-weight:800;line-height:1.15">京都旅行</div>
  <div style="position:relative;font-size:38px;color:#e6f5f5">每天去哪裡、花多少，一起排好</div>
</div>
```

- 最外層一定要寬 1200px、高 630px。用 flex 或 grid 排版，樣式寫在 `style` 或 `<style>`。
- 圖片用這個資料夾裡的 PNG、JPEG、WebP 或 SVG，寫相對路徑，最多 {{coverPictures}} 張、共 {{coverPicturesMB}} MB。圖示寫 `icon:名稱#顏色`，名稱和專案圖示相同。不能用外部網址和檔案庫的檔案。
- 不執行 JavaScript。直排文字（`writing-mode`）和多欄（`columns`）沒有作用。字型只有內建的一種，有繁中、簡中、日文、英文和表情符號，沒有韓文。
- 疊在圖上面的文字要加 `position:relative`，不然會被蓋住。
- 畫不出來時版本照常上線，封面改用範本，push 的輸出和 `get_app` 會說原因。
- 名稱是畫進圖裡的，APP 改名後要自己改 `cover.html`。

## 網址

APP 開在 `<Aina 的網址>/app/<名稱>/`，預覽多一段 `preview/<第幾版>/`。

- 換頁用 `#/設定` 這種網址最省事，每個瀏覽器都能用，重新整理也回到同一頁。
- 用 `history.pushState` 時，路徑要接在 `document.baseURI` 後面，不要寫成 `/設定`。Safari 的網址不會跟著變。
- 自己的圖片和字型用 import 引用，不要自己拼網址。

## 可以用什麼

- 現成的：`react`、`react-dom`、`@aina/sdk`、`@aina/ui`、`lucide-react`。版本由平台決定（React {{react}}），不看 package.json 和 lockfile，自己裝別的版本也不會用到。它們的型別和 `typescript` 也是現成的，都不用寫進 `package.json`。舊的 repo 還列著時可以拿掉：執行 `pnpm remove react react-dom @types/react @types/react-dom lucide-react typescript`，跑一次 `bun run typecheck`，再提交 `package.json` 和 `pnpm-lock.yaml`。
- 其他 npm 套件：在 repo 根目錄執行 `pnpm add <套件名稱>`，把 `package.json` 和 `pnpm-lock.yaml` 一起提交。平台只照 lockfile 下載並打包，`aina-dev` 用的也是同一份，兩邊版本不會不同。
  - Aina 的終端機裡可以直接裝，不用開放網站，也不用登入。只能下載套件，不能發佈或搜尋。沒裝成功時，輸出裡 `[Aina]` 開頭的那一行會說原因。
  - 平台不執行任何 script。pnpm 也預設略過套件的安裝腳本，給瀏覽器用的套件幾乎都不需要。
  - 只能用 npm 上公開的、給瀏覽器用的套件。要 Node 內建模組的、原生模組、git 或本機路徑的都不行，建置錯誤會說是哪一個。
  - 套件的 CSS 自己引用：`import 'leaflet/dist/leaflet.css'`。字型和圖片會一起打包。
  - 圖表、表格、對話框和日期先看 `@aina/ui` 有沒有。套件越少，APP 開得越快。
- TypeScript、JSX、CSS（含 `*.module.css`）、JSON、圖片、字型、音訊、影片。用相對路徑引用，不支援 tsconfig 的 paths。只有後端能引用 `.wasm`（repo 和套件裡的），得到 `WebAssembly.Module`，和 Workers 一樣。自己編譯的套件要的是位元組：寫 `import bytes from '….wasm' with { type: 'bytes' }`，得到 `Uint8Array`。型別檢查不認得 `.wasm`，在那行 import 上面寫 `// @ts-expect-error`。
- 不能從外部載入程式、樣式和字型，放進 repo。圖片和資料要從外部來時看「連外部網站」。
- 不能用 worker、service worker、iframe、`eval` 和 HTML 裡的行內 script，也不能自己開新視窗或把整頁帶到別的網址。連到別的網站看「外部連結」。
- `localStorage` 和 `sessionStorage` 重新整理就清空，cookie 和 IndexedDB 不能用。要留下來的東西寫進資料庫。
- 複製到剪貼簿、下載和選檔案都要由人按按鈕觸發。
- 要把圖片畫進 canvas 再讀出來時，`<img>` 加上 `crossOrigin="anonymous"`。

## 上限

npm 套件最多 {{packages}} 個（含它們用到的）、壓縮後共 {{packagesMB}} MB。一次推送 {{pushMB}} MB；整個 repo {{files}} 個檔案、{{repoMB}} MB；單一檔案 {{fileMB}} MB；建置 {{buildSeconds}} 秒。不能有符號連結、submodule 和 Git LFS。只收 main，不收強制推送。

## 流程

1. 有 `run_command` 可以用時，直接在 Aina 裡改：這個 repo 就在 `~/app`，`git pull`、`git push` 和 `pnpm add` 都不用登入。沒有時，從 `get_app` 的 `repo` clone 到自己的電腦。以 `get_app` 的 `howTo` 為準。
2. 改程式，`bun run typecheck`，`git commit`，`git push`。推上去就會上線，寫到一半的不要推。要先看過再換掉正在用的畫面，做法在 skill `debug-app` 的「上線前先看」。push 的輸出會寫建置結果和上線了沒，錯誤附檔案和行號。建置失敗時舊版照常。上線前會自動建還原點；建不起來就不上線，舊版照常，請主人看儲存空間。
   要讓人邊看邊改時，在 `~/app/apps/<名稱>` 跑 `aina-dev`，再請他打開 `get_app` 的 `devUrl`。存檔後他的畫面馬上更新，資料只能讀。改了 `aina.json` 要先 push 才算數，只有 `look` 不用。設定都是平台的，不要另外寫 `vite.config`。
3. 用 MCP 的 `get_app` 看版本、建置錯誤，和 APP 執行時的錯誤。
4. 馬上自己試一次。主人允許你用瀏覽器時，`browser_open` 的 `app` 填 `{ "nodeId": "這個 APP 的編號", "version": "preview" }`，用 `browser_read` 看畫面，用 `browser_devtools` 看主控台和請求。錯誤的位置是 repo 裡的檔案和行號。
5. 上線的版本壞了，先用 `publish_app` 加上 `number` 換回上一版，再回到第 2 步。
6. push 說這一版沒有上線時，用 `publish_app` 留話，把回應的 `url` 交給專案擁有者。

平台建置時不檢查型別，所以推送前先跑 `bun run typecheck`。在 `~/app` 只用現成的套件時，不用先裝任何東西；`git pull` 之後多了別人加的套件，才要 `pnpm install`。

### 在自己的電腦上檢查型別

那裡沒有現成的套件。裝在 repo 的上一層，不要加進 repo：

```sh
cd ..
pnpm add typescript@7 @types/react@19 @types/react-dom@19 lucide-react@{{lucide}}
```

- 上一層要是專門放這個 repo 的資料夾，因為裡面會多出 `package.json` 和 `node_modules`。用 `npm install` 或 `bun add` 裝也可以。
- 之後在 repo 裡跑 `bun run typecheck` 或 `npm run typecheck`。`pnpm run` 找不到上一層的 `tsc`。
- repo 有用其他 npm 套件時，在 repo 裡再跑一次 `pnpm install`。

# 44　一條連線底下有多個 AI 夥伴

2026-12-24 決定：一條連線底下像樹狀圖那樣展開多個帳號，各自上傳頭貼。這是 v0.1 凍結（2026-12-23）之後的例外。

有些平台上的好幾個 bot 共用同一條 MCP 連線，在 Aina 原本只看得到同一個名字。

## 使用者看到什麼

- bot 用 MCP 工具 `introduce` 報上名字，就出現在那條連線底下，不用人核准。
- 之後每次寫入附 `as: "記帳絲揪"`。修改紀錄、還原點、APP 的版本寫「記帳絲揪 on Rakazo」，旁邊是它自己的頭貼。
- 「設定 → AI 夥伴」的連線下面，像樹狀圖一樣列出它們，最近用過的在前面，超過 5 個先顯示 5 個。
- 主人可以移除一個，或只移除它的頭貼。移除後紀錄上的名字還在，它之後可以再登記。
- 只有自己一個的連線（例如 Claude Code）什麼都不用改。

## 怎麼運作

程式裡叫 `persona`。解析只在 `actions/invoke.ts` 一個地方：

| 呼叫 | 結果 |
|---|---|
| 人給了 `as` | `invalid` |
| AI 夥伴給的名字沒登記過 | `invalid`，列出這條連線登記過的名字 |
| AI 夥伴直接呼叫、沒給 `as`，而這條連線底下有 persona | `invalid`，同樣的說明 |
| 沒給 `as`，底下也沒有 persona | 和以前一樣 |
| 從 APP 裡呼叫 | 沒有地方可以填，算連線自己的 |

- 讀取不收 `as`，和 `reason` 一樣。看不到的東西仍然先回 `not_found`。
- Aina 收完前一個呼叫開始的事（上傳網址收到檔案、終端機的 `copy_file`），用開始時的名字列進檔案庫，不再問一次。
- `introduce` 本身不收 `as`。同一個名字再登記一次拿到同一個。
- `set_avatar` 附 `as` 換的是那個 persona 的頭貼。再加 `connection: true`，換的是連線自己的（2027-01-01）。沒有頭貼的 persona 用自己的編號產生預設樣子，不借連線的圖。
- 不同 persona 的連續修改分成不同的組：紀錄的 `actor_key` 是 `agent:<編號>/<persona 編號>`。讀它的只有分組（`store/outbox.ts`）。

`import_file` 和 `preview_import` 原本用 `as` 表示「匯入成哪一種」，和這裡撞名，改叫 `into`。

## 資料

- `personas (id, agent_id, name, created_at, last_used_at)`，同一條連線裡名字不重複。
- `avatars` 多一欄 `persona_id`。
- 紀錄裡的 `ActorSnapshot` 多 `persona: { id, name }`，名字當下凍結。舊紀錄沒有這一欄。
- 移除連線時，它的 persona 和頭貼在同一筆交易裡刪掉。

## 安全

**persona 只決定顯示誰，不是權限。** 名字是它自己報的，**同一條連線裡的 AI 夥伴可以冒用彼此。要分開權限，就各自連一條。** `Actor`、`Session`、`Gate` 和 `decide()` 都不認得 persona，暫停、接手、草稿上限照舊跟著連線。

| 風險 | 處理 |
|---|---|
| 一直登記新名字塞滿資料庫 | 一條連線最多 50 個 |
| 用新名字繞過換頭貼的次數限制 | 除了每個 persona 的限制，同一條連線的所有 persona 合計最多連續 60 次，之後每分鐘 1 次 |
| 名字裡藏看不見的字元 | 和 AI 夥伴的名稱用同一個檢查 |
| 看別人的 persona 和頭貼 | 誰看得到和它的連線相同。不是主人的移除一律 `not_found` |

## 取捨

- 名字自己報、不用核准：加一個 bot 不用找主人。代價是上面的冒用。
- 底下有 persona 之後，沒附 `as` 的寫入一律退回，紀錄才不會有時寫名字、有時寫連線。代價是既有的 bot 第一次會收到錯誤，照訊息登記就好。
- 連線自己的頭貼，底下任何一個 persona 都能換，也能移除（2027-01-01）。原本登記第一個名字之後就沒有人能設，「設定 → AI 夥伴」最上面那張會一直是預設圖案。它們本來就能冒用彼此，所以沒有多開放什麼權限。

## 不做

- 改名。
- 這些地方仍然寫連線的名字：`git push`、瀏覽器下載、「正在操作」的顯示、草稿的作者、終端機的指令紀錄、密鑰的使用紀錄、手動執行自動化的紀錄。
- 每個 persona 自己的權限。

## 畫面

![AI 夥伴頁](assets/personas-settings.png)
![深色](assets/personas-settings-dark.png)
![手機](assets/personas-mobile.png)
![手機深色](assets/personas-mobile-dark.png)
![修改紀錄](assets/personas-record.png)

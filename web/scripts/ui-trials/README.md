# 用小模型測試 `@aina/ui`

讓沒看過這個 repo 的 Haiku 接上真的 Aina，只聽一句使用者會說的話，看它做出來的 APP 好不好用。為什麼這樣測、結果和取捨在[決定 58](../../../docs/decisions/58-ui-trials.md)。

不進 CI：它要花 token，每次結果也不同。

| 檔案 | 內容 |
|---|---|
| `tasks.ts` | 8 個中文題目，加上英文的 `invoices` 和日文的 `kakeibo`（決定 59），該用的元件和操作的標準。定了就不改 |
| `words.ts` | 除了題目以外對模型說的話，每種語言一份 |
| `seeds.ts` | 每個題目裡，使用者原本就有的資料 |
| `trial.ts` | 開伺服器、檢查、操作、統計 |
| `aina.ts` | 受測模型手上的 MCP client。一道指令印不下的，接在下一道的最前面 |
| `layout.ts`、`source.ts` | 畫面和程式的檢查 |
| `samples.ts` | 用一個做好的和一個故意做壞的 APP，確認上面兩種檢查分得出來 |

## 開始之前

需要 macOS（終端機用 `sandbox-exec`）。在 repo 根目錄：

```sh
bun install && bun run build:web
bun web/scripts/ui-trials/samples.ts
```

第一行要說 `good: nothing wrong on the screen`，`bad` 那行要有 `cut`、`outside`、`overlap` 和 `wrapped` 四種。改了 `layout.ts` 或 `source.ts` 也要重跑。

## 跑一次

名稱是題目加編號，例如 `trip-1`。以下都在 repo 根目錄執行，`trial.ts` 指 `bun web/scripts/ui-trials/trial.ts`。

1. `trial.ts start trip-1`。它用全新的資料夾開一台 Aina（埠從 9400 起，`VERIFY_PORT` 可以改），最後印出要給模型的整段話。
2. 開一個 Haiku 子代理，把那段話**原樣**給它，一個字都不加。用只有 Bash 和讀檔工具的種類（例如 `claude-code-guide`，`model: haiku`），它就碰不到其他 MCP 連線。
3. `trial.ts spent trip-1 <那個子代理的紀錄.jsonl>`。記下動作次數、token、時間和被退回的呼叫。`strayed` 不是空的，就是它用了規則以外的工具，這一次不算，重跑。
4. `trial.ts check trip-1`。替小安上線，用手機（390px）和電腦（1280px）打開檢查。最後印出給評審的說明。
5. 開一個 opus 子代理，請它跑 `trial.ts brief trip-1` 並照著做。它會真的操作 APP，把判斷寫進 `verdict.json`。評審不能是寫元件或 skill 的人，也不要告訴它預期的結果。
6. `trial.ts stop trip-1`。

全部跑完後，`trial.ts report` 列出每一次過了沒、為什麼沒過、花了多少。

編號從 1 開始，`-0` 留給還沒有新元件時的基準。第 2 步可以同時跑幾個。每個試驗有自己的伺服器，互不影響。同一個名稱再 `start` 一次會整個重來。

## 通過

一次要全部符合才算通過，每題跑三次，三次都要通過：

| 條件 | 誰判斷 |
|---|---|
| 建置成功，打開和打字時沒有當掉 | `check` |
| 文字和按鈕沒有疊在一起、超出畫面或被切掉 | `check`，和評審操作時的 `play` |
| 篩選沒有換成好幾行 | 同上 |
| 主要的操作在手機和電腦都做得完 | 評審 |
| 選對元件，沒有自己刻已經有的 | 評審，`check` 給線索 |

沒通過時改元件、型別的註解或 `skills/app-ui`，不改題目，也不換模型。先看 `calls.jsonl` 裡它讀了哪些 skill：沒讀到的東西，改寫得再清楚也沒用。

改了某個元件，只重跑用得到它的題目。對照表在決定 58。

## 檔案放在哪裡

- 伺服器的資料、模型的資料夾和 `calls.jsonl` 在系統的暫存資料夾 `aina-ui-trials/`，重開機後會消失。
- 截圖、程式、`checked.json`、`verdict.json` 和 `spent.json` 在 `web/out/ui-trials/`，不進 git。

模型的完整紀錄不要放進 repo，裡面有執行它的人的設定。

---
name: app-ui
description: APP 的畫面怎麼做：有哪些元件、版面怎麼排、每個畫面要有的狀態，以及文字怎麼寫。
---

# APP 的畫面

用 `@aina/ui` 的元件組，規則在 repo 的 `AGENTS.md`「畫面」。

| 要什麼 | 讀 |
|---|---|
| 有哪些元件，各一行範例 | 附檔 [components.md](components.md)，先讀這份 |
| 一個元件的所有 props | repo 的 `types/aina-ui.d.ts`，或附檔 [aina-ui.d.ts](aina-ui.d.ts) |
| 合計、圖表和預算的完整一頁 | 附檔 [dashboard.tsx](dashboard.tsx) |

## 版面

多數人用手機開，先想 390px 寬。

- 打開第一眼要看到最想知道的數字或清單，和最常做的那個動作。記帳就是總花費和「記一筆」。
- 最常做的動作放 `Page` 的 `actions`，用 `variant="primary"`，一個畫面一個。
- 表單放進 `Dialog`，按了才打開。關掉時裡面的輸入會清空，不用自己重設。能猜的先填好：今天的日期、上次用的類別、只有一個選項的人。
- 很少改的東西（成員、匯率、設定）放到另一頁，用 `Nav` 或 `Tabs` 切換。
- 清單用 `List`，要對照好幾欄數字才用 `Table`。列很多時照日期或類別分成幾個 `Section`，各附小計。
- 數字用 `Stat`，比大小用 `BarChart`，看變化用 `LineChart`。圖表直接收 `useRows()` 和 `sql()` 的結果。
- 金額的 `Input` 加 `inputMode="decimal"`。
- 自己寫的版面裡，長的文字加 `min-width: 0` 和 `overflow-wrap: anywhere`。

## 每個畫面都要有的狀態

| 狀態 | 怎麼做 |
|---|---|
| 讀取中 | `data` 是 `null` 而且沒有 `error`，放 `Loading` |
| 空白 | `EmptyState`：一句話說還沒有什麼，不放插圖、不解釋功能。能寫入的人附上第一步的按鈕 |
| 讀取失敗 | `Notice` 顯示 `error.message`。它是寫給人看的中文 |
| 儲存中 | `Form` 的 `onSubmit` 回傳 Promise，做完之前不會送出第二次。其他按鈕用 `busy` |
| 儲存失敗 | 表單裡用 `Notice` 顯示 `message`，不關對話框，輸入的內容留著。清單上的動作用 `toast()` |
| 只能讀 | `canWrite` 是 `false` 就不顯示寫入的按鈕 |
| 要刪除 | `ConfirmDialog`，寫出刪的是哪一筆 |

## 平台擋掉、又不會報錯的

- `<style>` 標籤和 CSS-in-JS 沒有作用。樣式寫在 CSS 檔再 import，React 的 `style={{ }}` 可以用。
- 定位、相機和麥克風拿不到。使用者要這些時先說明做不到，不要做一個壞的。
- 地圖圖磚、外部圖片和外部 API 要先宣告，再由專案擁有者同意。做法在 repo 的 `AGENTS.md`「連外部網站」。

## 文字

- 台灣用語：儲存、設定、螢幕、資訊、影片、預設。不寫保存、設置、屏幕、信息、視頻、默認。
- 按鈕寫動作和對象：「記一筆」「加入旅伴」。不要寫「確定」「提交」，同一個畫面不要有兩顆一樣的字。
- 不要在畫面上解釋怎麼操作。需要說明才看得懂，就改版面。
- 數字帶單位，用 `formatNumber()`。日圓這類不是台幣的，自己給函式：`(n) => ¥${n.toLocaleString('zh-TW')}`。日期寫「4 月 1 日（三）」。
- 不要用 emoji 當圖示。

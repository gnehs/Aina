# 用小模型測試介面元件（2026-12-24）

`docs/v0.3.md`「給 AI 夥伴更多介面元件」說要用 Haiku 測試。元件本身在[決定 56](56-ui-parts-first.md) 和[決定 57](57-ui-parts-second.md)。測試台和怎麼跑在 `web/scripts/ui-trials/README.md`。

## 怎麼測

Haiku 沒看過這個 repo，只聽一句使用者會說的話，用真的 MCP 工具在一台全新的 Aina 裡做出 APP。題目不提元件的名稱，也不說怎麼做。題目不改，沒通過就改元件、註解或 `skills/app-ui`。

程式檢查建置、當掉、重疊、超出畫面、被切掉和篩選換行。opus 評審依照寫好的標準，真的操作一次，判斷做不做得完和元件選得對不對。

| 題目 | 用得到的元件 |
|---|---|
| `trip` 旅行中看當天的行程 | `DateBar`、`FilterBar`、`Timeline`、`Loading` |
| `album` 給家人看的相簿 | `Gallery`、`Carousel`、`FilterBar`、`Loading` |
| `split` 四個人分帳 | `Avatar`、`DetailList`、`Grid phoneColumns`、`Loading` |
| `timetable` 女兒的課表 | `SegmentedControl`、`Timeline`、`Loading` |
| `booking` 接電話幫客人訂房 | `DateRangeInput`、`NumberStepper`、`Steps`、`DetailList` |
| `inventory` 三百多樣的庫存 | `LoadMore`、`FilterBar`、`NumberStepper`、`Loading` |
| `recipes` 冰箱裡有什麼能煮什麼 | `SearchSelect`、`Image`、`Rating`、`Loading` |
| `groupbuy` 團購的進度 | `Steps`、`Collapsible`、`DetailList`、`Avatar`、`Loading` |

有些地方不只一個元件適合，`tasks.ts` 的 `parts` 列了每一個算對的。

評分先用兩個 APP 驗過，一個做好、一個故意做壞。程式在好的上面沒有找到問題，在壞的上面四種都找到。評審不知道哪個是哪個，也分得出來。

## 還沒有新元件時

四題各跑一次，在 0.2 加上第一批元件之前的版本。

| 題目 | 結果 | 動作 | token |
|---|---|---|---|
| `trip` | 過。日期用 `Select`，類別用三個 `Button`，時間縮在灰色小字 | 19 | 76k |
| `album` | 沒過。地點的按鈕在手機上換成兩行，放大後不能換下一張，自己做了 `Badge` | 26 | 101k |
| `split` | 沒過。自己做了 `Section`。最重要的金額是灰色小字 | 20 | 87k |
| `booking` | 沒過。電話打到第二個數字，整個畫面變白。七個欄位一次列完 | 13 | 91k |

## 有了新元件以後

這幾次只確認測試台和 `app-ui` 能用，還沒有給評審看，不算正式的結果。每題三次的還沒跑。

| 試驗 | 讀了 `app-ui` | 用到的新元件 | 程式檢查 |
|---|---|---|---|
| `trip-1`（只有第一批） | 有 | 該用的都用了 | 沒有問題 |
| `album-1`（只有第一批） | 沒有 | 該用的都用了 | 沒有問題 |
| `booking-1` | 沒有 | 一個都沒用，七個欄位一次列完 | 沒有問題 |
| `split-1` | 有 | 用了灰塊，沒有用 `Avatar` | 沒有問題 |
| `recipes-1` | 有 | 該用的都用了 | 沒有問題 |
| `booking-2`（改了 `build-app` 一句） | 有 | 一次問一件事，有步驟、加減和明細。日期還是兩格 `DateInput` | 沒有問題 |
| `album-2`（改了 `build-app` 一句） | 有 | 該用的都用了 | 手機上整頁寬了 192px |

看到三件事：

- **沒讀到 `app-ui` 是最大的問題。** `build-app` 寫「畫面不只一個清單和一個表單，先讀 `app-ui`」。`booking-1` 只有一張表單，就沒有讀，也沒有用任何新元件。試著改成「寫畫面之前一定要先讀 `app-ui`」，兩次都讀了。這句還沒有改進去。
- **`Page` 會被不換行的內容撐寬。** `FilterBar` 直接放在 `Page` 的 `Section` 裡，手機上整頁就比畫面寬。`.aina-page` 加上 `grid-template-columns: minmax(0, 1fr)` 就好了，在那個 APP 上試過。元件還沒有改。
- **元件目錄短，沒有看到因此用錯。** 讀了目錄的五次，選了的元件都用對。漏掉的是 `Avatar` 和 `DateRangeInput` 各一次。次數太少，還不能說不用放寬 6,000 字元的上限。

## 取捨

- **受測的 Haiku 是子代理，不是接上 MCP 的 App。** 它拿一支小的指令代替 MCP client，工具和參數與真的連線相同。它的開場白裡還有這個 repo 的說明，這台機器上避不開，所以提示裡叫它不要照著做，結果可能比真的使用者稍好。
- **基準只跑一次**，用來知道哪裡不好，不拿來比快慢。
- **有兩題在正式開始前改過。** `booking` 原本要給客人自己訂，但沒有帳號的人不能寫入，改成爸媽幫客人訂，基準重跑。`recipes` 加上照片，不然沒有一題一定會用到 `Image`，那時還沒有跑過。
- **不進 CI。** 要花 token，每次結果也不同。受測的完整紀錄不放進 repo。
- **瀏覽器的提示是英文。** 檢查用的 Chromium 把日期格式和「請填寫」顯示成英文，不算 APP 的問題。

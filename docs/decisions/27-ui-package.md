# 共用的介面元件：@aina/ui（2026-12-22）

使用者要的是「可以提供 aina ui package 給網頁用還可以給我們自己的 UI 用」。

Agent 開發的 APP 原本只有 `@aina/sdk/style.css` 的 122 行基本樣式。對話框、選單、提示都要自己寫，做出來和 Aina 不像。Aina 自己的介面則是 `@ui-sdk/react` 加一堆全域 class，同一種按鈕散在幾十個檔案。這份決定把兩邊接到同一組元件。

補充 `13-apps-static.md` 的核准套件，和 `15-10-ui-shell.md` 的外殼元件。

## 使用者看到什麼

- Agent 做的 APP 一開始就長得像 Aina：字級、間距、顏色、深色模式、鍵盤操作和手機版面都一樣。
- 新的 APP 節點附一個可以直接看的起始畫面，不是一行字。
- Aina 自己的畫面沒有變。這一輪只換掉設計變數的來源，和三個畫面的寫法。

## 內容

`ui/`，名稱 `@aina/ui`，版本跟著 Aina。

| 檔案 | 內容 |
|---|---|
| `src/tokens.css` | 設計變數，淺色和深色。全部是 `--aina-` 開頭 |
| `src/<元件>.tsx`、`.css` | 一個元件一個檔，樣式跟著元件走。沒用到的元件，程式和樣式都不會打包 |
| `src/types.ts` | 每個元件的 props、用途和範例。這是唯一的說明來源 |
| `examples/budget.tsx` | 「旅行預算」儀表板。元件目錄附的、展示頁畫的、測試上線的都是這一份 |
| `gallery/` | 展示頁。只在開發時開（`bun run --cwd ui gallery`），不在網站和映像檔裡 |

元件只有 Aina 已經在用的樣子，不多不少：

- 按鈕：`Button`、`ButtonLink`、`IconButton`
- 表單：`Form`、`Field`、`Input`、`Textarea`、`Select`、`DateInput`、`Checkbox`、`Switch`、`RadioGroup`、`FileDrop`
- 浮層：`Dialog`、`ConfirmDialog`、`Menu`、`Popover`、`toast()`
- 資料：`Table`、`List`、`Card`、`Badge`、`Tabs`
- 儀表板：`Stat`、`BarChart`、`LineChart`、`Progress`、`formatNumber()`
- 狀態：`Notice`、`Loading`、`EmptyState`
- 版面：`Page`、`Section`、`Nav`、`Grid`、`Inline`、`Stack`

Aina 還沒有的只有 `Switch` 和儀表板那幾個，用現成的變數畫。`RadioGroup` 是匯出對話框原本的單選清單。

**行為不自己寫。** 焦點、鍵盤、浮層位置和播報交給 `@ui-sdk/react`。核取、開關、下拉選單、單選和日期用瀏覽器原生的：手機會開系統的選單和日期輪盤，也不用多下載程式。

**核取和單選的外觀自己畫，行為還是原生的**（2026-12-23）。樣式只有 `ui/src/check.css` 一份：`appearance: none` 加 CSS，不用圖片也不用 JS，鍵盤、表單、讀屏和 label 照舊。它套在 `.aina-box`，以及 `<html data-aina-controls>` 底下所有原生的核取和單選。只有 Aina 自己的頁面標這個屬性，所以直接寫 `<input type="checkbox">` 就是這個樣子，APP 自己寫的 input 不受影響，Univer 的元件也跳過。所有 selector 的權重都是零，畫面要改大小或位置時直接寫就蓋得過。

- 未選的框線用 `--aina-icon`，不是 `Input` 的 `--aina-line-strong`：後者對白底只有 1.5:1，看不到框在哪裡。`--aina-icon` 淺色 3.5:1、深色 5.3:1。
- 停用時未選是淡框淡底，已選是 `--aina-ink-subtle` 實心，兩種分得出來。
- 手機上框還是 18px，按得到的範圍用看不見的 `::after` 撐到 32px。

**下拉選單也是原生 `<select>`，只換外觀**（2026-12-23）。樣式在 `ui/src/select.css` 一份，套用的範圍和核取相同。

- 關著的框在每個瀏覽器、手機和電腦都一樣：和 `Input` 同高、同框線、同焦點樣式，箭頭用 CSS 漸層畫。
- 展開的清單在支援 `appearance: base-select` 的瀏覽器（Chrome 和 Edge 135 以上、Safari 27）、而且主要指標是滑鼠時，長得像 Aina 的選單。Firefox 和舊版仍是系統的清單。
- 手機和觸控維持系統的清單：手指用系統的滾輪和大清單比較好選，也就是上面說的「手機會開系統的選單」。
- `base-select` 的框寬度跟著目前選的那項，不是最長的那項。靠內容決定寬度的 select 要自己給寬度（分享的角色、開發者工具的層級）。
- 在對話框裡按 Esc，清單開著時只關清單。瀏覽器自己關清單，但同一個按鍵會再傳到對話框，所以有 `ui/src/select-escape.ts` 這十行 JS 擋下來，是這裡唯一的 JS。
- Enter 不打開清單（空白鍵和上下鍵會），在表單裡它照舊送出表單，和原本的 select 一樣。

## 儀表板

儀表板就是一種 APP（決定 20），不另外做節點。`Grid` 排卡片，手機自動變一欄。

圖表自己畫 SVG，不加函式庫，四個元件一起多 8 KB（gzip）。

- `data` 直接收 `useRows()`、`query()` 和 `sql()` 的結果，也收物件陣列。`x` 和 `y` 寫欄位名稱。
- 同一個 `x` 有好幾列時加總。查詢只拿到一部分的列時，圖下面寫「只算了前 80 列，全部有 300 列」，不會默默少算。
- 類別畫成橫的長條，每條都有數字。超過 20 類時畫最大的 20 個，其餘寫成一行「另外 60 項共 2,162」。
- 日期和數字畫成直的長條，太多時按月或按年加總。折線畫每一筆，沒有值的地方斷開，不補。
- 最多 6 組。空資料、讀取中和欄位寫錯都有自己的畫面，欄位寫錯時說是哪一個。
- 每張圖都能換成表格。鍵盤的左右鍵逐筆移動，讀屏會念出日期和數字；手指按著也看得到。
- 數字用台灣的寫法：`$12,800`、`45%`，軸上超過一萬寫「1萬」。

一組資料用主色。好幾組時依固定順序用 `--aina-series-1` 到 `6`，淺色和深色各選一套，用 dataviz 的檢查程式確認過色盲分得出相鄰的顏色。淺色有四個顏色和白底的對比不到 3:1，所以旁邊一定有名稱，也一定換得成表格。

## 日期和時間（2026-12-23）

值、打字、表單和驗證還是原生的 input，換掉的是挑日期的那個面板。`DateInput` 給 APP 的介面沒有變。

- 用滑鼠時，藏起瀏覽器的日曆按鈕，換成欄位右邊的按鈕（或 Alt+下鍵），打開 Aina 的月曆。選了就寫回同一個 input 並發出 `input`、`change`，受控、非受控和 `FormData` 都照舊。
- 月曆只有 `ui/src/date/DateCalendar.tsx` 一份，資料庫的日期格用的是同一個。一週從星期一開始，和原本的日期格一樣。年和月可以直接跳。今天是外框，選中的是實心，不只靠顏色。
- 時間是原生的 `type="time"`，任何分鐘都打得進去，旁邊可以從每 30 分鐘的清單選。清單的上下鍵是自己寫的十行，不用 `@ui-sdk/react` 的 Listbox：它會讓每個用日期欄的 APP 多下載約 15 KB。
- 手指是主要指標時（`pointer: coarse`），不放我們的按鈕，點欄位開系統自己的日期和時間選單。欄位上的圖示只是圖。資料庫的日期格照舊用月曆。
- 日期是字串（`2026-04-01`），不經過 UTC，換時區不會差一天。
- Aina 自己的畫面從 `@aina/ui/date` 拿 `DateCalendar`、`TimeField`。這個入口不給 APP。
- 只有用到 `DateInput` 的 APP 多下載月曆和浮層：比原生的日期欄多約 65 KB 的程式、1.8 KB 的樣式（gzip，平台建置量的）。大部分是浮層。
- `DateInput` 包在 `<label>` 裡時，讀屏念欄位名稱會連按鈕的「打開月曆」一起念。用 `Field` 不會。
- 瀏覽器檢查在 Chromium 和 WebKit。Firefox 沒有驗證過。

![APP 裡的日期和時間](assets/dates-app-datetime.png)
![深色](assets/dates-app-datetime-dark.png)
![資料庫的日期格](assets/dates-database-cell.png)
![靠邊會翻面](assets/dates-gallery-edge.png)
![手機](assets/dates-app-phone.png)

## 樣式怎麼和別人的並存

- class 一律 `aina-` 開頭，變數一律 `--aina-` 開頭。BlockNote 是 `bn-`，Univer 是 `univer-`，Mantine 是 `mantine-` 和 `m_`。
- 樣式放在 `@layer aina`。APP 自己寫的 CSS 不放進 layer，永遠蓋得過去，不用比 selector 長短，也不管載入順序。
- 換主色只要兩個變數，其他顏色跟著算：

  ```css
  :root {
    --aina-accent: light-dark(#0f766e, #5eead4);
    --aina-accent-ink: light-dark(#ffffff, #042f2e);
  }
  ```

- `@aina/sdk/style.css` 照舊能用，外觀不變。它對 `button`、`table` 這些標籤下的規則不在 layer 裡，會蓋過 `@aina/ui`，所以那些規則加上 `:where(:not([class*="aina-"]))`，跳過 `@aina/ui` 的元件，用了 `Page` 的頁面也不套它的 `body`。強度沒有變，原本的 APP 重建後一樣。之後以 `@aina/ui` 為主，新的範本不再用它。

## 大小

真的用平台的建置量出來的，gzip 之後。只有 React 的 APP 是 70 KB。

| 用到 | 程式多 | 樣式 |
|---|---|---|
| `Button` | 1.7 KB | 1.7 KB |
| `Page`、`Button`、一個圖示 | 1.9 KB | 2.3 KB |
| `Stat`、`Progress` 和兩種圖 | 8.2 KB | 4.0 KB |
| 全部的表單欄位 | 18 KB | |
| `toast()` | 35 KB | |
| `Dialog` | 57 KB | |
| 全部元件 | 121 KB | 5.7 KB |

浮層的大小來自 `@ui-sdk/react`。esbuild 會把沒用到的元件的樣式也打包進去，所以平台先把 `@aina/ui` 和 `lucide-react` 的進入點縮成 APP 提到的名稱。這也讓名稱寫錯變成建置錯誤，而不是打開才壞。

## 圖示

APP 直接寫 `import { Plus } from 'lucide-react'`，Aina 自己也是這樣寫。只打包用到的那幾個。

`lucide-react` 的進入點會列出全部圖示，照一般方式打包每次都要讀好幾千個檔。建置時平台改成先看用到哪些名稱，只讀那幾個檔。名稱寫錯時，建置錯誤會說找不到哪個圖示，並列出相近的名稱。

圖示大小和線條粗細由元件決定，不用自己給 `size`。圖示不套 `opacity`，淺色一律用不透明的顏色。

## 在 APP 的限制底下

APP 在嚴格的 CSP 裡跑，之後還會放進沒有 `allow-same-origin` 的 sandbox。逐項確認過 `@ui-sdk/react`：

| 限制 | 結果 |
|---|---|
| 不能有行內 `<style>` | `@ui-sdk/react` 會加自己的 `<style>`。頁面有不帶 nonce 的 `<meta property="csp-nonce">` 時，它改用 constructed style sheet，CSP 不擋。所以平台產生的 APP 頁面加上這一行 |
| 不能 `eval`、不能連外 | 沒有用到 |
| sandbox 沒有來源，`localStorage` 會丟例外 | 只有可調寬度的 `Resizable` 會存，`@aina/ui` 沒有用它 |
| 浮層只能在 iframe 裡 | 用瀏覽器的 top layer，位置以 iframe 的視窗計算，放不下會翻面 |
| sandbox 沒有 `allow-modals` | `alert()`、`confirm()` 沒有反應，所以說明要 Agent 用 `ConfirmDialog` 和 `toast()` |

**`/app/{id}` 的 sandbox 一定要留 `allow-forms`。** 沒有它時瀏覽器連 `submit` 事件都不送，表單按了沒反應。

## 深色和淺色

APP 不自己決定，跟著 Aina。

- 顏色都用 `light-dark()`，看的是 `color-scheme`。
- Chrome 和 Firefox 裡，iframe 的 `prefers-color-scheme` 會跟著外層的 iframe 元素，所以 Aina 是深色，裡面就是深色，不用傳任何東西。
- Safari 不管外層，只看系統設定。Aina 現在也只看系統設定，所以兩邊還是一致。
- 之後 Aina 如果可以自己選深淺：伺服器把 `?scheme=dark` 寫成 `<html data-aina-scheme="dark">`（只收 `light` 和 `dark`），`tokens.css` 已經認得這個屬性。放在 HTML 裡，第一次畫就是對的，不會閃一下，也不需要 `localStorage` 或 `postMessage`。這一段等有這個設定時再做。

## 給 Agent 的說明

- skill `app-ui`（決定 31）附元件目錄：名稱、用途、一行範例。「旅行預算」的完整程式是另一個附檔。都從 `ui/` 產生，不另外維護。
- 新的 repo 附 `types/aina-ui.d.ts`，型別檢查和編輯器都看得到每個 props 的說明。
- 每個範例都有測試：真的建置，也真的過型別檢查。

## Aina 自己的介面

設計變數搬到 `ui/src/tokens.css`，`index.css` 用原本的名字指過去（`--ink: var(--aina-ink)`），畫面一個像素都不變。這一輪改用元件的是 `NewProjectDialog`、`LoginPage` 的表單、`ExportDialog`。

其他畫面等目前的工作都併入後再搬。順序是先搬獨立、重複多的，再搬大的：

1. **設定視窗和分享對話框**（`ui/settings/`、`ui/share/`）。幾乎都是 `Field`、`Button`、`List`、`Badge`、`Checkbox`。搬完刪掉 `auth.css` 的 `.item*`、`.badge`、`.check-row`、`.notice-box`、`.select`、`.field-hint`。
2. **對話框和確認**（`TimeMachine`、`RecentChanges`、`ResetNotice`、`files/dialogs`、`kinds/app`、`database/dialogs`）。搬完刪掉 `.dialog*`、`.form`、`.field*`、`.choice*`。
3. **選單和浮出面板**（`RowMenu`、`IconPicker`、`database/menus`、`browser`）。要先讓 `Menu` 收外部的 controller。搬完刪掉 `.menu*`、`.popover*`。
4. **通知和提示**（`Toasts`、`Sidebar` 的 `Tooltip`）。搬完刪掉 `.toast*`、`.tooltip`。
5. **按鈕和圖示按鈕**，剩下的全部一次換掉。搬完刪掉 `.button`、`.icon-button`、`.input`。
6. **變數**。所有畫面都用 `--aina-` 之後，刪掉 `index.css` 開頭那一段指向，再把剩下的標籤規則收進自己的 layer，拿掉 `:where(:not([class*="aina-"]))`。

每一步都在同一個 commit 刪掉舊樣式，不留兩套。側邊欄的樹、標題列、命令面板、試算表、資料庫格子和編輯器是 Aina 才有的東西，不放進 `@aina/ui`。

## 展示頁和截圖

`web/scripts/verify-ui.ts` 把展示頁放進和 APP 相同的 CSP 和 sandbox，拍淺色、深色、桌面和手機，再用鍵盤操作一遍。然後在真的平台上建置起始畫面和「旅行預算」，上線、打開、對數字。

![元件](assets/ui-light-buttons.png)
![表單](assets/ui-light-fields.png)
![資料和狀態](assets/ui-light-data.png)
![圖表，深色](assets/ui-dark-charts.png)
![旅行預算，在真的平台上](assets/ui-app-budget.png)
![新 APP 的起始畫面](assets/ui-app-start.png)

## 不做

- 拖拉排序、樹、命令面板、富文字編輯。
- 拖拉排版的儀表板和存版面。其他種類的圖。
- 另外的主題或外觀設定。要換顏色就改變數。
- 發佈到 npm。
- 把 `@ui-sdk/react` 直接開放給 APP。它還是 beta，介面會變；包一層之後升級只改這裡。

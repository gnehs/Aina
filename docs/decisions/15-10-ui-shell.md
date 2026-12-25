# 15-10 前端外殼：UI SDK 還是 Base UI

日期：2026-12-21

## 決定

**外殼的互動元件全部用 UI SDK（`@ui-sdk/react` 和 `@ui-sdk/core` 0.1.0-beta.26，Apache-2.0），不退回 Base UI。**

最難的一塊是側邊欄的節點樹（拖拉排序、拖進別的節點、整套鍵盤操作）。UI SDK 現成的 `Tree` 元件不能拖拉，但 core 的 `createTreeReorder` 和 `createRovingFocus` 已經做好拖拉和鍵盤搬移裡最難的部分：指標拖拉的門檻、鍵盤拿起和放下、整棵子樹一起搬、左右調整層級、邊緣自動捲動、拖拉預覽、螢幕閱讀器的播報。把這兩個組成一個自訂 primitive 只花了 156 行（`experiments/ui-shell/src/ui/tree/node-tree.ts`）。Base UI 沒有樹，也沒有拖拉，退回去等於全部自己寫，所以不換。

過程中沒有遇到 beta 版的阻擋性 bug。四輪自動驗證全部通過，console 沒有錯誤和警告。

原型在 `experiments/ui-shell/`，搬進 `web/` 時直接沿用，不是丟掉重寫的 demo。

## 測試的版本

| 套件 | 版本 | 授權 |
|---|---|---|
| `@ui-sdk/react`、`@ui-sdk/core` | 0.1.0-beta.26 | Apache-2.0 |
| `react`、`react-dom` | 19.3 | MIT |
| `vite` / `@vitejs/plugin-react` | 8.4.5 / 6.3.1 | MIT |
| `typescript` | 7.1.2（strict、`noUncheckedIndexedAccess`） | Apache-2.0 |
| `lucide-react` | 1.94 | ISC |
| `playwright`（只用來驗證） | 1.66.1 | Apache-2.0 |
| Bun | 1.4.4 | |

## 逐項結論

「自己補」指的是 UI SDK 沒有、由原型自己寫的部分。

| 元件 | UI SDK 能不能做 | 自己補了什麼 |
|---|---|---|
| 樹狀側邊欄 | 可以，但要用 core 組 | `Tree` 元件不能拖拉，而且空白鍵是「選取」、Enter 是「執行」，和搬移的按鍵衝突，所以不用它。改用 `definePrimitive` 加 `createTreeReorder` 和 `createRovingFocus` 組成自訂 primitive（156 行）。自己補的部分：左右鍵展開、收合和跳到上層，F2 改名、Delete 刪除、ContextMenu 鍵和 Shift+F10 開選單，以及「節點不能跨專案、不能放到最上層」的規則。違規的放下由 `set` 回傳 `false` 退回原位，並跳出說明 |
| 對話框 | 可以，直接用 | `Dialog` 和 `AlertDialog` 已經處理焦點鎖定、Esc 和背景點擊。倒回確認的預設焦點放在「取消」 |
| 命令面板 | 可以，直接用 | `Command` 放進 `Dialog`。⌘K／Ctrl+K 的全域快捷鍵自己掛在 `window` 上，因為手機版的側邊欄會卸載，觸發按鈕上的快捷鍵會跟著消失 |
| 手機抽屜 | 可以，直接用 | `Drawer` 的 `side="left"` 就能滑動關閉。導覽後自己呼叫關閉 |
| 選單 | 可以，直接用 | 全 app 只有一個 `Menu`，用 `createMenuController` 帶 payload，右鍵（`MenuContextTrigger`）、「⋯」按鈕和鍵盤共用 |
| 提示 | 可以，直接用 | 沒有 |
| 可調寬側邊欄 | 可以，直接用 | `Resizable` 加 `autoSaveId`，寬度記在 localStorage。沒有額外程式 |
| 通知 | 可以，直接用 | 沒有。手機版用 `maxVisible={2}`，避免通知蓋住半個畫面 |
| 圖示選擇 | 可以，直接用 | `Popover` 用 controller 定位到該列 |

## 節點頁的版面（2026-12-22）

- **內容區只放標題和內容。** 類型、圖示、Agent 看不看得到都在右邊的「詳細資訊」側邊欄，從標題列開關。APP 的側邊欄是一頁清單加幾頁細節，不寫類型和圖示，換圖示在「⋯」（決定 13）。視窗 1100px 以上是並排的一欄，開關狀態記在這個瀏覽器，預設關閉；比較窄時是抽屜。節點頁的標題列只剩這一個按鈕，「⋯」在側邊欄的標題旁。專案首頁沒有側邊欄，「⋯」留在標題列。
- **修改紀錄和還原點不放在外面。** 平常用不到，所以只在 ⋯ 選單的「修改紀錄」裡，還原點再往裡一層。專案頁和「詳細資訊」都不列。
- **圖示只能從 Solar 的實心樣式選，不能用 emoji。** 使用者看到的是一組風格一致的圖示。搜尋可以用中文。
- **試算表填滿標題列以下的全部空間**，沒有大標題，名稱和圖示在標題列上改。哪種內容填滿由 `web/src/ui/kinds/registry.ts` 的 `kindLayouts` 決定。
- 文件的「已儲存」放在頁面上緣的留白裡。離線、存檔失敗和衝突才自己佔一列。

## 驗證

`cd experiments/ui-shell && bun install && bunx playwright install chromium && bun run verify` 會建置、啟動 `vite preview`，再用 headless Chromium 跑四輪：桌面 1280×800 和手機 390×844，各跑亮色和暗色。截圖寫到 `out/`（不進 git），挑選的截圖複製到 `docs/decisions/assets/15-10-*.png`。

2026-12-21 的結果：桌面兩輪各 21/21 步通過，手機兩輪各 18/18 步通過（手機沒有「不能跨專案」「拖進自己底下」「調整側邊欄寬度」三步），四輪 console 都是 0 個錯誤和警告。

每一輪依序做這些事：

1. 打開過期的登入連結，看到「這個登入連結已經過期」，passkey 按鈕是停用的。
2. 打開有效的登入連結，進到主畫面。再用同一類已用過的連結，看到「已經用過了」。
3. 檢查樹的 ARIA：專案是第 1 層、`aria-expanded` 正確、每棵樹只有一個 Tab 停駐點。
4. 用對話框新增專案（輸入名稱、選圖示、Enter 送出），自動導到新專案。
5. 從專案總覽新增文件和試算表，再從文件的「⋯」選單新增子節點資料庫，確認它在第 3 層。
6. 拖拉排序：桌面用滑鼠拖整列，手機用 CDP 送觸控事件拖右邊的把手。把試算表拖到文件上面。
7. 鍵盤排序：空白鍵拿起、下鍵、空白鍵放下，試算表回到文件下面。
8. （桌面）鍵盤把節點搬到最上層會被拒絕，跳出說明，樹沒有變。滑鼠把文件拖進它自己的子節點底下不會發生。
9. 改名時輸入法組字：用 CDP 的 `Input.imeSetComposition` 開始組字「ㄐㄧㄚ」，在組字中按 Enter。確認 Enter 的 `isComposing` 為真、改名欄位沒有關閉。再用 `Input.insertText` 選字「傢俱」，之後按 Enter 才送出。
10. 版本衝突：讓假資料層先以阿哲的身分改名，再送出我的改名。看到「別人剛改過」，樹上換成阿哲的名字。
11. 寫入失敗：模擬網路錯誤，樂觀更新的名字被還原，看到「沒有存到，已經還原」和「再試一次」。
12. 建立名為「刪除前」的還原點。
13. 刪除試算表，再從時光機倒回「刪除前」。確認對話框有說明「倒回之前會自動建立一個還原點」，預設焦點在「取消」。倒回後試算表回來，列表多一個「倒回前自動建立」。
14. 按通知上的「反悔」，回到倒回之前，試算表又不見了。
15. ⌘K（手機用搜尋按鈕）打開命令面板，輸入「景點」，Enter 跳到「景點清單」。
16. 回到專案總覽。
17. 從「⋯」選單換圖示。
18. （桌面）拖拉側邊欄的分隔線，寬度增加 60px。
19. 檢查畫面上每個可見的 SVG 圖示：自己和所有上層元素都沒有 `opacity` 小於 1，計算後的顏色也沒有透明度。

### 沒有驗證到的（INCONCLUSIVE）

- **真的手機。** 觸控拖拉只在 Chromium 的觸控模擬裡測過。卡住的 hover、點擊延遲、橡皮筋捲動、瀏海安全區和螢幕鍵盤都要用實機確認。
- **作業系統的輸入法。** CDP 的組字事件走的是 Chromium 真的組字流程，但不是 macOS 注音或 iOS 鍵盤本身。Safari 在組字結束後才送 Enter 的 `keydown`（keyCode 229），程式有處理，但沒在 Safari 上跑過。
- **Safari 和 Firefox。** 只跑了 Chromium。
- **螢幕閱讀器實際唸出來的內容。** 只檢查了 ARIA 屬性和拖拉的播報文字，沒有用 VoiceOver 或 NVDA 聽過。
- **通知自動消失。** headless 視窗不在前景，UI SDK 會暫停通知的計時，所以截圖裡的通知不會消失。計時本身沒有驗證到。

## 截圖

| 畫面 | 檔案 |
|---|---|
| 登入連結過期 | `assets/15-10-login-expired.png` |
| 新增專案對話框 | `assets/15-10-new-project-dialog.png` |
| 拖拉中（亮色、暗色） | `assets/15-10-drag-light.png`、`assets/15-10-drag-dark.png` |
| 改名時正在組字 | `assets/15-10-rename-ime.png` |
| 版本衝突的通知 | `assets/15-10-conflict-toast.png` |
| 時光機 | `assets/15-10-time-machine.png` |
| 倒回確認（暗色） | `assets/15-10-rewind-confirm-dark.png` |
| 命令面板 | `assets/15-10-command-palette.png` |
| 節點頁的空白狀態 | `assets/15-10-node-page.png` |
| 專案總覽（暗色） | `assets/15-10-project-dark.png` |
| 手機抽屜 | `assets/15-10-mobile-drawer.png` |
| 手機節點頁（暗色） | `assets/15-10-mobile-node-dark.png` |
| 手機時光機（底部抽屜） | `assets/15-10-mobile-time-machine.png` |

## 設定視窗（2026-12-22）

帳號設定、管理、Agent 和登入裝置原本是三個整頁和一個對話框，各有各的返回方式。現在合成一個「設定」視窗，左邊的側邊欄切換分類，帳號選單只剩「設定」和「登出」。

- **分類。** 帳號：個人資料、登入方式、登入裝置（和安全紀錄）、Agent。管理：帳號和邀請、登入設定，只有管理員看得到。
- **每個分類有網址**（`web/src/state/router.ts` 的 `settingsPaths`）。重新整理、從身分服務導回來、別處的連結都會開在正確的分類。視窗蓋在工作區上面，底下的頁面不變。
- **返回鍵關閉視窗。** 打開時加一筆瀏覽紀錄，切換分類只換掉那一筆，所以按一次返回就回到原本的頁面。直接從網址打開時沒有上一頁，關閉就換成底下頁面的網址。
- **手機填滿整個畫面。** 分類變成上方一列，可以左右捲動。

截圖：`assets/web-shell-settings.png`、`assets/web-shell-settings-mobile-dark.png`。

## 專案的動作和頁面一樣（2026-12-24）

> 專案選單的分組、「成員與分享」和設定類的入口已被[決定 70](70-project-settings.md) 取代。

專案的名稱、圖示和刪除原本放在「成員與分享」，頁面的同類動作卻在右鍵選單。現在兩者一套。

- **選單的分組和順序。** 打開｜改名（F2）、換圖示、新增｜檔案、自動化、修改紀錄｜AI 夥伴權限、成員與分享…、檢視連結…（整個專案，只有擁有者）｜封存或取消封存、刪除專案…。頁面的選單是同樣的相對位置：打開｜改名、換圖示、新增、匯入到資料庫｜修改紀錄、匯出｜檢視連結｜刪除。
- **改名和圖示。** 側邊欄原地改、F2、同一個圖示選擇器。專案首頁的標題旁有圖示，點圖示換、點標題改名。
- **「成員與分享」** 只放成員、角色、AI 夥伴的權限、檢視連結和移交或離開。
- **誰能做。** 改名和換圖示照伺服器：只有擁有者（`projects/drafts.test.ts`），封存中不行。封存和刪除也只有擁有者；任何成員都能打開「成員與分享」。

截圖：`assets/project-menu-before.png`、`assets/project-menu-after.png`、`assets/project-menu-after-page.png`、`assets/project-menu-after-share.png`、`assets/project-menu-after-mobile-dark.png`。

## 草稿看得見（2026-12-24）

草稿原本和「已封存」一起收在側邊欄底部，只看得到標題和數量。

- **位置。** 草稿是一般的區塊，在搜尋下面、「我的專案」上面，直接列出。沒有草稿時整區不出現。「已封存」留在底部。
- **誰建的。** 列上是那個 AI 夥伴的頭貼，名稱在提示和螢幕閱讀器的說明裡，不再寫「AI 夥伴建立」，寬度留給專案名稱。列上不放「啟用」：打開後頁面最上面就有，右鍵選單也有。
- **焦點。** 啟用後那一列移到「我的專案」，焦點跟著過去，目前頁面不變。
- **新草稿的圓點。** 還沒打開過的草稿有一個小圓點，手機的選單按鈕和收起側邊欄後的切換按鈕也有。打開專案或它裡面的任何頁面就消失。打開過哪些記在這個瀏覽器，一個帳號一份（`aina-drafts-seen:<使用者>`），不是草稿的會從清單拿掉。不改資料庫，所以換一個瀏覽器會再看到圓點。
- **即時出現。** 靠原本每兩秒問一次的 `projects.versions`。

截圖：`assets/drafts-before.png`、`assets/drafts-after.png`、`assets/drafts-after-mobile-dark.png`。

## 側邊欄可以收起來（2026-12-24）

- **寬螢幕（768px 以上）。** 側邊欄頂端有「收起側邊欄」，收起後標題列最左邊有「展開側邊欄」。快捷鍵 ⌘\ 和 Ctrl+\（不用 ⌘B，那是文件的粗體）。收起與否（`aina-sidebar-away`）和原本拖出來的寬度分開記在這個瀏覽器，第一次畫出來就是收起的。手機照舊是抽屜。
- **標題列的專案名稱變成切換按鈕。** 按下去在下方打開面板，內容就是側邊欄本身（同一個元件），停在目前的頁面並展開它上層。沒有打開任何專案時按鈕寫「切換專案」。有新草稿時按鈕上有圓點。展開時專案名稱照舊到專案頁。
- **面板何時關。** 選頁面或專案、按 Esc、點外面，或開了蓋住畫面的東西（設定、搜尋、新增專案、分享、刪除、紀錄、匯出、連結）。右鍵選單、帳號選單、換圖示、改名、新增和拖曳不會關。新增文件後按 Enter 是接著寫內文，所以這時會關。
- **Ctrl+\ 在終端機和瀏覽器畫面。** 焦點在終端機時一律送進終端機（它是 SIGQUIT），焦點在遠端瀏覽器畫面時交給那個網頁，兩者都不收合側邊欄。⌘\ 在兩種畫面都收合，網頁收不到。原本遠端畫面只轉送 ⌘A 和 ⌘Z 這類改文字的組合鍵，Ctrl+\ 是唯一多出來的。有些密碼管理員的外掛也用這兩組鍵，裝了的人會先被它接走。
- **動畫不讓內容每一格重排。** 按下去的那一刻內容區直接變成最後的寬度，只有側邊欄用 `translate` 滑過它上面，滑完才卸掉。試算表、終端機和瀏覽器畫面每按一次只量一次新尺寸。「減少動態效果」時不滑。

截圖：`assets/sidebar-before.png`、`assets/sidebar-after.png`、`assets/sidebar-after-panel.png`、`assets/sidebar-after-panel-dark.png`、`assets/sidebar-after-long-path.png`。

## 大小

`vite build` 的輸出：主程式 590 KB（gzip 196 KB），CSS 28 KB（gzip 6 KB），抽屜的 sheet 另外拆成 35 KB（gzip 13 KB）的動態載入。用 sourcemap 算原始碼的佔比，`@ui-sdk/core` 最大，其次是 `react-dom`，app 自己約 114 KB 原始碼。目前沒有做路由層級的拆分。

## 還不順的地方

看過每一張截圖後，修掉了這些：手機上時光機按鈕沒有可讀的名稱、命令面板頂端有一塊空白（空結果的區塊一直佔位）、手機麵包屑三層都被截斷、通知在手機上疊太多、登入失敗頁有兩個圖示、倒回通知寫成「已倒回剛剛」、抽屜背景是全黑、手機上只有目前那一列有「⋯」。

沒修、留給搬進 `web/` 時處理的：

- **樹列裡的按鈕對螢幕閱讀器隱藏。** 「+」「⋯」和拖拉把手放在 `treeitem` 裡面，巢狀的互動元素不合 ARIA，所以標了 `aria-hidden`。鍵盤使用者用 ContextMenu 鍵、Shift+F10、F2 和 Delete 拿到同樣的動作，但手機上開 VoiceOver 的人碰不到「⋯」。要嘛讓長按開選單，要嘛把列改成 `grid`。
- **拖到父節點和第一個子節點之間會自動變成子節點。** 這是 `createTreeReorder` 的規則（不能比下一列淺，否則下一列會換父節點）。規則合理，但第一次用的人可能意外。
- **手機每一列都有「⋯」和把手，看起來有點擠。**
- **時光機裡手動還原點的摘要「手動建立」和左邊的「手動」標籤重複。**
- **主程式 196 KB（gzip）沒有拆分。** 時光機、命令面板和登入頁都可以延後載入。

## 搬進 `web/` 和接上真的 API

- **只換 transport。** 畫面元件只呼叫 `api.call(動作名, 輸入)`（`src/api/client.ts`），從不碰假資料。設 `VITE_AINA_API=http` 就改成 `POST /api/action`，送 `{ action, input }`，期待 `{ ok: true, output }` 或 `{ ok: false, error: { code, message, current? } }`。後端的實際路由和錯誤格式要對到 `server/src/adapters/` 的 HTTP 轉接器，差異在 `client.ts` 的 `httpTransport` 一處調整。
- **動作名稱要對到後端的 registry。** 原型用的名稱（`node.create`、`node.move`、`project.rewind`、`restorePoint.create` 等）列在 `src/api/actions.ts` 的 `Actions` 型別，是暫定的。搬的時候以 `server/src/registry.ts` 為準改名，型別最好直接從後端的 schema 產生。
- **寫入要帶版本。** 每個寫入送出該節點的 `rev`，衝突時後端要回 `conflict` 並附上最新的節點（`current`），前端用它換掉樂觀更新的內容並說明是誰改的。這和底座的 `basis` 對得上，但欄位名稱要跟後端的 `BasisSchema` 統一。
- **倒回會給所有節點新的 `rev`。** 前端倒回後整批換掉節點，所以舊的 `rev` 一定會衝突，這是對的。
- **權限錯誤一律是 `not_found`。** 原型的假資料層對已封存專案回 `forbidden`，後端的規則是沒有權限一律回 `not_found`，`state/feedback.ts` 要跟著改。
- **介面文字已經集中在 `src/i18n/zh-TW.ts`。** 後端的 `core/text.ts` 也是台灣繁體中文，兩邊不共用，前端只放介面文字。
- **假資料層留著當開發和測試用。** `window.__ainaFake` 可以模擬失敗和衝突，`scripts/verify.ts` 依賴它。接上真 API 後，驗證腳本要改成對一個測試用的伺服器跑，故障注入改用後端的測試工具。

# 15-6 試算表元件：Univer 開源版、公式引擎與 xlsx 套件

> 由[決定 86](86-no-spreadsheet.md)取代：試算表和 Univer 都拿掉了。讀寫 xlsx 還是用 ExcelJS。下面只是紀錄。

日期：2026-12-21

## 決定

**採用 Univer 開源版，但有缺口。** 前端編輯器和伺服器端公式計算都用 Univer 1.6.3 的 Apache-2.0 套件，不裝任何 `@univerjs-pro/*`。xlsx 讀寫用 ExcelJS 4.4.0，外加一層讀檔前的修補。手機一律掛 Univer 的行動版介面外掛，不用桌面版介面縮小。

規格第 4 節列的必要功能，開源版全部都有，而且這次都實際操作過。缺口集中在三處：xlsx 讀寫要自己做（這是商業版功能）、ExcelJS 讀非 Excel 產生的檔案有幾個 bug 要先修、手機要換外掛。三處的補法都寫在下面，而且都已經在實驗裡做出來並驗證過。

不需要比較替代元件。

兩張證據截圖留在 repo：手機寬度下捲動後凍結的日期列和時間欄仍在（`assets/15-6-mobile-frozen.png`），貼上後合併、底色和格內換行都保留（`assets/15-6-paste-merged.png`）。

**儲存模型另案決定。** 第 6 節的資料表草稿把格子綁在整數的列欄位置上。底座設計（`04-foundation-design.md`）則讓格子綁穩定的列欄編號。實測結果在 `15-9-sheet-storage-model.md`：採用穩定的列欄編號。第 6 節的資料表草稿作廢，以 15-9 為準。第 6 節關於 mutation 的觀察仍然有效。

## 測試的版本

| 套件 | 版本 | 授權 |
|---|---|---|
| `@univerjs/core`、`sheets`、`engine-formula`、`sheets-formula`、`sheets-ui`、`ui`、`sheets-data-validation`、`sheets-note`、`presets`、`preset-sheets-core`、`preset-sheets-data-validation`、`preset-sheets-note` 等 28 個 | 1.6.3（2026-12-16 發布） | Apache-2.0 |
| `@univerjs/icons`、`@univerjs/icons-svg` | 同上相依 | MIT |
| `exceljs` | 4.4.0 | MIT |
| `xlsx`（SheetJS CE，npm 上的版本） | 0.18.5 | Apache-2.0 |
| `playwright` / Chromium headless shell | 1.66.1 / 161.0.8219.4 | Apache-2.0 |
| Bun | 1.4.4 | |
| openpyxl（只當獨立的檢查工具，`uvx` 執行） | 3.1.5 | MIT |

`node_modules` 裡沒有 `@univerjs-pro`。逐一讀過每個 `@univerjs/*` 的 `package.json`，只有上表列的兩種授權。

實驗程式在 `experiments/univer-eval/`，`bun install && bun run all` 會重跑全部。輸出放在 `experiments/univer-eval/out/`，不進 git。

## 1. 開源版功能

確認方式分兩種。「瀏覽器操作」是 Playwright 在 headless Chromium 用真的滑鼠和鍵盤操作，再用 facade API 讀回結果（`src/browser-eval.ts`，結果在 `out/browser-report.json`）。「讀回」是載入匯入的活頁簿後，用 facade API 讀出來比對。

| 功能 | 結果 | 怎麼確認 |
|---|---|---|
| 合併儲存格 | 開源版有 | 讀回 6 個合併範圍全部正確；貼上時建立新合併（`sheet.mutation.add-worksheet-merge`） |
| 底色、文字顏色 | 開源版有 | 讀回 `B4` 底色 `#CFE2F3`，截圖顏色正確 |
| 框線 | 開源版有 | 截圖看得到；xlsx 來回 27 格框線全保留 |
| 對齊 | 開源版有 | 讀回 `center` / `middle` |
| 自動換行 | 開源版有 | 讀回 `wrap: true`，截圖三行文字在合併格內置中 |
| 欄寬列高 | 開源版有 | 讀回欄寬 131px、列高 32px |
| 儲存格備註 | 開源版有（`@univerjs/sheets-note`） | 讀回 `C10` 的備註；截圖右上角有備註標記。滑過去跳出的視窗沒有自動測 |
| 核取方塊 | 開源版有（資料驗證的 checkbox） | 瀏覽器操作：點 `清單!B4` 的方框，值從 0 變 1 |
| 下拉選單 | 開源版有（資料驗證的 list） | 瀏覽器操作：雙擊 `清單!C3`，選項出現，點「餐飲」後值變成「餐飲」 |
| 多個工作表 | 開源版有 | 讀回兩個工作表；跨表公式 `SUMIF(清單!...)` 算得出來 |
| 凍結列和欄 | 開源版有 | 讀回 `xSplit 1, ySplit 1`；捲動後截圖第 1 列和 A 欄還在 |
| 複製貼上 | 開源版有 | 瀏覽器操作：`Ctrl/Cmd+C` 後剪貼簿有 `text/html`（含 `rowspan`、底色、`<br>`），`Ctrl/Cmd+V` 到別處後合併、底色、換行都在 |
| 拖拉填滿 | 開源版有 | 瀏覽器操作：選 `I2:I3`（1、2），拖填滿把手到 `I6`，得到 1 到 5 |
| 公式 | 開源版有 | 瀏覽器操作：在 `H2` 打 `=SUM(F2:F3)` 按 Enter，得到 38000 |

商業版才有的是 xlsx 匯入匯出（exchange）、列印、多人協作、編輯紀錄檢視、圖表、樞紐分析、走勢圖、圖形、Univer 自己的 MCP（`@univerjs-pro/sheets-mcp`）以及 Rust 公式引擎。這些 Aina 都不需要，或自己做（xlsx 用 ExcelJS，協作和紀錄是 Aina 自己的資料層，MCP 是 Aina 自己的工具）。

## 2. 從 Google 試算表和 Excel 貼上

在 headless Chromium 授權剪貼簿後，用 `navigator.clipboard.write` 放入 `text/html` 和 `text/plain`，選取目標格按 `ControlOrMeta+V`。這走的是 Univer 真正的貼上路徑（`sheet.command.paste-by-short-key`），不是呼叫 API。

| 來源 | 合併 | 底色 | 儲存格內換行 | 備註 |
|---|---|---|---|---|
| Google 試算表格式（`<google-sheets-html-origin>`、`rowspan="3"`、inline `background-color`、`<br>`） | 保留，`G4:G6` | 保留，`rgb(244,204,204)` | 保留，存成 3 個段落 | 文字顏色、置中也在。自動換行沒有打開，因為測試 HTML 沒寫 `white-space` |
| Excel 格式（`<style>` 裡的 `.xl65` class、`rowspan=2`、`<br style='mso-data-placement:same-cell'>`） | 保留，`I4:I5` | 保留，從 class 讀到 `#CFE2F3` | 保留 | 自動換行有打開 |

截圖：`out/shots/paste-google.png`、`out/shots/paste-excel.png`。

**限制。** 測試用的 HTML 是照兩個軟體剪貼簿格式手寫的，不是從真的 Google 試算表和 Excel 複製出來的。M2 驗收前要用真的瀏覽器，從真的 Google 試算表複製一次。

**之後補上的（正式伺服器有 CSP）。** 這個實驗的頁面沒有 CSP，所以上面都通過。放到正式伺服器後，剪貼簿的 HTML 只要帶 `<style>` 就整個貼不上，Excel、Google 試算表、LibreOffice 和 Numbers 都帶。原因和做法在 `docs/architecture/foundation/rationale.md` 的「貼進試算表的 HTML 先改寫」。現在由 `web/scripts/verify-sheet-paste.ts` 用五種格式的樣本（一樣是手寫的）守著。留下來的限制：

- 公式不會過來，貼上的是算好的值。Excel、LibreOffice 和 Numbers 的 HTML 沒有公式；Google 有，沒有轉換。從一張 Aina 試算表貼到另一張，公式會留著。
- Excel 的 HTML 只有顯示的文字。`2027/1/3` 會變回日期，「1月3日」這種看不出年份的留成文字。Google 和 LibreOffice 有寫原始數字，不受影響。
- 從選單貼上時，瀏覽器會先改寫 HTML，Excel 專有的標記會不見：蓋過隔壁空格的長文字會變成合併。用鍵盤貼上沒有這個問題。

反方向也測了：`FRange.generateHTML()` 產生的 HTML 開頭是 `<google-sheets-html-origin>`，有 `rowspan`、底色和 `<br>`。貼回 Google 試算表的效果沒有驗證。

## 3. 手機

用 Playwright 的 iPhone 13 模擬（390×664、觸控、手機 UA）。觸控捲動用 CDP 的 `Input.synthesizeScrollGesture`，點擊用 `Input.synthesizeTapGesture`，兩者都走 Chrome 真正的手勢處理流程。

| | 桌面版介面（`UniverSheetsCorePreset` 預設） | 行動版介面（`UniverMobileUIPlugin` + `UniverSheetsMobileUIPlugin`） |
|---|---|---|
| 看得到內容 | 可以，但工具列擠滿畫面 | 可以 |
| 手指滑動捲動 | **不行**，只能用滾輪 | 可以 |
| 捲動時凍結的日期列和時間欄 | 用滾輪捲時還在（看截圖） | 還在。垂直捲動前後，日期列區域的像素完全相同；水平捲動前後，時間欄區域的像素完全相同 |
| 改一格 | **不行**，點兩下不會進入編輯 | 可以。點一下選取 `C6`，點兩下進入編輯，輸入「手機輸入」按 Enter 後值寫入 |

行動版外掛在開源套件裡，但 `UniverSheetsCorePreset` 沒有選項可以打開它。`web/main.ts` 示範怎麼在 preset 裡把兩個 UI 外掛換掉，大約 5 行。

截圖：`out/shots/mobile-workbench-initial.png`、`mobile-workbench-after-vertical-scroll.png`、`mobile-workbench-after-horizontal-scroll.png`、`mobile-workbench-editing.png`；桌面版介面的對照組是 `out/shots/desktop-workbench-*.png`。

**限制。** 這是 Chromium 模擬，不是真的 iPhone Safari。中文輸入法選字時按 Enter 也沒測。這兩項要在 M2 用真機確認。

## 4. 在 Bun 裡無畫面執行

**可以。** 只註冊 `UniverFormulaEnginePlugin`、`UniverSheetsPlugin`、`UniverSheetsFormulaPlugin`、資料驗證和備註外掛（`src/headless.ts`），不載入任何 UI 或繪圖套件，在 Bun 1.4.4 直接執行。一定要用 `mergeLocales` 給語系，不給的話寫入時會丟 `LocaleService` 錯誤。

測試檔載入後全部重算（`src/roundtrip.ts`，結果在 `out/headless-report.json`、`out/recalc-vs-file.json`）：

- 17 個公式裡有 16 個的重算結果和檔案原值相同，包括 `SUMIF` 跨表、`COUNTIF`、`ROUND(AVERAGE())`、`TEXTJOIN`、`XLOOKUP`、`NETWORKDAYS`。
- 唯一不同的是 `清單!F11`。這格是故意寫錯原值的（`=F9*2` 的原值寫成 1），比對正確抓出來。
- 模擬 Agent 寫入 `清單!F3`：15000 改成 20000。`getRangeDependents` 列出直接依賴它的 13 個公式，重算後實際變動的 5 格（`F9`、`F10`、`F11`、`F13`、`行程!C22`）都正確。其中 `F11` 是間接依賴，引擎有算到，但不在 `getRangeDependents` 回傳的清單裡。
- 耗時（M 系列 Mac，單次量測）：建立活頁簿 17 到 24 ms，全部重算 27 到 30 ms，寫一格並重算 14 ms。這是 2 個工作表、約 140 格的小檔案，大檔的表現沒有量。

不支援的函式（`out/unsupported-formulas.json`）：`GOOGLEFINANCE`、`IMPORTRANGE`、`SPARKLINE`、`ARRAYFORMULA` 會回傳 `#NAME?`；`LAMBDA`、`LET`、`REGEXMATCH`、`FILTER` 有支援。匯入時把「重算結果是 `#NAME?`、原值不是錯誤」的格子當成不支援，保留原值並標示，就符合規格。

因為 Univer 本身可行，沒有實測替代的公式引擎。供日後參考：

| 引擎 | 授權 | 說明 |
|---|---|---|
| HyperFormula | GPLv3 或商業授權 | 有依賴圖，功能完整；閉源使用要付費 |
| `@formulajs/formulajs` | MIT | 只有函式庫，沒有解析器和依賴圖 |
| `fast-formula-parser` | MIT | 有解析器和函式，沒有依賴圖 |

## 5. xlsx 來回

測試檔 `experiments/univer-eval/fixtures/trip.xlsx` 由 `src/make-fixture.ts` 用 ExcelJS 產生：10 天行程，橫軸日期（`m/d` 格式的真日期）、縱軸 06:00 到 23:00；合併的去程和回程航班色塊、三段跨日的飯店合併、JR Pass 跨 7 天合併；備註、超連結、混合粗體和斜體紅字的多行文字；核取方塊和下拉選單；17 個公式（含跨表）；兩個工作表；兩個工作表都有凍結窗格；前導 0 的電話和郵遞區號、日期欄。

讀進中間格式（`src/model.ts`，就是第 6 節的資料表形狀）再寫出。比對不用 ExcelJS 自己，改用 openpyxl 這個獨立的讀取器把原檔和輸出逐格倒出來（`tools/inspect_xlsx.py`、`tools/diff_inspect.py`），避免同一套件讀寫互相掩蓋錯誤。

| 項目 | ExcelJS → 中間格式 → ExcelJS | 再經過 Univer（載入、Agent 改一格、存回）| SheetJS CE 0.18.5 讀再寫 |
|---|---|---|---|
| 兩個工作表 | 保留 | 保留 | 保留 |
| 合併（6 個） | 保留 | 保留 | 保留 |
| 凍結窗格 | 保留 | 保留 | **掉了** |
| 欄寬、列高 | 保留 | 保留 | 保留 |
| 值和型態（135 格） | 保留 | 保留（只有 Agent 改的那格不同，符合預期） | 21 格型態改變 |
| 前導 0（`0225463000`、`007`） | 保留為文字 | 保留為文字 | 保留 |
| 日期 | 保留 | 保留 | 保留 |
| 數字格式（38 格） | 保留 | 保留，Univer 另外替 `XLOOKUP` 結果帶上 `#,##0` | 保留 |
| 公式和快取值 | 保留 | 保留，快取值換成重算結果 | 保留 |
| 底色、文字顏色、粗體 | 保留 | 保留 | **全掉** |
| 框線、對齊、換行 | 保留 | 保留 | **全掉** |
| 備註 | 保留 | 保留 | 保留 |
| 超連結 | 保留 | 保留 | 保留 |
| 格內混合格式文字 | 保留 | 保留 | **掉了** |
| 核取方塊、下拉選單 | 保留 | 保留 | **全掉** |

證據：`out/roundtrip-direct.diff.json`、`out/roundtrip-univer.diff.json`、`out/roundtrip-sheetjs.diff.json`。SheetJS CE 不寫樣式，不適合當主力。npm 上的 `xlsx` 停在 0.18.5，新版只放在 cdn.sheetjs.com，這也是不用它的原因之一。

### ExcelJS 的坑和補法

這些都在實驗裡重現並修好了（`src/xlsx-exceljs.ts`）：

1. **公式快取值是 0 時讀不到。** `cell.value.result` 沒有這個欄位，要改讀 `cell.result`。不修的話，匯入比對會誤報。
2. **讀 openpyxl 產生的檔案會當掉。** 第二份測試檔 `fixtures/excel-like.xlsx` 用 openpyxl 寫，`.rels` 裡是絕對路徑，備註放在 `xl/comments/comment1.xml`。ExcelJS 用固定檔名找備註，不跟著 `.rels` 走，直接丟 `TypeError`。補法：讀檔前用 JSZip 把備註和 VML 改成 ExcelJS 預期的檔名。
3. **純文字備註讀出來是空字串。** ExcelJS 只讀 `<r><t>` 格式的文字。補法：讀檔前把 `<text><t>` 包成 `<text><r><t>`。
4. **主題色沒有解析。** Excel 常用主題色加明暗（例如「accent2 淡 40%」），ExcelJS 只給 `{theme, tint}`。補法：從 `xl/theme/theme1.xml` 讀色盤並套 tint。算出 `D99694`、`E46C0A`，和 Excel 在 Office 2007 主題下的值相同。
5. **列在「沒帶過來的東西」裡。** 索引色（indexed color）、條件式格式、圖片、無法辨識的資料驗證、疑似民國年日期，都會列進匯入報告（`out/dropped-on-import.json` 的格式）。

Google 試算表匯出的核取方塊，在 xlsx 裡是 `TRUE/FALSE` 布林值加上 `"TRUE,FALSE"` 清單驗證。這是推論，沒有用真的 Google 匯出檔確認。匯入程式依這個規則轉成核取方塊。

**限制。** 沒有拿到真的 Google 試算表匯出檔，也沒有用真的 Excel 開過輸出檔。openpyxl 只是另一個讀取器，不等於 Excel。M2 驗收時要用真檔。

## 6. 儲存模型

### Univer 的資料長什麼樣

`IWorkbookData` 本來就是稀疏的：`cellData[row][col]` 只存有內容的格子，樣式以 id 指到 `styles` 表，合併在 `mergeData`，欄寬列高在 `columnData` / `rowData`，凍結在 `freeze`。備註和資料驗證不在工作表裡，在 `resources` 陣列，以外掛名稱分開（`SHEET_NOTE_PLUGIN`、`SHEET_DATA_VALIDATION_PLUGIN`），內容是 JSON 字串。完整範例在 `out/univer-snapshot.json`。

這個形狀可以直接拆成「一格一筆」加附屬表，反向組回快照給前端載入。`src/model.ts` 是拆開後的形狀，`src/univer-map.ts` 是雙向轉換，第 5 節的來回測試證明轉換不掉資料。

### 前端的編輯怎麼變成格子層級的操作

**監聽 mutation，不要監聽 command。** Univer 的 command 是使用者意圖（例如「貼上」），一個 command 會產生多個 mutation。mutation 是實際改資料的最小單位，也是 Univer 自己做協作時傳送的東西，可以序列化和重播。

用 `ICommandService.onCommandExecuted` 過濾 `CommandType.MUTATION`，再用一張對照表把每種 mutation 轉成格子操作（`src/mutation-ops.ts`，輸出 `out/mutation-ops.json`）。實測得到這些事實：

- `sheet.mutation.set-range-values` 帶的是**局部修改**，不是整格內容。改底色時只送 `{s: {bg}}`；清掉欄位時送 `null`。後端要做合併，不能整格覆寫。
- 插入一列時，Univer 先送 `sheet.mutation.insert-row`，再送幾個 `set-range-values` 把受影響公式的參照改掉（`=B2` 變成 `=B3`）。這些 mutation 的 `trigger` 都是同一個 command，可以包成同一個交易。
- 公式重算的結果也會變成一個 `set-range-values`，但**沒有 `trigger`**。後端靠這點分辨「人或 Agent 改的」和「公式算出來的」。後者不算進修改紀錄的作者，也不能撤銷。
- 備註是 `sheet.mutation.update-note`，資料驗證是 `data-validation.mutation.addRule`，不是 `sheet.` 開頭，過濾時不能只看前綴。
- 對照表沒有的 mutation 一律退回，請前端重新載入，不能默默略過。

一次使用者動作（同一個 `trigger` 的連續 mutation）送一個批次給後端，後端在一個 SQLite 交易裡寫入格子和修改紀錄，再把 mutation 廣播給其他畫面。

### 資料表草稿

```sql
CREATE TABLE sheet (
  id TEXT PRIMARY KEY,
  workbook_id TEXT NOT NULL,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  freeze_rows INTEGER NOT NULL DEFAULT 0,
  freeze_cols INTEGER NOT NULL DEFAULT 0,
  -- 插入或刪除列、欄時加 1。帶舊值的寫入一律退回。
  struct_rev INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sheet_style (
  id TEXT PRIMARY KEY,          -- 樣式內容的雜湊，同樣式只存一份
  json TEXT NOT NULL            -- 底色、字色、粗斜體、對齊、換行、數字格式、框線
);

CREATE TABLE sheet_cell (
  sheet_id TEXT NOT NULL REFERENCES sheet(id),
  row INTEGER NOT NULL,
  col INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('text', 'number', 'bool', 'error')),
  value ANY,                    -- 公式格存最後一次算出的值
  formula TEXT,                 -- 不含開頭的 '='
  force_text INTEGER NOT NULL DEFAULT 0,  -- 前導 0、電話號碼
  style_id TEXT REFERENCES sheet_style(id),
  rich_json TEXT,               -- 格內混合格式和連結，對應 Univer 的 p
  rev INTEGER NOT NULL,         -- 這一格的版本，衝突檢查用
  PRIMARY KEY (sheet_id, row, col)
) WITHOUT ROWID, STRICT;

CREATE TABLE sheet_merge (
  sheet_id TEXT NOT NULL REFERENCES sheet(id),
  r1 INTEGER NOT NULL, c1 INTEGER NOT NULL, r2 INTEGER NOT NULL, c2 INTEGER NOT NULL,
  PRIMARY KEY (sheet_id, r1, c1)
);

CREATE TABLE sheet_dim (
  sheet_id TEXT NOT NULL REFERENCES sheet(id),
  axis TEXT NOT NULL CHECK (axis IN ('row', 'col')),
  idx INTEGER NOT NULL,
  size_px INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (sheet_id, axis, idx)
);

CREATE TABLE sheet_note (
  sheet_id TEXT NOT NULL REFERENCES sheet(id),
  row INTEGER NOT NULL, col INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (sheet_id, row, col)
);

CREATE TABLE sheet_validation (
  id TEXT PRIMARY KEY,
  sheet_id TEXT NOT NULL REFERENCES sheet(id),
  r1 INTEGER NOT NULL, c1 INTEGER NOT NULL, r2 INTEGER NOT NULL, c2 INTEGER NOT NULL,
  rule_json TEXT NOT NULL       -- {"kind":"checkbox"} 或 {"kind":"list","values":[...]}
);

-- 逐格紀錄。一組 change_set 對應一次動作或一個 Agent 任務，撤銷以 change_set 為單位。
CREATE TABLE sheet_change (
  id INTEGER PRIMARY KEY,
  change_set_id TEXT NOT NULL,
  sheet_id TEXT NOT NULL,
  op TEXT NOT NULL,             -- cell.set、merge.add、rows.insert ...
  row INTEGER, col INTEGER,
  before_json TEXT, after_json TEXT,
  actor_user_id TEXT NOT NULL, agent_id TEXT, reason TEXT,
  created_at INTEGER NOT NULL
);
```

插入或刪除列時，在同一個交易裡平移 `sheet_cell`、`sheet_merge`、`sheet_dim`、`sheet_note`、`sheet_validation` 的位置，並把 `sheet.struct_rev` 加 1。平移主鍵時，SQLite 的 `UPDATE ... SET row = row + n` 可能撞到主鍵唯一性，先把受影響的列改成負數，再翻回正確位置。Agent 寫入時帶上讀取時的 `struct_rev` 和每格的 `rev`：`struct_rev` 不同就整批退回（規格的「人插入一列後，Agent 用舊位置寫入會被退回」），只有 `rev` 不同就退回那幾格。

伺服器端以 `sheet_*` 表為準。Agent 透過 MCP 寫入時，伺服器把資料組成 Univer 快照載入無畫面的 Univer，套用修改，重算公式，再把變動的格子寫回 SQLite。前端收到的是同樣的 mutation。

## 7. `screenshot_sheet` 截圖

**可行。** 做法是不直接截編輯畫面，因為 `FRange.getCellRect()` 回傳的座標沒有算捲動位置，捲動後截圖會錯位（實測過）。改成伺服器把指定範圍裁成一個只有這個範圍、從 A1 開始、沒有凍結的小快照（`src/crop.ts`），用無畫面 Chromium 開一個關掉工具列、公式列、頁尾、欄列標頭和選取框的頁面，載入小快照，截整張工作表。

耗時（`deviceScaleFactor: 2`，單次量測，`out/browser-report.json` 的 `screenshot.range`）：

- 冷啟動（新的 browser context、載入頁面和 12 MB 的 Univer bundle、截第一張）：約 0.74 秒。不含啟動 Chromium 本身。
- 熱路徑（同一個頁面換一個範圍）：每張 145 到 162 ms，PNG 37 到 138 KB。

所以伺服器應該常駐一個 Chromium 分頁，用熱路徑截圖。

截圖：`out/shots/range-行程-A1-F22.png`、`range-行程-F1-K22.png`、`range-清單-A1-G14.png`、`range-行程-A1-K22.png`。

限制：只有一部分落在範圍內的合併格，主格在範圍外時文字不會出現。公式換成快取值，因為小快照讀不到範圍外的格子。

## 8. 缺口和補法

| 缺口 | 補法 | 狀態 |
|---|---|---|
| xlsx 匯入匯出是商業版 | ExcelJS 讀寫，中間格式對應 Univer 快照 | 已實作並來回驗證 |
| ExcelJS 讀非 Excel 產生的檔案會當掉或掉資料 | 讀檔前修補 zip（備註檔名、純文字備註、主題色） | 已實作，用 openpyxl 產生的檔案驗證 |
| Preset 沒有手機模式 | 自己把兩個 UI 外掛換成 Mobile 版 | 已實作，模擬器驗證 |
| 協作是商業版 | 不用 Univer 的協作，自己轉 mutation 成格子操作 | 對照表有 11 種 mutation。其中 6 種實際觸發過；刪除合併、刪除列、插入欄、刪除欄、列高這 5 種的 id 在原始碼裡確認存在，參數形狀沒有實測。其餘 mutation 要在 M2 補齊 |
| `getRangeDependents` 只回直接依賴 | 不靠它決定要重算什麼。寫入後讓引擎自己重算，再比對前後值 | 已驗證 |
| Google 專屬函式（`GOOGLEFINANCE` 等）回 `#NAME?` | 匯入時保留原值並標示 | 規則已驗證 |
| bundle 很大 | 前端 `main.js` 壓縮前 12.1 MB、gzip 後 2.9 MB、brotli 後 2.1 MB。試算表頁面要延遲載入 | 未處理 |
| 文字型的「06:00」會出現綠色三角形（數字存成文字的提示） | preset 有 `disableTextFormatMark` 選項 | 未處理 |

## 沒有驗證的部分

- 真的 Google 試算表複製貼上、真的 Google 試算表匯出的 xlsx、用真的 Excel 打開輸出檔：**INCONCLUSIVE**，測試資料是照格式手做的。
- 真的 iPhone Safari 和中文輸入法：**INCONCLUSIVE**，只有 Chromium 模擬。
- 備註滑過去跳出的視窗、深色模式：沒有測。
- 大型活頁簿（例如 5 萬格）的載入、重算和截圖時間：沒有量。
- 實驗程式沒有跑 TypeScript 型別檢查，只用 Bun 執行。

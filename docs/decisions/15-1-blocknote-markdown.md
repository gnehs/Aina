# 15.1 BlockNote 與 Markdown 來回轉換

日期：2026-12-21

## 決定

文件編輯器採用 BlockNote，但縮減區塊種類，並加上三樣自己的東西：

1. 一份 Aina schema（`experiments/blocknote-roundtrip/src/schema.ts`），只留 Markdown 表達得了的區塊和樣式，再加一個嵌入區塊。
2. 一層自己的結構序列化（`src/markdown.ts`）。清單的巢狀和編號由這層處理，每個區塊自己的內容才交給 BlockNote 的 `blocksToMarkdownLossy`。
3. 寫入前的檢查（`src/docStore.ts` 的 `assertMarkdownExpressible`），擋下 Markdown 存不下的形狀。

文件**以 BlockNote JSON 為準，Markdown 是衍生的**。每個頂層區塊存成一筆，帶 block id 和版本號。Agent 讀到的 Markdown 由 JSON 產生，Agent 的「把這段換成那段」由伺服器對應回區塊再改。

不需要換編輯器，所以沒有比較 Tiptap、Milkdown、Lexical。

## 測試過的版本

| 套件 | 版本 | 授權 |
|---|---|---|
| `@blocknote/core` | 0.58.0 | MPL-2.0 |
| `@blocknote/react` | 0.58.0 | MPL-2.0 |
| `@blocknote/mantine` | 0.58.0 | MPL-2.0 |
| `@blocknote/server-util` | 0.58.0 | MPL-2.0 |
| `@mantine/core`、`@mantine/hooks` | 9.9.1 | MIT |
| `yjs`、`y-prosemirror`、`y-protocols`（core 的 peer） | 13.6.33 等 | MIT |
| `playwright`（只在實驗裡用） | 1.66.1，Chromium revision 1260 | Apache-2.0 |
| Bun | 1.4.4 | |

掃過 `node_modules` 第一層每個套件的 `license` 欄位，除了上面 4 個 MPL-2.0，其他都是 MIT、Apache-2.0、BSD、ISC 這類寬鬆授權。

## 怎麼重跑

```sh
cd experiments/blocknote-roundtrip
bun install
bun test           # 101 個測試，不開瀏覽器
bun run browser    # Playwright headless：瀏覽器和伺服器輸出比對、輸入法、選單
bun run bench      # 伺服器端轉換速度
```

結果存在 `experiments/blocknote-roundtrip/results/`：`junit.xml`（每個測試）、`browser.json`、`bench.txt`、`formatting-toolbar.png`。

## 1. 來回轉換

測試在 `test/roundtrip.test.ts`，案例在 `src/cases.ts`。每個案例走 Markdown → blocks → Markdown → blocks，檢查兩次的 blocks（去掉 id）相同、兩次的 Markdown 相同，並把第一次的 Markdown 和原文比對。

**穩定，而且內容完全保留：**

- 標題 1 到 6 級。
- 無序、有序清單，含三層巢狀；有序清單的起始號碼（`3.`）。
- 待辦，含勾選狀態和巢狀待辦；清單裡混待辦。
- 程式碼，含語言；程式碼裡有 ``` 時自動改用更長的圍欄。
- 圖片的網址和 alt。
- 表格，含行內粗體和連結、格子裡的 `|`、格子裡的換行（輸出成 `<br>`）。
- 引言、連結、粗體、斜體、刪除線、行內程式碼、粗斜體、連結裡的粗體。
- 段落內換行（輸出成 `\` 加換行）。
- 中日文混排、全形標點、emoji。粗體結尾是全形標點、後面緊接中文（`這是**「引號」**後面`）也正確，BlockNote 0.58 的解析器在這裡比 CommonMark 寬鬆。
- 看起來像語法的純文字（`# 不是標題`、`1. 不是清單`、`<b>`、`2*3*4`、`a_b_c`）會被跳脫，回來還是純文字。

**第一次轉換會改寫法，但內容不變，之後就固定：** `-` 變 `*`、`---` 變 `***`、`  ` 換行變 `\` 換行、沒有語言的程式碼補上 `text`、表格補空白對齊、`<https://…>` 變裸網址、多餘的空行和不必要的跳脫拿掉。Agent 第一次讀到的就是改寫後的版本，所以不影響「把這段換成那段」。

**會掉的東西：**

| 情況 | 掉了什麼 | 處理 |
|---|---|---|
| 表格欄的對齊（`:-:`、`--:`） | 全部變靠左 | 接受。要支援得自己寫表格序列化 |
| 圖片的 title（`![a](u "夜景")`） | title 不見，說明文字是空的 | 說明文字改用 `<figure>…<figcaption>` 存，來回穩定 |
| 多段的引言 | 合成一個引言區塊，段落變成換行 | 接受，看起來幾乎一樣 |
| 引言裡的清單 | 變成引言裡的純文字 | 接受，或之後在 schema 裡禁止 |
| HTML 實體（`&amp;`） | 不解碼，變成字面上的 `&amp;` | 告訴 Agent 不要用實體 |
| 不在白名單的連結網址（例如 `aina://`、`javascript:`） | 連結被拿掉，只剩文字，**沒有任何警告** | Aina 自己設 `links.isValidLink`，見第 3 項 |
| 只有勾選框沒有文字的待辦 | BlockNote 輸出 `* [ ]`，讀回來變成文字是 `[ ]` 的項目 | Aina 序列化補一個空白，已修好 |
| 清單項目底下的段落或程式碼 | BlockNote 的輸出把它們拉到外層，有序清單後半段重新從 1 編號 | **Aina 序列化自己縮排，已修好**。這是要自己做序列化的主要原因 |

最後一列的證據是 `test/roundtrip.test.ts` 的「BlockNote's own blocksToMarkdownLossy un-nests them and renumbers the list」：`1. 步驟` 底下有程式碼時，BlockNote 輸出 `1. 步驟 … 1. 下一步`，讀回來變成 3 個區塊。

**BlockNote 有、Markdown 表達不了的**（`test/unsupported.test.ts`，案例在 `src/blockCases.ts`，用 BlockNote 預設 schema 從 blocks 出發轉一圈）：

- 會掉：文字顏色、文字底色、整段顏色、整段底色、置中和靠右、底線、toggle 清單（變成一般清單）、可摺疊標題（變成一般標題，子區塊被拉出來）、段落和引言底下的子區塊、圖片寬度、檔案區塊（變成連結）、表格的合併儲存格、格子顏色、標題欄、欄寬、段落開頭的空白、空段落、粗體結尾的空白（移到粗體外）。
- 保留，但 Markdown 裡是 HTML：圖片說明文字（`<figure>`）、影片（`<video>`）、音訊（`<audio>`）。

所以 Aina schema 關掉這些：

- 區塊：`toggleListItem`、`video`、`audio`、`file`，標題設 `allowToggleHeadings: false`。
- 樣式：`underline`、`textColor`、`backgroundColor`。
- 區塊上的 `textColor`、`backgroundColor`、`textAlignment` 屬性在預設區塊裡拿不掉，改成寫入時檢查必須是預設值。
- 非清單區塊不能有子區塊；表格不能合併、上色、對齊、設欄寬、設標題欄；圖片不能設寬度。也是寫入時檢查（`test/docStore.test.ts` 的「writes of shapes Markdown cannot express are refused」）。

瀏覽器裡確認過（`results/browser.json`）：用 Aina schema 時，`/` 選單只剩標題 1 到 6、引言、三種清單、段落、程式碼、分隔線、表格、圖片和 emoji；格式工具列已經沒有底線和顏色，但**還有靠左、置中、靠右和縮排按鈕**。正式版要換掉格式工具列，並讓 Tab 只能在清單裡縮排。圖片選單寫著「Resizable」，也要關掉調整大小。

## 2. 伺服器端

可以，在 Bun 1.4.4 裡不開瀏覽器就能轉換。用 `@blocknote/server-util` 的 `ServerBlockNoteEditor`，它內部用 jsdom。

注意兩件事：

- 要傳入 `getDocument()`（`@blocknote/server-util/dom`）產生的 document，否則會丟錯。整個程序只能用同一個 document：建立第二個 editor 時用另一個 document 會丟「conflicting DOM globals」。實驗把它放在 `src/dom.ts` 共用。
- core 0.58 需要另外安裝 `yjs`、`y-prosemirror`、`y-protocols`，不裝的話 import 就失敗。

同一份 Markdown 在瀏覽器和伺服器用 BlockNote 轉出來完全相同，27 個案例沒有差異（`results/browser.json` 的 `browserServerMarkdownMismatches: []`）。

速度（`results/bench.txt`，這台 M 系列 Mac 上跑一次，只當量級參考）：

| 區塊數 | 字數 | 解析 | `read_doc` | `edit_doc` |
|---|---|---|---|---|
| 60 | 1,480 | 40 ms | 26 ms | 20 ms |
| 600 | 14,891 | 67 ms | 85 ms | 62 ms |
| 1,500 | 37,391 | 165 ms | 165 ms | 149 ms |

逐區塊序列化和 BlockNote 一次輸出整份的時間差不多。`edit_doc` 每次都重算整份 Markdown，正式版可以把每個區塊的 Markdown 存起來，只算改到的區塊。

## 3. 嵌入區塊

語法是一行獨立的圖片語法，網址用 `aina:` 開頭：

```md
![預算表](aina://sheet/01JH8XQ2K7)
![景點](aina://database/01JH8XR0AB?view=calendar)
![花費圖](aina://dashboard/dash_42)
![記帳 app](aina://app/ledger)
```

- 種類只有 `sheet`、`database`、`dashboard`、`app`。`?view=` 選填，指定資料庫的檢視（例如月曆）。方括號裡是標題。
- 用圖片語法，是因為它本來就是「整行一個東西」，在 GitHub 之類的地方也只會顯示成一張壞掉的圖加標題，不會變成亂碼。
- 一般連結 `[預算表](aina://sheet/…)` 仍然是連結，不是嵌入。種類不對的（`aina://video/x`）仍然是圖片。

實作是 `src/schema.ts` 的 `embedBlock`：`parse` 只接受符合格式的 `aina:` 圖片，`runsBefore: ["image"]` 讓它先於圖片區塊判斷，`toExternalHTML` 輸出成 `<img>`，BlockNote 自己就會轉回同一行 Markdown。`test/embed.test.ts` 確認整份來回不變，四種屬性都保留。

BlockNote 預設的連結白名單會**默默拿掉** `aina:` 連結（同一個測試檔有證據）。型別說明叫人從 `@blocknote/core` import `isAllowedUri` 來擴充，但 0.58.0 實際上沒有匯出它，所以 Aina 自己寫白名單：`http:`、`https:`、`mailto:`、`tel:`、站內相對路徑、`#`，加上合格的嵌入網址。另外發現圖片網址不經過白名單，`![x](javascript:…)` 會原樣保留，顯示前要自己檢查。

## 4. 儲存格式

**比較：**

| | 以 Markdown 為準 | 以 BlockNote JSON 為準，Markdown 衍生 |
|---|---|---|
| 段落身分 | 沒有。每次解析 block id 都重新產生（`test/roundtrip.test.ts` 的「block ids are regenerated on every Markdown parse」）。只能用位置或內容雜湊猜，分不出「改了這段」和「刪掉再插入一段」 | 有。沒動到的區塊從不重新解析，id 不變 |
| 人正在編輯的段落 | 每次存檔都整份重新序列化，看不出人動了哪段 | 每個區塊有版本號，人存檔只更新那個區塊 |
| 修改紀錄的段落差異 | 要事後對兩份 Markdown 做 diff | 直接記改到的區塊的前後 Markdown |
| 編輯器載入 | 每次從 Markdown 重建，id、游標、之後的留言錨點都會換 | 直接載入，id 穩定，之後要上 Yjs 多人即時編輯也能接 |
| 風險 | Markdown 表達不了的東西一存就掉 | JSON 可能存了 Markdown 表達不了的東西，Agent 看到的和人看到的不一樣。用 schema 加寫入檢查擋掉 |

**建議以 BlockNote JSON 為準。** 原型是 `src/docStore.ts`：

- 文件是頂層區塊的陣列，每個區塊帶 `version`。正式版可以是 `data.db` 裡一個區塊一筆。
- `read()` 回傳 Markdown、文件版本，以及每個頂層區塊在 Markdown 裡的起訖位置。位置由自己的序列化順便算出來。
- `agentReplace(baseVersion, oldText, newText)`：`oldText` 必須剛好出現一次。找出碰到的區塊，任何一個的版本比 `baseVersion` 新就退回 `stale`，有人正在編輯就退回 `being_edited`。通過後只重新解析碰到的那幾個區塊，並把 id 接回去：內容沒變的區塊用原本的 id，其他依順序沿用。

`test/docStore.test.ts` 證明：

- 改一段之後，所有區塊的 id 都沒變，其他段的 Markdown 一字不差。
- 在一段前面插入新段落，原本那段的 id 跟著它，不會被新段落搶走。
- 人改了第一天那段之後，Agent 用舊版本改那段被退回 `stale`，即使 Agent 給的舊文字剛好還找得到。
- 同樣用舊版本，改另一段可以通過。這就是段落層級的衝突偵測，不會因為整份文件有人改過就全部退回。
- 人游標所在的段落，Agent 寫入被退回 `being_edited`。
- 找不到或出現多次都會退回，不會猜。

**段落身分能不能撐過來回轉換：** 純 Markdown 來回轉換不能，id 一定換。以 JSON 為準時，Agent 編輯只重新解析被改的區塊，id 由伺服器接回去，所以能保持。粒度是頂層區塊：改到巢狀清單的某一項，算改到整個頂層清單項目。

## 5. 授權

| 套件 | 授權 | Aina 需不需要 |
|---|---|---|
| `@blocknote/core`、`react`、`mantine`、`server-util`、`code-block` | MPL-2.0 | 需要。MPL 只要求改到這些套件本身的檔案時公開那些檔案 |
| `@blocknote/xl-docx-exporter` | GPL-3.0 OR PROPRIETARY | 不用 |
| `@blocknote/xl-pdf-exporter` | GPL-3.0 OR PROPRIETARY | 不用 |
| `@blocknote/xl-odt-exporter` | GPL-3.0 OR PROPRIETARY | 不用 |
| `@blocknote/xl-email-exporter` | GPL-3.0 OR PROPRIETARY | 不用 |
| `@blocknote/xl-multi-column` | GPL-3.0 OR PROPRIETARY | 不用，多欄 Markdown 本來就表達不了 |
| `@blocknote/xl-ai` | GPL-3.0 OR PROPRIETARY | 不用，Agent 走 MCP |

XL 套件的授權是用 `npm view` 查 0.58.0 得到的。

只用 MPL 的部分**夠編輯和來回轉換**。不夠的是第 4 節要求的「文件匯出成 `.docx`、`.pdf`」，這兩個 BlockNote 只有 GPL 或商業版。替代做法（**都還沒驗證**）：`.pdf` 用 M2 本來就有的無畫面 Chromium 列印 `blocksToFullHTML` 的結果；`.docx` 從 Markdown 或 blocks 自己用 `docx` 套件（MIT）產生。匯入 `.docx` 本來就不靠 BlockNote，可以用 mammoth 轉 HTML 再給 `tryParseHTMLToBlocks`。

## 6. 中文輸入法

用 Playwright headless Chromium 模擬，`browser/run.ts`：

- 用 CDP 的 `Input.imeSetComposition` 開始組字，組字中送 keyCode 229 的 Enter，再用 `Input.insertText` 送出「飯」：只有一個段落，沒有被切開。
- 組字中在編輯區派送 `isComposing: true` 的 Enter：同樣沒有切開。
- 對照組，沒有組字時按 Enter：段落有切開。

**INCONCLUSIVE**：這是模擬的事件順序，不是真的注音或日文輸入法。Safari 在某些版本會先送 `compositionend` 再送 Enter，WebKit 沒測。第 16 節要求的真瀏覽器加真輸入法測試仍然要做。

## 已知限制（2026-12-22 補）

「讀出再原樣寫回」不會改變文件，也不留紀錄，清單的第二項和空段落也一樣。下面是 Markdown 表達不了、所以 Agent **改寫那一段時**才會變的東西。沒碰到的段落不受影響：

- 段落開頭和結尾的空白會不見；粗體結尾的空白會移到粗體外面。
- 空段落和沒有文字的標題在 Markdown 裡看不見。Agent 改不到它們，要刪就用 `delete_doc_blocks`。
- 沒有文字、但底下有段落或程式碼的清單項目，Markdown 寫不出來，讀回來會換成別的形狀。
- 編號清單的起始號碼只在第一項有效。起始號碼是 0 時，編輯器顯示成 1，Markdown 是 `0.`。
- 嵌入的方括號裡是讀的人看得到的標題，看不到就是空的。寫回時忽略這段文字，標題永遠跟著目標節點。
- 太大或太深的 Markdown 會退回：一次最多 200,000 字元、20,000 行、5,000 個區塊，一行最多 20 層，表格最多 500 列，解析最多 5 秒。

## 沒驗證到的

- 真的輸入法和 Safari/WebKit（見第 6 項）。
- 手機寬度和深色模式下的編輯器。
- 換掉格式工具列、限制 Tab 縮排、關掉圖片調整大小，只確認了需要做，沒有實作。
- Yjs 多人即時編輯。原型用「人游標所在的區塊」代表正在編輯，正式版要從 awareness 或編輯器送來的狀態得到。
- `.docx`、`.pdf` 匯出的替代做法。
- 貼上 Word 或網頁 HTML 時，Aina schema 會留下什麼。實驗只測了 `<u>` 和顏色會變純文字。
- 速度數字只跑一次，沒有排除第一次載入的成本。

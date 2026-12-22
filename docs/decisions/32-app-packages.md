# APP 的圖示和套件（2026-12-22）

使用者要的是「icon 也要給他用，還要讓他可以自己裝套件」「可以用 pnpm」。

接在決定 13（APP）和 27（`@aina/ui`）後面，取代兩份裡「核准的套件」那一段。終端機的部分接在決定 30 後面。

## 使用者看到什麼

- AI 夥伴說要用地圖或圖表套件時，自己跑 `pnpm add leaflet`，推送後 APP 就有了。不用再請你核准，因為上線本來就要你按。
- 按上線時，確認畫面多一段 npm 套件：這一版移除、換了版本、新增的套件，附名稱、版本和在 APP 裡佔多大。
- AI 夥伴做的 APP 可以用 Aina 專案圖示的同一組圖。

## 圖示

| | 用在哪裡 | 寫法 |
|---|---|---|
| lucide（線條） | **按鈕、選單和動作** | `import { Plus } from 'lucide-react'`，整套都能用 |
| Solar（實心） | **代表一個東西**：分類、地點、空狀態 | `<AinaIcon name="map-point" />`，名稱和專案圖示相同 |

- 只打包程式裡寫到的圖示。`name` 直接寫字串時只帶那幾個；名稱放在變數或陣列裡時，帶程式裡所有剛好是圖示名稱的字串。
- 用 `aina-dev` 邊寫邊看時（決定 38）沒有這道篩選，全部的圖示一次給（1.9 MB）。名稱寫錯時畫面上是空的，推送時建置才會說。
- 名稱寫錯是建置錯誤，指出檔案和行號，並列出相近的。註解裡的和沒人引用的檔案不算。
- 圖案檔搬到 `ui/src/solar.svg`，Aina 和 APP 用同一份。
- 兩組都不能用 `opacity` 變淡，改用不透明的顏色 `var(--aina-icon)`。

**CC BY 4.0 怎麼做到。** 授權要求標示作者、授權和改動。平台自己加，AI 夥伴不用記得：用到 `AinaIcon` 的 APP，程式檔最後有一段註解，寫明 Solar Icons、480 Design、授權網址，以及座標四捨五入過。壓縮不會拿掉它。README 已經有 Aina 自己的標示。

## 套件怎麼進到 APP

```
~/app ── pnpm add ──→ package.json、pnpm-lock.yaml ── git push ──→ aina
                                                                    │ 1. 子程序讀 lockfile，算出這個 APP 用到哪些
                                                                    │ 2. aina 從 registry.npmjs.org 下載，核對 SHA-512
                                                                    │ 3. 子程序在記憶體裡解開，esbuild 打包
                                                                    ▼
                                                               靜態檔，和現在一樣
```

**第 1 和第 3 步的子程序在收到內容前先鎖住自己（決定 33）。** 它開不了檔案、socket 和新程序。aina 只替它讀平台自己的檔案，和這次建置用到的那幾個壓縮檔，逐一指名，不是整個 `packages/`。關不住的伺服器整個建置停用，在問 npm 之前就停。

- `pnpm-lock.yaml` 放在 repo 根目錄，整個 repo 一份。`apps/<名稱>/` 和 `packages/<名稱>/` 是 pnpm 的 workspace。在根目錄加的套件每個 APP 都能用。
- 平台只相信 lockfile：版本是固定的，內容要對得上記下的 SHA-512。沒有 lockfile、和 `package.json` 對不上，都是建置錯誤，並說要跑哪個指令。完全沒用 npm 套件的 APP 不看 lockfile，格式太舊也照常建置。
- `react`、`react-dom`、`lucide-react`、`@aina/sdk`、`@aina/ui` 一律用平台的，不管 lockfile 寫哪一版。套件自己 import 的 React 也是同一份。引用它們的內部檔案（例如 `lucide-react/dist/…`）是錯誤，會說直接從套件引用。
- 只有某個 APP 用到的套件變了，才重建那個 APP。

### 為什麼不在伺服器上跑 pnpm

| | 自己讀 lockfile、下載、解開（選這個） | 在隔離的子程序或終端機服務裡跑 pnpm |
|---|---|---|
| 專案能影響什麼 | 只有 lockfile 和 package.json 裡我們讀的欄位 | `.npmrc`、`pnpm-workspace.yaml`、`.pnpmfile`、`patches/`、`packageManager`，每個新版都可能再多。pnpmfile 就是會執行的程式 |
| 能不能維持「只轉譯、不執行」 | 能 | 要靠參數關掉，漏一個就破功 |
| 隔離 | 子程序不用連網也不用寫檔，只讀這一次用到的壓縮檔。解開的東西只在它的記憶體裡，路徑跳脫和連結沒有對象 | pnpm 要能連網、寫檔和開新程序，正好是決定 33 關掉的三件事。放進終端機服務才行，但沒開終端機的 Aina 就不能建置 |
| 代價 | 自己寫 tar 和模組解析，約 500 行。解析用 `resolve.exports`（MIT，沒有依賴） | 幾乎不用寫 |

lockfile 是 pnpm 算好的結果，版本怎麼選、peer 怎麼配都在裡面。剩下的只有下載、解開和找檔案。

### 只收什麼

- 來源固定是 `https://registry.npmjs.org/<名稱>/-/<名稱>-<版本>.tgz`，網址由平台組，不看 lockfile 寫的網址。轉址也不跟。
- lockfile 裡用到的套件只要是 git、網址、本機路徑，或有 `patch`，就是建置錯誤。
- `.npmrc`、`.pnpmfile.*`、`pnpm-workspace.yaml`、`patches/` 平台都不讀。
- 套件的 `install` 腳本永遠不執行。

### 存在哪裡

`data/packages/`，一個套件的一個版本一個檔，檔名有名稱、版本和 SHA-512。

- 所有專案共用，但只有 aina 碰得到。放進去之前核對過，每次用之前再核對一次。
- 同一份內容換一個名稱或版本就要重新向 npm 要。所以 lockfile 不能把別的套件的雜湊寫成 `lodash` 的，讓確認畫面寫的名稱和實際內容不同。
- 上限 2 GB，滿了先刪最久沒用的。刪掉只是下次重新下載。
- 刪除專案時不動這裡（決定 36）：檔案是 npm 上公開的，看不出是哪個專案用的。
- npm 連不到時，下載過的照常能建置，建好的版本完全不受影響。缺的那幾個會列在錯誤裡，之後打開 APP 節點會再試。

### 上限

| | 上限 |
|---|---|
| 一個 APP 用到的套件 | 400 個 |
| 一個專案向 npm 要東西 | 每小時 3,000 次，其中 npm 沒有的最多 30 個 |
| 一個套件（壓縮檔） | 25 MB |
| 一個 APP 的套件（壓縮檔）合計 | 80 MB |
| 解開後合計，只算真的打包到的套件 | 300 MB、60,000 個檔案 |
| 下載 | 60 秒，從這次建置真的開始下載算，排隊不算 |
| 讀 lockfile、打包 | 各 20 秒，和現在一樣 |

超過時錯誤會說是哪個套件、上限多少，以及怎麼辦。

## 不能用的套件

建置時就說，不是打開才壞。訊息寫明是哪個套件、因為誰而裝進來的。

| 狀況 | 結果 |
|---|---|
| 要 Node 的內建模組（`fs`、`crypto`…） | 錯誤。套件用 `browser` 欄位換掉的、或包在 `try` 裡的不算 |
| 原生模組（`.node`、`node-gyp-build`） | 錯誤 |
| 要另外編譯的檔案（`.scss`、`.vue`） | 錯誤 |
| 從網址載入程式或樣式 | 錯誤 |
| 裡面有 `eval`、`new Function`、Worker、WebAssembly、自己加的 `<style>`，或直接連到某個網站 | 建置成功，附一行提醒。很多套件只有一小段用到，擋掉會連能用的也不能用 |

CSP 沒有放寬。提醒裡的那些事執行時一樣會被擋。套件的 CSS、字型和圖片會一起打包。

套件存在 `localStorage` 的東西只留在記憶體，用 IndexedDB 的套件不能存東西，和 APP 自己的程式一樣（決定 26）。

## 終端機裡的 pnpm

`pnpm add` 要讀 npm 的套件清單和壓縮檔，但終端機預設連不到任何網站。開放 `registry.npmjs.org` 給指令不行：HTTPS 經過代理時看不到路徑，等於連發佈套件都能做。

所以由平台代為下載，走決定 30 已經有的那扇門，多一個路徑：

```
pnpm ─ 專案的代理 ─ 終端機程式（aina.internal/npm/…）─ 原本的 socket ─ aina ─ registry.npmjs.org
```

- 只收 `GET`，只有兩種路徑：`/npm/<名稱>` 和 `/npm/<名稱>/-/<檔名>.tgz`。名稱和版本要符合 npm 的格式，不收查詢字串。登入、搜尋、發佈和其他路徑都是 404，不會送到 npm。
- 指令送來的標頭和內容都不轉送，只轉「要完整還是精簡的清單」這個選擇。
- 清單裡的下載網址換成這扇門的網址，lockfile 因此和在外面用 npm 產生的完全一樣。
- 每個專案自己一個 pnpm store，在自己的家目錄。共用的只有 aina 手上那份，指令碰不到，所以改不到別人的。
- pnpm 12 是單一執行檔，不需要 Node，放進終端機映像並鎖定版本。

**aina 這一半這次做好（`apps/packages/mirror.ts`），用真的 pnpm 12.30.1 經過它裝過四個套件，lockfile 裡只有 SHA-512，沒有這扇門的網址。終端機那一半還沒接。在那之前，給 AI 夥伴的 AGENTS.md 不教 `pnpm add`，只說終端機還不能裝；在自己電腦上推送的不受影響**，要改的地方：

| 位置 | 改什麼 |
|---|---|
| `terminal/door.ts` | `paths` 多收 `GET /npm/…`，問 aina 時附上是哪一種 |
| `actions/terminal.ts` 的 `serveGit` | npm 的請求交給 `createMirror({ npm, base })` 做出來的 `(專案, 路徑, accept)`。`npm` 用 `apps/service.ts` 已經有的那一個，額度才會和推送共用。身分和暫停的檢查相同 |
| 指令的環境變數 | `pnpm_config_registry` 和 `npm_config_registry` 設成 `http://aina.internal/npm/`，`pnpm_config_store_dir` 設成 `~/.local/share/pnpm/store` |
| `app-kit/package.json` | 加 `"pnpm": "12.30.1"`，把 `node_modules/@pnpm/exe.<平台>/` 放進 PATH |

## 擋不住的：用名稱往外送資料

請求的套件名稱和版本會送到 npm。有兩條路能把資料編進名稱裡：

- **推送 lockfile。** 平台會去下載裡面寫的套件，一次建置最多 400 個名稱。能推送的人和 AI 夥伴都走得到，不用開終端機。隔離接上、套件開放之後就存在。
- **終端機的指令。** 例如 `pnpm view 某段編碼過的內容`。終端機那一半接上之後才有。

兩條路共用同一個額度，以專案計算，在 `apps/packages/npm.ts`：

- 不存在的名稱只有 npm 的紀錄看得到，寫的人看不到。每個專案每小時最多 30 個「npm 說沒有」的請求，超過就停到這一小時結束。送出前先扣，npm 說有再還，所以同時送很多個也不會超過。npm 沒有回答（斷線、5xx）不算。
- 有人可以先發佈一批套件，再看哪幾個的下載數增加。每次只送得出幾個位元，而且 npm 一天才更新一次下載數，但做得到。每個專案每小時最多 3,000 個請求。
- 額度記在記憶體裡，重新啟動 Aina 會重新算。

這比開放一整個網站窄很多，但不是零。

## 風險

**套件的程式和 APP 自己的程式沒有分別，都用打開的人的權限執行。** 惡意的套件能讀寫這個 APP 在 `aina.json` 宣告過的節點，和 APP 能做的一樣多。擋住它的是決定 13 和決定 26 那些：只碰得到宣告過的節點、最高是「使用」、頁面沒有自己的來源、CSP 不准它向外面發請求。

- 確認畫面列出套件，但名稱看不出好壞。lockfile 讓版本不會自己變，`pnpm add` 當下選到壞的版本，平台不會知道。
- 決定 26 寫的「還守不住的」照樣存在，而且現在多了別人寫的程式。
- APP 開放給有連結的人時，套件的程式也讀得到擁有者同意公開的那些資料。訪客看不到用了哪些套件，也沒有任何網址通到套件的存放處或 npm。用到的套件清單只給打得開這個 APP 的成員看。
- 平台換了提供 APP 的方式時，第一個打開舊版的人會讓它用同一個 commit 重建，訪客也算。用的是已上線那一版的 lockfile，額度照專案算，失敗後一分鐘內不重試。
- 沒有漏洞掃描。

## 不做

授權資訊、漏洞掃描、私人 registry、自動更新版本、Tailwind 這類要在建置時執行外掛的工具。Aina 自己的 repo 繼續用 bun。

## 驗證

- `bun run test`：每個安全要求一個測試，都用這台電腦上的假 npm（`server/src/testing/npm.ts`），不需要網路。
- `web/scripts/verify-packages.ts`：真的伺服器和瀏覽器，用 CommonJS、有巢狀依賴、用到 React、有 CSS 和圖片的套件，再看上線確認畫面。
- `PNPM=<pnpm 的路徑> bun web/scripts/verify-packages.ts --online`：手動跑。真的 pnpm、真的 npm，裝 date-fns、leaflet、recharts 和 lodash，在瀏覽器裡用起來。

![上線確認](assets/packages-publish.png)
![下一版換了哪些套件](assets/packages-changes-mobile-dark.png)

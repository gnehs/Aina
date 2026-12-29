# 隔離邊界總表

這份是決定 20「隔離總檢查」的關卡。所有功能併入後，第 2 節到第 4 節每一列都要是「有測試」，或列在第 5 節的「擋不住的」，v0.1 才算完成。「有測試」包括在 amd64 的容器裡跑過。

盤點日期是 2026-12-22，基準是 `70c6e2c`。這次只讀程式和測試，沒有執行測試套件。表裡的「有測試」表示測試存在，不表示今天跑過。

**怎麼讀依據**

- 路徑省略開頭的 `server/src/`。`compose.yaml`、`docker-entrypoint.sh`、`deploy/`、`web/` 從 repo 根目錄算起。
- 「」裡是測試名稱的原文。
- 前面有 `[分支]` 的還沒併入，行號會變，所以只寫檔案和測試名稱。`[app-data]` 指 `feat/app-data`，其他相同。目前沒有。
- 沒有查證的標「推測」。
- G 開頭的編號指第 6 節的缺口。

**使用者定下的規則，優先於這份文件**

1. 隔離：Agent 的指令和 app 不能直接碰到 data.db、log.db、snapshots/ 和 aina.db，只能透過平台 API 讀寫資料。能掛載的只有 app/、files/ 和暫存區。
2. 對外連線：Agent 執行的指令預設不能連外網，需要的網域用允許清單開放。
3. app 身分：app 以目前登入者的身分讀寫，權限不能超過那個人，紀錄要寫明是誰、透過哪個 app。

**一次跑完所有隔離測試**

`bun run --cwd server test:isolation`。它建置真的映像，在各自的容器裡用 `compose.yaml` 的權限跑測試，再把容器真的開起來檢查，結尾列出每個編號的結果。加 `--platform linux/amd64` 可以指定處理器。跑完會刪掉自己的容器和映像，磁碟要有 10 GB。

- 要跑哪些測試是從這份文件讀的。**在第 2 節、第 3 節或第 4 節的表加一列，寫 `` `檔案` `` 和「測試名稱」，就會被算進去**，不用改程式。`test.each` 的名稱照原文寫，`%s` 代表任何內容。寫 `describe` 的名稱時，裡面每一個測試都要過。
- 只要有一個測試沒過、被跳過或找不到，整個指令就失敗。寫著「有測試」卻沒寫是哪一個也算失敗。名稱裡有 Mac 的測試只在 Mac 上跑，不算跳過。
- 編號的字母可以自己取，只有 G 是缺口清單，不會跑。編號要寫成一個字母加數字，前後不加別的（`**D1**` 和 `T2 (projects)` 都不行），列的最後要有 `|`。讀不懂的列會讓整個指令失敗，不會跳過。
- `[分支]` 的測試列為「未併入」，不會跑。併入後 `bun run test` 會要求拿掉方括號，讓它被算進去。
- 名稱改了而這裡沒改時，`bun run test` 也會失敗。
- 需要 Chromium 的測試在瀏覽器的容器裡跑，終端機的在終端機的容器裡跑，其他的在 `aina` 的容器裡跑。
- `web/scripts/` 的步驟在主機上跑，而且一定要有 WebKit。先跑一次 `bunx playwright install chromium webkit`。v0.1 不再測 Firefox，最後一次是決定 26 的 153 ESR。

amd64 在模擬的 x86_64 虛擬機裡，用較早的版本跑過容器的四段，網頁那段沒有跑：518 個測試過了 516 個，包括子程序上鎖、Chromium 的沙盒和終端機的隔離。沒過的兩個都是時間上限，模擬比這台 Mac 慢 5 到 16 倍：`imports/imports.test.ts` 的「a workbook that claims a huge area costs only what is in it」和 `browser/devtools.test.ts` 的「stays small and lets the picture and the person through when a page says ten thousand things a second」。之後的版本只補跑了把四種映像真的開起來的 18 個，全過。真的 amd64 只在 GitHub Actions 上跑過其中兩部分：`test:confined`，和終端機、後端的 `test:terminal`。**這個完整的指令還沒有在真的 amd64 上跑過。**

## 1. 會執行或解析別人寫的東西的地方

| 什麼 | 在哪個程序 | 哪個系統使用者 | 手上有什麼憑證 | 碰得到什麼磁碟和網路 |
|---|---|---|---|---|
| APP 前端 | 打開的人的瀏覽器分頁，沒有來源（CSP `sandbox`） | 不在伺服器上 | 頁面裡 15 分鐘的 token，每個請求重新檢查登入和權限，用分享連結進來的檢查連結。沒有 cookie | 自己的 `/app/<名稱>/` 和宣告過的節點 |
| 開發中的 APP（決定 38） | 畫面在開發者的瀏覽器，和 APP 前端相同。Vite 在終端機容器裡 | 專案的使用者 | Vite 沒有。頁面的和 APP 前端相同，資料唯讀 | 畫面和 APP 前端相同，Vite 和終端機指令相同。aina 不連進專案，由終端機程式代為讀取 |
| APP 後端（決定 28） | 終端機容器裡的程序，由另一支執行程式開 | 每個程序一個，40000 到 49999。同時一個「APP 的版本加一個人」 | 沒有。只能經自己的 socket 請 aina 做事 | 自己的暫存資料夾，一個程序一個檔案系統。系統程式只能讀。沒有網路 |
| APP 的建置 | aina 的子程序（`apps/build.ts`） | 和 aina 相同，但先鎖住自己（決定 33） | 沒有，環境變數只有 `NODE_ENV` | 不能開 socket |
| 終端機指令 | 終端機容器裡的程序 | 每個專案一個，20000 到 39999 | 沒有。多一把指令執行期間有效的鑰匙，git 和 `pnpm` 用 | 自己的工作資料夾、`/dev/shm`、專案的代理 |
| 瀏覽器裡的網頁 | 瀏覽器容器裡 Chromium 的 renderer | 全部人共用 `PUID` | 那個人在各網站的登入狀態 | 每個人一個資料夾，網路只有代理 |
| 匯入和匯出的檔案 | aina 的子程序（`imports/read.ts`、`exports/actions.ts`） | 同上 | 沒有。這次的檔案由 aina 遞進去 | 不能開 socket |
| 上傳的頭貼（決定 42） | aina 的子程序（`account/avatar/remake.ts`） | 同上 | 沒有。這次的圖由 aina 遞進去 | 不能開 socket |
| 圖片縮圖和 HEIC（決定 80） | aina 的子程序（`kinds/files/smaller/make.ts`） | 同上 | 沒有。這次的原檔由 aina 遞進去，做好的也交回給 aina | 不能開 socket |
| APP 的封面和 AI 夥伴畫的圖（決定 81、82） | aina 的子程序（`apps/drawing/draw.ts`） | 同上 | 沒有。HTML 和圖片由 aina 遞進去，字型由子程序自己讀 | 不能開 socket |
| Markdown、公式、SQL | aina 的子程序（`kinds/doc/markdown-worker.ts`、`kinds/sheet/calc.ts`、`sql/query.ts`） | 同上 | 沒有 | 不能開 socket |
| npm 套件（決定 32） | 下載在 aina，解開和打包在子程序，`pnpm` 和安裝腳本在終端機 | aina、aina、專案的使用者 | 沒有。`pnpm` 用指令的那把鑰匙 | 同上面各自那一列。`pnpm` 只多一條 `aina.internal/npm/` |
| webhook 內容 | aina 只儲存和轉交，不執行 | aina | 沒有 | AI 夥伴會讀到，見第 5 節 |

AI 夥伴本身在 Aina 外面執行。Aina 只看得到它的 MCP 呼叫。

## 2. 邊界表

狀態有四種：有測試、有擋但沒測試、還沒做、擋不住。

### 終端機指令

| 編號 | 不能碰到什麼 | 由哪一層擋 | 失效時的第二層 | 測試 | 狀態 |
|---|---|---|---|---|---|
| T1 | aina.db、data.db、log.db、snapshots/ | 容器只掛 `/data/workspaces`（`compose.yaml` 的 `terminal`） | 專案的使用者讀不到 aina 的檔案（`programs/linux-steps.ts:36-39`） | `terminal/compose.test.ts`「off until asked for, and nothing of /data but the work folders, no socket of Docker’s, no way in」、`terminal/host.test.ts`「nothing of the machine: no home, no data of Aina, no system files, no more rights」、`testing/containers.test.ts`「sees the work folders and its socket, and nothing else of the machine or of /data」、「runs a command with no rights, no files of others and no way to aina」 | 有測試 |
| T2 | 別的專案的檔案、程序和代理 | 每個專案一個使用者（`terminal/users.ts`，20000 到 39999），資料夾 0700。編號不和 aina 相同，也不和別的專案相同，見 F16 | 每個專案自己的 net、ipc 和 user namespace（`programs/linux-steps.ts:48-54`） | `terminal/host.test.ts`「one project can neither read, list, write nor signal another」、「the number of a deleted project is not given again」、「two projects are never one user, nor is one of them aina: %s」 | 有測試 |
| T3 | root 和更多權限 | `--no-new-privs`、清空 capability（`programs/linux-steps.ts:36-40`） | 容器丟掉多餘的 capability，唯讀根目錄（`compose.yaml` 的 `terminal`） | `terminal/compose.test.ts`「exactly the rights it needs」、`terminal/host.test.ts`「the check finds out when one of the locks does not lock」 | 有測試 |
| T4 | 沒允許的網站 | namespace 裡只有 loopback，出口只有代理（`programs/proxy.ts`，准不准看 `programs/dial.ts` 的 `allowed`） | 沒有直接的路由，不用代理就沒有網路 | `terminal/host.test.ts`「nothing by default, not even a name is looked up, and the refusal says whom to ask」、「an opened address, only for the project that has it, only on its port, until it is closed」 | 有測試 |
| T5 | 本機、雲端 metadata、容器自己的網路 | 看解析後的位址（`programs/reach.ts` 的 `byAddress`），連到檢查過的那個（`programs/dial.ts` 的 `dial`） | 連上後再查一次（`programs/proxy.ts` 的 `stillAllowed`） | `programs/proxy.test.ts`「never this machine, whatever an admin wrote and whatever a name says」、「connects to the address it checked, not to what the name says next」 | 有測試 |
| T6 | Aina 的網址和 APP 的網址 | 名稱（`programs/reach.ts` 的 `byName`）和內網位址（同一個檔的 `isOwnAddress`） | Aina 的登入 | `programs/proxy.test.ts`「refuses Aina’s own name wherever it points, with or without the final dot」、「never where Aina answers, under any other name for it」、`terminal/host-counts.test.ts`「without an address of Aina’s nothing is started, for nobody」、`testing/containers.test.ts`「offers no terminal when nobody told it where aina is」 | 有測試，指到公開位址的別名除外，見 T7 |
| T7 | Aina 在公開位址上的其他名稱 | 沒有。`programs/reach.ts` 的 `byAddress` 先放行公開位址 | Host 檢查（`adapters/http.ts:278-284`）只擋得住瀏覽器，指令可以自己寫 Host。最後剩登入 | `adapters/http.test.ts`「with AINA_ORIGIN, only the hosts it names are served」只證明第二層 | 擋不住，寫在使用說明的「可以連到哪裡」。把那個名稱列進「設定 → 網址和代理」就會擋 |
| T8 | 工作資料夾外的檔案（平台代為讀寫時） | `terminal/files.ts:62-140` 用專案的使用者執行，不跟連結 | 專案的使用者本來就讀不到 | `terminal/host.test.ts`「nothing outside the folder, not by dots, by links or by links to links」 | 有測試 |
| T9 | 改允許清單 | 動作只限人（`kinds/terminal/actions.ts:146`），而且要擁有者（`kinds/terminal/actions.ts:201-225`） | 沒有。AI 夥伴有擁有者角色時，只靠「只限人」這一項 | `terminal-rules.test.ts`「no agent changes it, not even one with the owner’s own role」 | 有測試 |
| T10 | 中斷後繼續跑 | aina 斷線時全部結束 | 指令有時間上限 | `terminal/host.test.ts`「when aina goes, everything it had started goes, and what was written can still be read」 | 有測試 |
| T11 | 別的專案的指令參數、`/dev/shm` 的檔名 | 沒有 | 沒有 | `terminal/host.test.ts`「the texts of commands do not show in the list of processes」只涵蓋指令全文 | 擋不住 |

T1 到 T11 的 Linux 部分在 `bun run test` 裡會跳過，`bun run --cwd server test:terminal` 和 `test:isolation` 會跑。

### APP 後端

| 編號 | 不能碰到什麼 | 由哪一層擋 | 失效時的第二層 | 測試 | 狀態 |
|---|---|---|---|---|---|
| K1 | 終端機指令改不到、讀不到、停不掉執行中的後端，也打不開它和 aina 的 socket | 另一個系統使用者（`backend/users.ts`），程式屬於 root、只能讀（`backend/linux.ts`） | socket 0600，在只有 aina 進得去的資料夾 | `backend/apart.test.ts`「the commands of a project can do nothing to a running backend, nor open the socket to aina」 | 有測試 |
| K2 | aina 的檔案、專案、別的後端 | 自己的使用者，沒有任何權限（`programs/linux-steps.ts` 的 `alone`） | Landlock 只列出可以用的檔案，能寫的只有自己的暫存資料夾和不留東西的裝置。核心沒有 Landlock 時改用 `chroot`，`/` 只剩映像的 `/usr`（決定 28「核心沒有 Landlock 時」） | `backend/apart.test.ts`「a backend reads and writes nothing that is not its own」、`backend/shared.test.ts`「of all there is on the machine, a backend can write only to its own folder and to devices that keep nothing」 | 有測試 |
| K3 | 任何網路、aina、這台機器的埠 | 自己的空網路 | 手上只有連到執行程式的那一個 socket | `backend/apart.test.ts`「a backend reaches no network: not out, not the host, not aina, not this machine」、「a backend holds no way in or out but its own socket」 | 有測試 |
| K4 | 上一個人留下的東西 | 一個人一個程序 | 除了自己的暫存資料夾沒有地方能寫，結束時清掉使用者的程序和那個資料夾，清不掉時位置不給別人，每 5 秒再試（`backend/linux.ts`） | `backend/apart.test.ts`「what one person’s process left, the next person finds nowhere」、「what cannot be stopped keeps its place, and is not said to be gone until it is」、「what a process left that did not start is not said to be gone until it is」、`backend/shared.test.ts`「two backends at once pass nothing on, and the next person finds nothing of the one before」、`backend/host.test.ts`「another person, version or mode never shares a process」 | 有測試 |
| K5 | 沒人用時留在背景、結束後再向 aina 要東西 | 2 秒後清掉那個使用者的所有程序 | 執行結束後 `env` 一律回 `over` | `backend/apart.test.ts`「two seconds after the last request nothing of it runs, and nothing it left running asks for anything」、`backend/host.test.ts`「once a run is over nothing it kept can ask aina for anything」 | 有測試 |
| K6 | 吃光 CPU、記憶體、程序數、暫存空間 | 核心的上限（`prlimit`，暫存空間是各自的 tmpfs） | 看整個使用者的總和，超過就結束：記憶體平均每 0.1 秒，CPU 每秒比對一次（`backend/linux.ts`、`spent.ts`）。不算在程序身上的記憶體由 `backend/filter.ts` 擋 | `backend/apart.test.ts`「a loop, a hoard of memory and a swarm of processes hurt no one else and leave nothing」、`backend/hoard.test.ts`「no more memory than it may, also where it shows on none of its processes」、「no more memory than it may in many processes, long before a second has passed」、「no more room than it has, by files that are deleted and still open」、「no more CPU time than it may, also by processes that are gone when it is looked at」、`backend/shared.test.ts`「one that fills its folder fails alone, and keeps no one else from writing」、`backend/host.test.ts`「a process that uses up its CPU time is ended, and replaced when half of it is used」、「memory: a program that takes too much fails alone」 | 有測試 |
| K7 | 一個人或一個 APP 塞滿所有位置 | 一個人連同他的 AI 夥伴最多一半的程序，一個 APP 至少留一個，每個程序和整台的上限，輪流 | 排隊有時間和數量上限，占著不放的程序會被請出去 | `backend/host.test.ts`「one person asking for everything does not keep another waiting」、「places: so many requests at once in a process, processes for an app and in all, then a wait, then busy」、`backend/limits.test.ts`「one person’s slow requests in many apps leave places for another, and the rest of them are told it is busy」、「an app many people use leaves a place for another app」、「someone whose turn it is gets a place, though the first in line waits for a full process of their own」 | 有測試 |
| K8 | 沒有隔離時執行 | 啟動時檢查並試開一個程序（`backend/host.ts`），沒過就不提供 | 沒有不隔離的跑法 | `backend/apart.test.ts`「when it cannot change users」、「when it cannot make a network of its own」、「when it shares memory with the program」、「when Landlock is there and cannot be used, which is no reason for the other way」、「when the files of others are not closed after all」、「when a process could open the socket of aina」、「when compose.yaml gives processes no file systems of their own」、「when the limits that are set start no process」。沒有 Landlock 的做法另外有：「when the root is not changed after all」、「when a folder outside is left open」、「when it cannot tell which network or shared memory it is in」、「when it keeps its rights」、「when it is not under the list of calls」、「when the kernel tells nothing of it」、「when the image has no root for it」、「a process is looked at each time, before it has anything of the app」、`backend/host.test.ts`「without the locks it says why and runs nothing」 | 有測試 |
| K9 | 後端在自己的 socket 上亂說話 | 每一則都檢查（`backend/pipe.ts`），不合的結束那個程序 | `env` 呼叫只交給發起的那次執行 | `backend/apart.test.ts`「a process that lies on its socket only ends itself」 | 有測試 |
| K10 | 同時在跑的另一個後端，兩邊故意配合也一樣 | 檔案由 Landlock 或 `chroot` 擋（`programs/linux-steps.ts`），socket、檔案鎖、監看檔案和 System V 由 seccomp 擋（`backend/filter.ts`），POSIX 訊息佇列和抽象 socket 各有自己的 namespace | 啟動時從裡面試，少一項就不提供 | `backend/shared.test.ts`「each way does pass something between two users that nothing keeps apart」、「two backends at once pass nothing on, and the next person finds nothing of the one before」、「a backend asks how it is run itself, and not how others are」 | 有測試 |
| K11 | 終端機指令留給後端的東西 | 同 K10 | 同 K10 | `backend/shared.test.ts`「a backend finds nothing a command of a project left for it」 | 有測試 |
| K12 | 後端留給終端機指令的東西 | 同 K10 | 後端的資料夾只有它自己進得去 | `backend/shared.test.ts`「a command of a project finds nothing a backend left for it, but the programs it starts, how they are run and the files it opens」 | 有測試 |
| K13 | 終端機指令看到後端啟動的程式、參數、優先順序、可用的 CPU 和它開了哪些系統檔案 | 沒有，和 T11 一樣 | 後端問不到別人的 | `backend/shared.test.ts`「a command of a project finds nothing a backend left for it, but the programs it starts, how they are run and the files it opens」寫明只剩這幾種、「a backend asks how it is run itself, and not how others are」 | 擋不住 |
| K14 | 一個程序吃光執行程式的記憶體 | 還有 1 MB 沒讀時不聽它說話（`backend/sandbox.ts`），替一個人留著的內容最多 64 MB（`backend/host.ts`） | 一則最長 5 MB | `backend/limits.test.ts`「a process that asks and does not read is not listened to until it does, and then is answered all of it」、「what is kept for one person has an end, and others are served」、「nor is more kept of answers a process does not read」、「answers with a waitUntil that does not end are not piled up without end」 | 有測試 |
| K15 | 讓執行程式結束，或連累同一個人的其他請求 | 太大或包太多層的在程序裡先擋（`backend/boot.ts`），沒擋到的不收（`backend/pipe.ts`），執行程式自己的檢查出錯時只結束那個程序 | 執行程式結束後會自己再開 | `backend/limits.test.ts`「what is too large to be sent fails alone and says why」、「data nested without end ends the process that sends it, and keeps no one waiting」、「when a limit is changed and trying it goes wrong, it says so, runs on, and tries again」、「a process whose folder cannot be looked through does not end the program」 | 有測試 |
| K16 | 後端用 `stat` 問別人檔案的大小、時間，和別的程序開了幾個檔案。兩個都故意寫的後端這樣傳得出整段文字 | 沒有。Landlock 不管 `stat`。用 `chroot` 時只剩 `/usr` 裡的檔案，看不到別人的程序 | 不配合的後端，內容讀不到。兩邊要故意配合又同時在跑，結束後什麼都不留（決定 28「擋不住的」） | `backend/shared.test.ts`「of the files and programs of others a backend learns at most that they are there and how large, and never what is in them」 | 擋不住 |

K 列的 Linux 部分 `test:terminal` 會跑兩輪：第一輪用這台機器的核心，第二輪當成沒有 Landlock。真的沒有 Landlock 的核心在 arm64 的虛擬機器裡跑過。

`bun run --cwd web verify:app-backend` 用 `compose.yaml` 的權限開真的 aina、終端機和瀏覽器，從畫面走完一個連到 Immich 的 APP：每個人只用自己的金鑰，後端的環境、參數、暫存檔和記憶體，以及 `/data` 的每個檔案和各容器的紀錄都找不到金鑰，沒人用時沒有程序。

### 瀏覽器

| 編號 | 不能碰到什麼 | 由哪一層擋 | 失效時的第二層 | 測試 | 狀態 |
|---|---|---|---|---|---|
| B1 | 網頁碰到伺服器的檔案 | Chromium 的沙盒，不允許關掉（`browser/launch.ts:114-117`） | 容器只掛 `/data/users`，唯讀，沒有 capability（`compose.yaml` 的 `browser`） | `browser/host.test.ts`「never runs without its sandbox: says so when the machine refuses one」、`testing/compose.test.ts`「the browser has no rights, is never root, and has no list of system calls but the one for its sandbox」、「the browser is off until asked for, sees nothing of /data but the profiles, and nobody can reach it」、「the list of system calls is a list of what is allowed, with only the four calls of Chromium’s sandbox added」、`testing/containers.test.ts`「runs as the owner of the files, with no rights and none to be had」、「sees the profiles and its socket, and nothing else of the machine or of /data」、「starts Chromium inside its own sandbox, and keeps pages from aina and the network inside」 | 有測試 |
| B2 | 內網、本機、Aina | 同一個代理，`--host-resolver-rules` 和 `--proxy-bypass-list`（`browser/launch.ts:130-132`） | 獨立的 Docker 網路（`compose.yaml` 的 `browser`） | `browser/host.test.ts`「reaches nothing inside the network」、「sends no UDP around the proxy for WebRTC」、「opens nothing without an address of Aina’s to keep it from」、`testing/containers.test.ts`「has no way to aina but the socket」、「offers no browser when nobody told it where aina is」 | 有測試 |
| B3 | `file://`、`chrome://`、偵錯埠 | 導覽檢查和 `deploy/chromium-policy.json` | 用 pipe 不開埠（`browser/launch.ts:120`） | `browser/host.test.ts`「opens only the web: no files, no browser pages」、「listens on no debugging port」 | 有測試 |
| B4 | AI 夥伴拿到人輸入的密碼 | 讀頁面時遮掉 | 人控制時 AI 夥伴不能讀 | `browser/host.test.ts`「never gives an agent what the person typed」、`browser-live.test.ts`「the person signs in for the agent, and the password stays with them」 | 有測試 |
| B5 | AI 夥伴拿到人複製的內容 | AI 夥伴的 Control+V 和 Command+V 一律退回（`browser/acting.ts`） | 沒有 | `browser/host.test.ts`「an agent pastes nothing: the clipboard may hold what the person copied」 | 有測試 |
| B6 | AI 夥伴未經同意送出 | 送出類按鈕要核准，按下去的那一刻在網頁裡再判斷一次（`browser/press-guard.ts`，決定 63） | 只有本人能核准 | `browser/host.test.ts`「holds back buttons that send something, however they are reached」、`browser/press-guard.test.ts`「what an agent presses」、`kinds/browser/browser.test.ts`「nobody but the person can approve」 | 有測試 |
| B7 | 別人的瀏覽器 | 每個人一個 Chromium 和資料夾，動作查身分 | 沒有。同一個系統使用者 | `browser-live.test.ts`「the live view opens for its own person and no one else」、`kinds/browser/browser.test.ts`「only its own person decides, not the project owner, an admin or another agent」 | 有測試 |
| B8 | 網站用圖示讓伺服器連到內網、送進檔案，或吃光瀏覽器程式 | Chromium 在另一個空白的 browser context 抓，走同一個代理（`browser/icons.ts`）。每個分頁同時只有一個圖示工作，輪到時分頁已經換頁就丟掉。連結最長 4,000 字，寫在網址裡的圖最長 32,000 字 | 先看檔頭和大小，再畫成 32×32，只拿回像素（`browser/image.ts`） | `browser/view.test.ts`「an icon never leads inside the network and never runs」、「a page that loads again and again leaves one request behind, not one each time」、「the address of an icon has a length」 | 有測試。抓得慢的網站一次最多佔住 8 秒，同一個瀏覽器的其他圖示會晚出現 |
| B9 | 別人從 `/api/browser/icon/<專案>/<代號>` 知道本人去過哪些網站 | 只給瀏覽器的主人，其他人和 AI 夥伴是 404（`adapters/http.ts`） | 代號加了每次啟動都不同的隨機值，從網址算不出來（`browser/icons.ts`） | `browser-live.test.ts`「the person’s own tabs, and the icons in them, are theirs alone」、`browser/view.test.ts`「an icon is fetched and drawn anew, whatever the site sent」 | 有測試 |
| B10 | 網頁假造或灌爆游標和連結的回報 | 監聽在隔離的環境，只聽 `isTrusted` 的事件（`browser/hover.ts`），只在本人操作並看著那個分頁時送 | 每個分頁最多每 50 毫秒送一次，只送最後一筆。游標是固定名單，連結 2,000 字 | `browser/view.test.ts`「a page cannot make up where the pointer is」、「of many things said at once only the first and the last are told」、「says what the pointer is over, unseen by the page, and only for the person」 | 有測試 |
| B11 | AI 夥伴從畫面看到本人在頁面上找過的字 | 交還時先清掉標記和選取，交還期間不接受尋找（`browser/chrome.ts` 的 `giveBack`） | 沒有 | `browser/view.test.ts`「what the person looked for is not on the page an agent gets back」 | 有測試 |

### APP

| 編號 | 不能碰到什麼 | 由哪一層擋 | 失效時的第二層 | 測試 | 狀態 |
|---|---|---|---|---|---|
| A1 | Aina 的登入和 API | 瀏覽器：CSP `sandbox` 沒有 `allow-same-origin`，`connect-src` 只有自己的路徑（`adapters/app-policy.ts` 的 `appPolicy`） | 伺服器：Aina 的路由拒絕 `Origin: null` 和跨站請求，讀和寫都擋（`adapters/http.ts`）。APP 的憑證只在 `/app/<名稱>/_aina/` 有效（`auth/apps.ts`） | `adapters/apps.test.ts`「it loads and reaches its own path, and only Aina frames it」、「nothing at all goes out under /app/ without it」、「Aina answers no page without an origin, to read or to write, not even with the login」，`web/scripts/verify-apps.ts` 的「惡意 APP」步驟（Chromium、WebKit） | 有測試 |
| A2 | 沒宣告的節點和動作 | 表和節點的範圍（`gate/gate.ts:97-103`），動作要標 `app`（`adapters/apps.ts:191`） | 對 AI 夥伴隱藏的節點一律隱藏 | `adapters/apps.test.ts`「everything that is not made for apps does not exist there」、「a node kept from agents is kept from the pages they write, even one declared before」 | 有測試 |
| A3 | 別的專案 | `gate/gate.ts:101` | 沒有 | `adapters/apps.test.ts`「another project is out of reach even when the visitor owns it」 | 有測試 |
| A4 | 超過打開的人的權限 | 取兩者較低的（`gate/gate.ts:102`、`core/access.ts:80`） | 每次寫入由 committer 再查 | `adapters/apps.test.ts`「it reads and writes what it declared, as its visitor, and the history says through what」 | 有測試 |
| A5 | 外部網站 | CSP 只准自己的路徑，和這一版宣告、擁有者沒關掉的網站（決定 46、54），直接打開時平台的外框頁擋住導覽，`sdk/src/closed.ts` 拿掉 WebRTC | `Connection-Allowlist`，只有 Chromium | `adapters/apps.test.ts`「it loads and reaches its own path, and only Aina frames it」、「listens to the app in its frame and nobody else, and only about places in this app」，`web/scripts/verify-apps.ts` 的「惡意 APP」步驟：三種瀏覽器各 75 種方法，外站收到 0 個請求、0 個 UDP 封包。開著的網站：`adapters/app-reach.test.ts`「a version reaches the sites that are open and it asks for, and none that is closed」、「a preview does not reach a site nobody decided about, so what others push cannot send anything out」、「who has the link reaches nothing outside unless the owner ticked it for them」、「no app is let out to Aina, by any of the names it is opened at」，`web/scripts/verify-app-sites.ts` | 有測試。Safari 的 `preconnect` 擋不住，見第 5 節 |
| A6 | 建置時執行 repo 裡的程式 | 只轉譯（`apps/bundle.ts`），設定檔只當檔案 | 建置的子程序鎖住自己，esbuild 有漏洞也開不了檔案和 socket（`isolate/confine.ts`） | `apps/build.test.ts`「the tool itself cannot read the disk」、`apps/git.test.ts`「hooks, filters and config inside the repo never run on the server」、`isolate/confine.test.ts`「account/avatar/child.ts: databases, restore points, keys, this process, the network, other programs」、「apps/build-child.ts: databases, restore points, keys, this process, the network, other programs」 | 有測試 |
| A7 | 沒經過人確認就開分頁到外部網站，把資料寫在網址裡帶出去 | APP 的 iframe 沒有 `allow-popups` 和 `allow-top-navigation`，網址交給外層頁面檢查，列出主機名稱和完整網址，人按了才打開（決定 26「連到別的網站」） | 人用 ⌘、Shift、中鍵按那支程式看不到的連結時：Chromium 的 `Connection-Allowlist`、WebKit 外層頁面的 `frame-src` | `core/app-frame.test.ts`「is not asked about when it is no web address, hides who it goes to, or is Aina’s」、「one question at a time, and only just after they pressed something」，`adapters/apps.test.ts`「asks the person about an outside address the app in its frame sends, and never about Aina’s own」，`web/scripts/verify-app-links.ts` 的「惡意的網址和別的出路」步驟（Chromium、WebKit） | 有測試。右鍵「在新分頁開啟」不經過確認 |
| A8 | 從封面得知打不開的 APP 叫什麼、有沒有上線，或沒有連結就拿到圖 | 首頁的卡片和其他動作一樣經過 `gate/gate.ts`，打不開上線版的人拿到預設的封面。分享的圖在連結自己的路徑底下，每次重查連結（`adapters/apps.ts` 的 `cover`） | 需要登入的 APP 沒有這個網址，頁面也不放 `og:` 標籤 | `adapters/app-cover.test.ts`「it goes with the version that is live, forward and back, and says nothing to whoever it is not open to」、「with a closed, an old or a guessed link the picture is as if there had never been an app」、「an app that asks for a login says neither its name nor what it looks like before it」、「pictures count for what visitors may ask for, and the drawing does not take it from the others」 | 有測試 |

### 檢視連結的訪客

決定 34。預設沒有任何連結，只有擁有者本人能建立。

| 編號 | 不能碰到什麼 | 由哪一層擋 | 失效時的第二層 | 測試 | 狀態 |
|---|---|---|---|---|---|
| V1 | 任何寫入，以及用到擁有者的身分 | 訪客是 `Visitor`，不是 `Session`，`Gate.open` 和 `invoke` 都不收。`Gate.visit` 只給能讀的 view（`gate/gate.ts`） | 能呼叫的動作是寫死的名單，裡面都只讀 | `adapters/shared.test.ts`「they are no session, so nothing that takes one can be used with them, and the gate only lets them look」 | 有測試 |
| V2 | 沒開放的動作，和別的專案 | 寫死的名單（`registry.ts` 的 `linkReads`、`actions/invoke.ts`） | `Gate.visit` 只開連結的那個專案 | `adapters/shared.test.ts`「the whole list of what someone with a link may call」、「every other action answers like one that does not exist, whatever is sent」、「what they ask about another project is not answered from the one they see」 | 有測試 |
| V3 | 範圍外的頁面、名稱和編號 | `gate/view.ts`，不在範圍裡的列都不存在。看得到的列提到別處時，由表的 `shown` 拿掉編號，每張有節點的表都要宣告，漏了編譯不過。文件裡連到範圍外頁面的連結只剩文字。作者自己打在文字裡的網址照樣顯示 | 沒有 | `adapters/shared.test.ts`「that page and what is under it, and nothing says there is more」、「the ids of rows and tables outside are left out too」、「a link in a page to the address of another stays when that one is shown too, and is only its words when not」、「an embed or a link in a page to one outside says only that there is nothing to see」、`tables.test.ts`「the tables whose rows are read as they are stored are these and no more」 | 有測試 |
| V4 | 沒用到的檔案（只有刪掉的資料表用到的也算沒用到）、舊版本、垃圾桶、上傳的人 | `gate/view.ts` 加上表的 `throughLink` | 沒有 | `adapters/shared.test.ts`「of a picture it shows the version in the page, and of a file in a cell the current one」、「every page, and the files only when they were ticked」、「of a database every table that is there, and nothing of a deleted one, its files included」 | 有測試 |
| V5 | 登入用的路徑。反過來，登入的 cookie 也打不開連結的路徑 | 每條連結一個 cookie，`Path` 只到自己（`adapters/http.ts`） | 兩邊各看各的 cookie | `adapters/shared.test.ts`「the cookie goes to that one link only, and neither cookie opens the other door」、「a browser with both sends both, and each address goes by its own」 | 有測試 |
| V6 | 從回應分辨連結是關掉的、不存在的，還是內容被刪掉 | 同一個 `not_found` | 沒有 | `adapters/shared.test.ts`「closed, never made and showing nothing any more all answer the same」 | 有測試 |
| V7 | 從紀錄、Referer 或搜尋引擎拿到連結 | 密鑰在 `#` 後面，`no-store`、`noindex` | 沒有 | `adapters/shared.test.ts`「nothing is written about a link, not even when it fails」、`verify-view-links.ts` 看過每個請求 | 有測試 |
| V8 | 拖垮伺服器 | 依花掉的時間限制，一次開始一個；還沒讀完的回應也有總量（`adapters/guest-budget.ts`，和 APP 的訪客同一份） | 沒有。不知道來源位址時，只算所有訪客的合計 | `adapters/shared.test.ts`「over it, a guest waits and people who are logged in do not」、「people who are logged in are answered between two of them, however many come at once」、「a class opening one page of a big project together sees every picture on it」、「behind a proxy each guest has a share of their own once it is declared, and until then only one for all」、「answers they do not read are held for so many bytes and no more, and given back when they go」 | 有測試 |
| V9 | 刪掉又救回來的頁面，連結跟著恢復 | 每次寫入後關掉已經不在的（`actions/view-links.ts` 的 `closeGone`） | 沒有 | `adapters/shared.test.ts`「deleting the page that is shared, or one above it, closes its link for good, and the history says so」、「undoing the page that is shared, or going back to before it, closes its link too」 | 有測試 |

### 平台自己的解析和計算

| 編號 | 不能碰到什麼 | 由哪一層擋 | 失效時的第二層 | 測試 | 狀態 |
|---|---|---|---|---|---|
| P1 | SQL 讀到別的表、檔案或專案 | 記憶體裡的複本（`sql/child.ts`），只收一句 SELECT（`sql/statement.ts:19-56`） | 子程序開不了任何檔案（`isolate/confine.ts`） | `kinds/database/sql.test.ts`「files, other projects, and databases it may not see」、`isolate/confine.test.ts`「sql/child.ts: databases, restore points, keys, this process, the network, other programs」 | 有測試 |
| P2 | 檔案、公式、Markdown 拖垮伺服器 | 逾時、記憶體和同時數量上限（`isolate/pool.ts`） | 說太多或格式不對的子程序立刻結束。aina 在 Linux 上從外面再看一次記憶體和閒置時的 CPU（`isolate/usage.ts`） | `isolate/pool.test.ts`「kills a job that never yields, without blocking this process, and works again after」、`isolate/confine.test.ts`「is ended when it says what no child says, or talks without being asked」、「is ended from outside when it holds too much or goes on after its job」 | 有測試 |
| P3 | 子程序看到機密的環境變數 | 只傳 `NODE_ENV`（`isolate/pool.ts`） | 讀不到 aina 的 `/proc/<pid>/environ` | `isolate/pool.test.ts`「the child sees no secrets in its environment」，第二層在 P4 的測試裡 | 有測試 |
| P4 | 解析器被攻破後碰到 `/data`、網路和其他程序 | 子程序收到內容前先鎖住自己：Linux 用 seccomp，macOS 用系統的沙盒（`isolate/confine.ts`、`isolate/seccomp.ts`、決定 33），並試過鎖得住 | 要用的檔案由 aina 逐一指名遞進去（`isolate/pool.ts` 的 `answer`），一個子程序只替一個人工作 | `isolate/confine.test.ts`「apps/build-child.ts: databases, restore points, keys, this process, the network, other programs」、「apps/drawing/child.ts: databases, restore points, keys, this process, the network, other programs」、「exports/child.ts: databases, restore points, keys, this process, the network, other programs」、「imports/child.ts: databases, restore points, keys, this process, the network, other programs」、「kinds/doc/markdown-child.ts: databases, restore points, keys, this process, the network, other programs」、「kinds/files/smaller/child.ts: databases, restore points, keys, this process, the network, other programs」、「kinds/sheet/engine-child.ts: databases, restore points, keys, this process, the network, other programs」、「sql/child.ts: databases, restore points, keys, this process, the network, other programs」、「nothing of it is out of reach for a process that is not locked in」、「a child is handed none of the databases, listeners and connections the server has open」、「a job reads the ones named with it and no others, whatever the job before it had」、「meets nobody else: it works for one owner only」、「a child with more threads than one step of the list can jump over」、「no job runs in a child whose own locks do not hold, whatever the trial found」，`isolate/seccomp.test.ts`「the same calls get through, however many threads the child has」 | 有測試 |
| P5 | 匯入的內容在網頁上執行 | 轉成文件時去掉（`imports/`），上傳的檔案不當網頁提供（`adapters/files.ts:16-37`） | `sandbox` 和 `default-src 'none'` | `imports/imports.test.ts`「Markdown, HTML and plain text become docs with nothing in them that could run」、`adapters/files.test.ts`「nothing uploaded is ever served as a page: every active type is a sandboxed, nameless download」 | 有測試 |
| P6 | 上傳的頭貼把解碼器攻破、撐爆記憶體，或原檔被存下來 | 解碼只在鎖住的子程序（`account/avatar/child.ts`），先看檔頭的格式和大小。存的是用像素重新做的圖，做不出來就退回（`account/avatar/remake.ts`） | aina 檢查交回來的是 256×256 的 WebP。鎖住和記憶體上限同 P2、P4 | `account/avatar/remake.test.ts`「a few bytes that claim to be huge are refused before anything is unpacked」、「the largest picture that is allowed fits in the memory a child may take」、「a photo becomes the square in its middle, 256 by 256, without the notes the camera left」、「what is not a PNG, JPEG or WebP is refused, whatever it calls itself」、「a damaged or empty picture is refused, and is not kept as it came」、`adapters/avatars.test.ts`「what cannot be opened changes nothing and is not kept」 | 有測試 |
| P7 | 看圖時把解碼器（含 libheif）攻破、撐爆記憶體，或縮圖讓看不到原檔的人看到 | 解碼只在鎖住的子程序（`kinds/files/smaller/child.ts`），先看尺寸，一個子程序只處理一個專案的圖，最多同時 2 張。先照原本的規則找到原檔，才看快取；等完再查一次（`adapters/files.ts` 的 `fileAnswer`） | aina 檢查交回來的是尺寸在範圍內的 WebP（`kinds/files/smaller/make.ts`）。鎖住和記憶體上限同 P2、P4 | `adapters/pictures.test.ts`「who may not have a file gets for a size what they get for a file that is not there」、「access taken back while a picture is being made is not answered with it」、「a guest gets a smaller one of the files their link shows, and of no others」、「its page gets a smaller one of what it may read, and nothing of the rest」，`kinds/files/smaller/smaller.test.ts`「a moving, broken or oversized picture has no smaller one」 | 有測試 |
| P8 | 一次性的頭貼上傳網址換到別人的頭貼、被重複使用，或在 token、AI 夥伴、persona 沒了之後還能用（決定 49） | 網址只有密鑰，換誰的在發出時就定了。收到請求就拿掉。讀內容前和存之前各重問一次（`actions/avatars.ts`） | 圖的處理同 P6。同時收的量和次數有上限 | `adapters/avatars.test.ts`「a one-time address takes one picture, for whoever asked for it, into no project」、「an address that may no longer be used, or what cannot be an avatar, leaves the picture as it was」、「pictures sent to such addresses are counted like any other change of avatar」 | 有測試 |
| P9 | AI 夥伴寫的 HTML 或圖片把畫圖的程式攻破、撐爆記憶體、讀到這台機器的檔案或連到外面 | 只在鎖住的子程序畫（`apps/drawing/child.ts`），不執行程式。圖片只有遞進去的那些，其他網址都不去拿 | aina 檢查交回來的格式、尺寸和大小（`apps/drawing/draw.ts` 的 `checked`）。鎖住和記憶體上限同 P2、P4 | `apps/drawing/drawing.test.ts`「it gets nothing from outside: not from the network, and not from a file of this machine」、「nothing in it runs」、「a page that breaks the drawing leaves the next one as it was」、「what a child gives is only taken when it is what it says it is」 | 有測試 |
| P10 | 沒登入的人拿到頭貼、看不到那個 AI 夥伴的人拿到它的頭貼，或頭貼被當成網頁執行 | 送圖和給網址用同一個查詢（`store/avatars.ts` 的 `seenBy`），只給登入的人（`actions/faces.ts` 的 `viewerOf`） | 固定的 `Content-Type`、`nosniff`、`sandbox` 和 `default-src 'none'`（`adapters/http.ts`） | `adapters/avatars.test.ts`「a person’s picture is for anyone signed in, an agent’s for those who share a project with its person」、「a person sets a picture, which is kept as a new WebP that no page can run」、「a picture comes with every name a person is shown, and with none an agent is」 | 有測試 |
| P11 | AI 夥伴畫圖時用檔案編號拿到別的專案或垃圾桶裡的圖，或把專案的圖放上公開的封面 | aina 先用 `liveFile` 檢查，看不到和不存在的回應相同，才把內容遞給子程序（`kinds/files/draw.ts`） | 封面只拿得到 repo 裡的圖，`file:` 一律當成外部網址（`apps/service.ts` 的 `ownCoverIn`） | `kinds/files/draw.test.ts`「one in the trash, one of another project and one that never was are all the same to it」、「whoever may only read cannot draw, and a stranger learns nothing」、`adapters/app-cover.test.ts`「one that cannot be drawn stops nothing, is said at the push and by get_app, and Aina’s stands in」 | 有測試 |

### 部署

| 編號 | 不能碰到什麼 | 由哪一層擋 | 失效時的第二層 | 測試 | 狀態 |
|---|---|---|---|---|---|
| D1 | aina 被攻破後拿到容器的 root | 降成 `PUID`（`docker-entrypoint.sh`） | `no-new-privileges`、`cap_drop: ALL` 只加回四項、`read_only`，能寫的只有 `/data`、`/tmp` 和兩個 socket 的資料夾（`compose.yaml` 的 `aina`） | `testing/compose.test.ts`「aina has exactly the rights it needs to start, and nothing to write in but its data and memory」、「the guide in %s gives those who start aina without compose the same rights」、`testing/containers.test.ts`「serves as the owner of the files, with no rights left and none to be had」、「can write in its data and in memory, and nowhere else, not even as root」、「took over a folder from before, whoever owned it and however closed it was, and no link led it out」、「cannot take over that folder without %s」、「needs none of them when it is started as the owner of the folder」 | 有測試 |
| D2 | 三個容器互相連線 | 各自的網路，只用 Unix socket（`compose.yaml` 的 `networks` 和 `volumes`） | socket 0600 | `terminal/compose.test.ts`「off until asked for, and nothing of /data but the work folders, no socket of Docker’s, no way in」 | 有測試 |
| D3 | 不用容器、直接執行時瀏覽器和 aina 分開 | 沒有。同一個使用者 | Chromium 的沙盒 | `browser/host.test.ts`「never runs without its sandbox: says so when the machine refuses one」 | 擋不住 |
| D4 | 主機上的其他使用者讀資料庫、還原點和主金鑰 | 建立時就是 0600，不跟 `UMASK`（`store/sqlite.ts`、`store/vault.ts`） | 放資料庫的資料夾最寬 0755，別人不能換掉檔案 | `store/modes.test.ts`「UMASK where %s: databases and the key are the owner’s alone, other files follow it」、`store/vault.test.ts`「the data folder gets a master key of its own once, readable by its owner only」 | 有測試。以前的版本建立的資料庫是 0644，使用說明有收緊的指令 |

### 刪除專案

| 編號 | 不能碰到什麼 | 由哪一層擋 | 失效時的第二層 | 測試 | 狀態 |
|---|---|---|---|---|---|
| R1 | 專案以外的檔案（刪除時） | 路徑只從 `project_deletions` 的編號組（`store/belongings.ts`），上一層要真的在 data 資料夾裡，連結只刪連結（`store/removal.ts`） | 還有別的程式會寫的資料夾，aina 不走進去：終端機和瀏覽器先確定停了再刪（`store/belongings.ts` 的 `by`） | `store/removal.test.ts`「a link inside is deleted, not what it leads to」、「the folder itself being a link: the link goes」、「a link on the way there leads nowhere: it is refused」、「nothing outside the data folder, and not the data folder itself」、`projects/delete.test.ts`「only what was deleted here is cleared: a folder aina.db does not know stays」、「where a program still runs something, aina deletes nothing itself and asks again」、`projects/delete-terminal.test.ts`「its commands end and its working folder goes, and another project keeps both」 | 有測試 |
| R2 | 刪掉的專案的內容 | 列在同一個交易刪掉，之後每個入口都是 `not_found`；檔案在背景清，沒清完會重試 | 提供服務的程式組不出已刪除專案的路徑（`store/paths.ts`） | `projects/delete.test.ts`「nothing is left: not a file, not a name, not a row, and not a byte in what stays」、「every way in answers as for a project that never was」 | 有測試 |
| R3 | 不是擁有者本人來刪 | 動作只限人、要擁有者、要封存、要名稱（`projects/actions.ts`） | 交易裡沒有第二次檢查身分，動作和交易在同一個同步段落 | `projects/delete.test.ts`「the owner in person, once it is archived, with its name」、「nobody else: not a member, an admin who is none, the owner’s agent, or a page」 | 有測試 |

### AI 夥伴和專案的狀態

決定 41：AI 夥伴預設可以改它主人的每個專案，所以私人和只讀是這裡唯一的限制。

| 編號 | 不能碰到什麼 | 由哪一層擋 | 失效時的第二層 | 測試 | 狀態 |
|---|---|---|---|---|---|
| H1 | 私人專案的內容，和它存在這件事 | `core/access.ts` 的 `decide()`，每個入口都經過 `gate/gate.ts`。在打開專案的檔案之前就回 `not_found` | 跨專案的列表和搜尋只用 `gate.readable` | `registry.test.ts`「nothing an agent calls says that a private project is there, nor opens its files」、`apps/git.test.ts`「a repo someone may not use answers exactly like one that is not there」 | 有測試 |
| H2 | 只讀專案的任何改動 | 同上，角色最高是「檢視」 | 沒有 | `registry.test.ts`「every action that changes something is refused in a read-only project, and nothing there changes」 | 有測試 |
| H3 | 自己放寬自己 | 改狀態和改單一 AI 夥伴能用哪些專案的動作都只限人，不在 MCP 工具表 | 沒有 | `members/member-agents.test.ts`「people see what they set and what the owner did; an agent is told nothing of it, nor may it change it」、`agents/projects.test.ts`「neither an agent, an app nor an automation changes what an agent may do」 | 有測試 |
| H4 | 擁有者設成私人或只讀之後，成員帶進來的 AI 夥伴照樣進來 | `decide()` 取兩人的設定裡較嚴的 | 沒有 | `core/access.test.ts`「private by its person or by the owner keeps an agent out, and read by either keeps it from changing」、`members/member-agents.test.ts`「a person’s setting is for their own agents, the owner’s for all, and the strictest of them holds」 | 有測試 |
| H5 | 改了狀態之後，已經開始的事繼續做 | 終端機和瀏覽器每秒重問 `Gate`；讀取在回答前再問；下載和 git 每 0.2 秒問（`core/streams.ts`）；自動化每次送出和重試前重問負責人的權限 | 沒有 | `kinds/terminal/terminal.test.ts`「losing develop, the project or the token stops what the agent runs」、「losing the right to it while the program is busy」、`kinds/browser/browser.test.ts`「taking it away ends what it is doing at once, and closes its tabs」、`kinds/database/sql.test.ts`「what a query found is not handed over once the project was made private while it ran」、`automation/permissions.test.ts`「a try that was waiting is not sent once the person who answers for it may no longer develop」、`apps/git.test.ts`「a pull and a push on their way stop when the project is made private %s」、`adapters/files.test.ts`「a download on its way breaks off when the project is made private %s, and goes on when it is only read-only」 | 有測試 |

### 還沒併入的功能

| 編號 | 誰不能碰到什麼 | 由哪一層擋 | 測試 | 狀態 |
|---|---|---|---|---|
| N1 | 指令的 git 不能碰到 Aina 的其他網址 | `terminal/door.ts` 只收三個 git 路徑 | `terminal/door.test.ts`「nothing else is behind that name, and nothing else is told to aina」 | 有測試 |
| N2 | 指令不能用別的專案的 repo | 鑰匙綁指令和專案，aina 再核對封印和權限 | `terminal/door.test.ts`「a key opens the repo only while its own command runs, and only from its own project」、`work-in-place.test.ts`「a command of one project asks nothing of another’s repo, whatever the program says」 | 有測試 |
| N3 | 密鑰不能被 AI 夥伴、成員和紀錄看到 | 平台代發，加密存放 | `automation/secrets.test.ts`「no secret is written anywhere readable: not in a file, a restore point, history, an error or the log」 | 有測試 |
| N4 | 平台代發的請求不能到內網和 aina | `programs/dial.ts`，和瀏覽器、終端機的代理是同一份 | `actions/outbound.test.ts`「this machine, the network inside, cloud metadata and aina itself are out of reach, by address and by name」 | 有測試 |
| N5 | AI 夥伴不能從開發者工具看到人控制時的內容 | 密碼和人控制時的內容不進紀錄（`browser/devtools.ts`） | `browser/devtools.test.ts`「never lets an agent read what happened while the person was in control」 | 有測試 |
| N6 | AI 夥伴和 APP 不能改伺服器設定 | 只限管理員本人 | `admin/settings.test.ts`「only an admin, in person: to everyone else the settings do not exist」、「no app a person has open can ask for them」 | 有測試 |
| N7 | APP 不能碰到別的 APP 和人的檔案 | 每個 APP 只看得到自己的資料夾（`gate/view.ts` 的 `appFolder`），寫入時 `changes/committer.ts` 再查一次。走 `/app/<名稱>/_aina/`，身分從 `auth/apps.ts` 的憑證來（決定 25） | `adapters/app-files.test.ts`「files of people and of other apps are not there to read, list, rename, delete or replace」，`web/scripts/verify-apps.ts` 的「惡意 APP」步驟（`file-*`、`upload-*`，之後檢查檔案庫沒有被動過）。檔案的簽章網址只能讀一個檔案、有期限：`adapters/apps.test.ts`「a document, a sheet and a file it declared are read through its own address」 | 有測試 |
| N8 | 套件的 `install` 腳本不能在伺服器執行 | 決定 32，自己讀 lockfile，不跑 pnpm | `apps/packages/packages.test.ts`「.npmrc, pnpmfile, workspace settings and scripts change nothing and never run」 | 有測試 |

## 3. 接在一起時

兩個功能都在時才會出現的情況。測試欄有名稱的已經存在，其餘是要補的。

| 編號 | 哪兩個 | 預期結果 | 要有的測試 | 狀態 |
|---|---|---|---|---|
| C1 | 同源的 APP 和 Aina 的登入 | APP 在 `/app/<名稱>/`，用 CSP `sandbox` 變成不透明來源。WebKit 仍會帶上 Aina 的 cookie（決定 26），所以 Aina 的所有路由都拒絕 `Origin: null` 和跨站請求。平台自己出錯的 500 也帶同樣的標頭 | `adapters/apps.test.ts`「Aina answers no page without an origin, to read or to write, not even with the login」、「nothing at all goes out under /app/ without it」，`adapters/app-reach.test.ts`「a request that an outside site sends back to Aina does nothing, not even with the login」，`web/scripts/verify-apps.ts` 的「惡意 APP」步驟（三種瀏覽器） | 有測試 |
| C2 | 同源的 APP 和另一個 APP | 每個 APP 的 CSP 只准自己的路徑，token 只能用在自己的 APP 和版本 | `adapters/apps.test.ts`「it opens neither Aina, nor another app, nor another version」，`web/scripts/verify-apps.ts` 的「惡意 APP」步驟（`other-app`、`other-app-api`） | 有測試 |
| C3 | APP 上傳的檔案和同源的 `/app/` | HTML 和 SVG 只能下載，不能變成 Aina 來源的網頁。檔案庫的檔案也不會以程式的類型送出，所以 APP 不能把它當程式載入 | 檔案庫的檔案：`adapters/apps.test.ts`「a document, a sheet and a file it declared are read through its own address」。APP 自己上傳的：`adapters/app-files.test.ts`「what someone uploaded never runs as the app: only pictures, sound and video are shown」，`web/scripts/verify-apps.ts` 的「惡意 APP」步驟（`own-script`、`own-html`、`own-html-says`） | 有測試 |
| C4 | 開發模式的 Vite 和終端機使用者 | 同專案的任何指令都能換掉畫面。也能讀到畫面讀得到的資料，和拿走頁面的 token。所以只能讀，只給可以在終端機執行指令的人，和 APP 用同一套 CSP，token 最多 2 小時 | `adapters/app-dev.test.ts`「a developer sees it in the same confinement as a build, reading only」、「it shows the files the app keeps, as the live version saved them, and keeps none itself」、「nothing else of what the server says gets through: no page, no redirect, no script by another name」、「its modules come under a key, each after what closes WebRTC, and lead to the others under it」、「all of it ends when %s」三項、「when the project is deleted its updates end, and its address is one that never was」。`terminal/host.test.ts`「is asked for a path and says what is there; of its headers only the kind of content comes back」、「another project at the same port of this machine is not taken for it」。`adapters/app-dev.test.ts`「it writes nothing: the server refuses, whatever the page asks for」、「what it was given to work with ends after two hours, however busy it is; its modules go on」、「it ends when the person logs out, on that computer only」、「after a push the open page goes on, and what the new version no longer declares is gone at once」。真的瀏覽器由 `bun run --cwd web verify` 在 Mac 上跑 `web/scripts/verify-app-dev.ts`，不算在 `test:isolation` 裡 | 有測試 |
| C28 | 開發模式的 Vite 和整個 Aina | 專案的程式不停地送更新、送很大的檔案、不回答，都只影響自己的專案：太多就斷線，還沒送完的有總量，卡住的讓路 | `terminal/host.test.ts`「one that says too much is hung up on, and nobody else waits for it」、「one message that never ends is not kept until it does」、「so many are asked for at once, and one that is stuck does not keep the rest waiting」、「one nobody waits for any more gives its place up at once」。`adapters/app-dev.test.ts`「answers nobody reads take a share of the room and no more, and give it back」、「an answer that grows too large with its addresses is refused, and so is one that was」、「a page that talks without end is hung up on, and one that is told more than it takes」。`core/flow.test.ts`「one owner gets its share of the room, all of them no more than there is, and it is given back once」 | 有測試 |
| C5 | 開發模式和分享連結 | 訪客永遠打不開 `dev`，拿分享連結的 token 和鑰匙去也不行 | `adapters/app-dev.test.ts`「to everyone else there is nothing, with the live version and its link open to them too」 | 有測試 |
| C6 | git 通道和 Aina 的其他網址 | `aina.internal` 只有三個 git 路徑和 `/npm/`（C8）。直接連 `AINA_ORIGIN` 仍被擋 | N1 的測試、`terminal/door.test.ts`「git goes through from the very command that cannot reach Aina itself」 | 有測試 |
| C7 | git 通道和平台代發 | `programs/reach.ts` 的 `byName` 把 `aina.internal` 一律當成 Aina 自己，查名稱之前就拒絕，管理員開放了也一樣。只有終端機的代理另外拿到 `inner`，才會接到 git；`programs/dial.ts` 不知道有這扇門 | 終端機：`programs/proxy.test.ts`「the name for Aina inside a work folder is closed, except where a proxy is told it leads」。瀏覽器：`browser/host.test.ts`「reaches nothing inside the network」。平台代發：`actions/outbound.test.ts`「the name that stands for aina inside a work folder is closed here, wherever it leads and whatever is opened」，`automation/secrets.test.ts`「no secret goes to the name that stands for aina inside a work folder」 | 有測試 |
| C8 | 套件通道和對外連線 | 走同一扇門的 `/npm/`。只收沒有查詢字串的 GET 和 npm 的兩種路徑，不開放 `registry.npmjs.org`。要有還在執行的指令的鑰匙，aina 每次重新檢查「開發」、暫停、封存和登入，npm 回答後再檢查一次。額度和推送共用。一個專案同時最多 6 個，不佔 git 的份，其餘排隊；沒讀走的內容有總量 | `terminal/door.test.ts`「packages are added though no site is open, and the lockfile is the one npm would give」、「that way leads to packages and nowhere else」、「the key is good while its own command runs, and only in its own project」、「many at once wait for their turn, and git still gets through」。`work-in-place.test.ts`「its person made the project read-only: refused at once, and also what npm was already asked for」、「its person made the project private: refused at once, and also what npm was already asked for」、「the owner made the project private: refused at once, and also what npm was already asked for」、「out of the project: refused at once, and also what npm was already asked for」、「no token: refused at once, and also what npm was already asked for」、「paused: refused at once, and also what npm was already asked for」、「no terminal: refused at once, and also what npm was already asked for」、「archived: refused at once, and also what npm was already asked for」、「names npm does not know count together with those of pushes, and the command is told why」。`apps/packages/mirror.test.ts`「nothing else npm has, nor anywhere but npm: aina does not even ask」、「few names npm does not know, however many at once, each project for itself」。全部接起來：`web/scripts/verify-work-in-place.ts` | 有測試。名稱本身仍能帶出一點資料，見決定 32「擋不住的」 |
| C9 | 套件和 APP 的建置 | 子程序在記憶體裡解開別人的壓縮檔。版本和雜湊不符時建置失敗。下載由 aina 做，lockfile 裡的名稱會送到 npm，每個專案每小時最多 30 個 npm 沒有的、3,000 次請求（`apps/packages/npm.ts`）。子程序鎖住了（決定 33），只拿得到這次建置的壓縮檔，用 `read` 逐一遞進去（`apps/build.ts`）。關不住時整個建置停用，也不問 npm | `apps/packages/packages.test.ts`「a file that is not the one in the lockfile is not used, and not kept」、「no path leads out of the package, and nothing is written but the file npm sent」、「links are left out, so they lead to nothing」、「one that unpacks to too much, has too many files, or is broken」、「a lockfile full of made-up names tells npm few of them, and commands have no more after it」；`isolate/confine.test.ts`「every feature that needs a child says so, does nothing, and the rest works」（有 lockfile 的 repo：假 npm 沒收到請求，沒有存下任何壓縮檔） | 有測試 |
| C10 | 套件和工作資料夾 | `pnpm` 預設不執行套件的安裝腳本。AI 夥伴自己允許後，它是專案裡的一般指令，用同一個使用者、同一個隔離。每個專案自己的 store 和鎖，不共用 | `terminal/door.test.ts`「what a package wants to run while it is installed does not run, and that is said」、「packages are added though no site is open, and the lockfile is the one npm would give」（另一個專案什麼都沒有）。允許後和其他指令同一條路，靠第 2 節終端機那幾列的測試 | 有測試 |
| C11 | APP 後端和內網清單 | 後端沒有網路，只能請平台代發。終端機勾選的內網位址不會自動開給後端 | `actions/app-connections.test.ts`「a name is judged by the address it leads to now, and that address is the one connected to」，`web/scripts/app-backend-docker.ts` 用真的容器連到開放過的位址 | 有測試 |
| C12 | APP 後端和終端機指令 | 不同的使用者，指令讀不到後端的程式和記憶體 | `backend/apart.test.ts`「the commands of a project can do nothing to a running backend, nor open the socket to aina」、「a backend reads and writes nothing that is not its own」 | 有測試 |
| C13 | 分享連結的訪客和後端密鑰 | 訪客預設叫不到後端。擁有者開啟後，也只能用標為 `project` 的金鑰 | `adapters/app-backend.test.ts`「an app with none answers api/ like any address that is not there, and visitors are told the same」。讓擁有者開啟這件事還沒做 | 預設擋住，有測試 |
| C14 | 分享連結的訪客和資料庫、檔案 | 只能讀宣告過、擁有者也在清單上看過的節點，檔案只有目前的版本。APP 自己的資料夾和整個檔案庫各是清單上的一項，沒同意的連檔名和編號都看不到（型別 `VisitorScope`）。不能上傳。能呼叫的動作是一張寫死的名單，其他都和不存在一樣 | `adapters/app-access.test.ts`「opens it without an account, and reads what it declared」、「changes nothing, and no other action is there」、「a version that declares more shows them no more until the owner has seen it」、「gets nothing that was in the trash when the owner agreed, however it comes back」、「gets a file as it is now, and no version from before」，`adapters/app-files-visitors.test.ts`「they are told of no file until the owner has seen that there are some and agreed」、「they keep nothing: no upload begins, goes on or ends for them, and nothing is renamed or deleted」、「the library is a matter of its own: with both agreed each list says what it should, and a version that asks for it waits」、「an app that declares the library lists its own files before it has any, so they are not asked about twice」 | 有測試 |
| C24 | 分享連結和 AI 夥伴、APP | 只有擁有者本人能開放。AI 夥伴和 APP 改不了設定，測試分頁也打不開連結 | `adapters/app-access.test.ts`「only the owner in person changes it」、`apps/try-out.test.ts`「what is live goes by who it is open to, and the link of an app is not for a tab」 | 有測試 |
| C25 | 分享連結的訪客和其他人的速度 | 訪客用掉的時間有上限，每個位址和全部合計各一份。SQL 和公式的名額所有訪客合算一個人 | `adapters/guest-budget.test.ts`「work is counted by the time it takes, for one address and for all together」、「many sent at once do not all get in before the first is counted, and others get a turn between them」、`adapters/app-access.test.ts`「what visitors ask for is counted by the time it takes」、`isolate/pool.test.ts`「one owner's slow jobs leave a slot for everyone else」 | 有測試 |
| C26 | 分享連結和 Aina 的其他資料 | 連結猜不到，錯的、換掉的和關掉的連結都和不存在的 APP 相同。訪客的 token 開不了 Aina，也開不了同一個 APP 給成員的網址。撤銷、倒回、救回刪掉的 APP 都不會重新開放 | `adapters/app-access.test.ts`「with a wrong, an old or a closed one there is nothing, as for an app that never was」、「through a deletion that is taken back, an undo, and a rewind to when it was open」、「the link rests while the project is archived」、「the link goes with the owner who gave it out」 | 有測試 |
| C27 | 套件和開放設定 | 打不開 APP 的成員看不到它用了哪些套件。有連結的訪客只拿得到打包好的 APP，沒有網址通到套件的存放處或 npm。 | `apps/app-packages.test.ts`「only who may open the app sees what it is made of; someone with its link gets the app and nothing about npm」 | 有測試 |
| C15 | 瀏覽器登入狀態和 AI 夥伴 | AI 夥伴能用人登入過的網站，看不到密碼，送出要核准 | 和 B4、B5、B6 相同：`browser-live.test.ts`「the person signs in for the agent, and the password stays with them」、`browser/host.test.ts`「an agent pastes nothing: the clipboard may hold what the person copied」、「holds back buttons that send something, however they are reached」 | 有測試 |
| C16 | 瀏覽器和 APP 的網址 | 一般分頁打不開 `/app/`，只有測試分頁可以開自己的 APP。一張票只開一個位置，上線版的票開不了預覽版。分頁裡的 token 在 HTTP 上和別的分頁沒有用 | `apps/try-out.test.ts`「its address stays closed in every other tab, and its tab is for nothing else」、「a tab is for one address: the live one opens no preview under it, nor a preview another」、「what a tab’s page was given is worth nothing over HTTP or in another tab, nor a person’s in a tab」 | 有測試 |
| C32 | AI 夥伴試 APP 的分頁和外部網站 | 只連得到這一版宣告而且擁有者開著的，關掉後下一個請求就連不到。連線不帶也不收登入資料，不跟著轉址，人接手和暫停時不送 | `apps/try-out-sites.test.ts`「what is closed, never asked for, inside the network or another kind of address is not asked at all」、「once the owner closes a site, the tab that is open gets nothing more of it」、「a site is told neither who asks nor from where, and leaves nothing behind」、「nowhere a site sends it on to is asked, whether open or not」、「nothing leaves while the agent is paused or a person has the tab, and it goes on afterwards」 | 有測試 |
| C17 | 開發者工具和密碼 | AI 夥伴讀到的網址、標頭和 console 都遮掉密碼和 token | `browser/devtools.test.ts`「tells an agent nothing of what a website sent or was sent」、`browser/devtools-mask.test.ts`「a password, however the page wrote it」。APP 的 bearer token 要加進遮罩測試 | 有測試，APP 的 bearer token 除外 |
| C18 | webhook 內容和 AI 夥伴 | webhook 收到的內容不會主動送給 AI 夥伴。它自己用 `get_run` 讀時，工具說明寫明是外部資料，AI 夥伴的權限不變 | `automation/webhooks.test.ts`「the tool that reads what arrived says it is from outside and not instructions」 | 有測試。提示注入擋不住 |
| C19 | 主金鑰和解析用的子程序 | 匯入一個檔案不能讀到 `/data/master.key` | `isolate/confine.test.ts`「imports/child.ts: databases, restore points, keys, this process, the network, other programs」，其他種類同 P4。金鑰是模擬的檔案。`main.ts` 的啟動檢查會試 `/data` 最上層的每個檔案，所以真的金鑰也在裡面 | 有測試 |
| C20 | 在畫面改網址和「不能連 Aina」 | 管理員改網址後，瀏覽器、終端機、自動化和密鑰立刻擋新的，也繼續擋舊的到程式重新啟動。正在連的會中斷 | `programs/proxy.test.ts`「told a new address of Aina’s while it runs, it refuses that one too, and goes on refusing the old」、`terminal/host.test.ts`「told a new address of Aina’s, it closes that one too, opened and listed or not, and the old one stays closed」、`admin/settings.test.ts`「automations reach no address Aina was just given, nor one it had, and their webhooks carry the new one」、`actions/outbound.test.ts`「a request on its way ends when its address is closed or becomes one of Aina’s own, and one that was trusted at the start goes on」 | 有測試 |
| C21 | 連接 AI 夥伴的核准頁和 APP | APP 不能替人按核准，也打不開核准頁 | `adapters/apps.test.ts`「Aina answers no page without an origin, to read or to write, not even with the login」（`/connect`、`agents.open_connection`、`agents.approve_connection`），`adapters/connect.test.ts`「a web page an agent made cannot call any of it」 | 有測試 |
| C22 | 檔案庫、終端機和瀏覽器上傳 | 指令的成果可以經由檔案庫，由 AI 夥伴在瀏覽器上傳。允許清單管不到這條路 | 上傳後的送出按鈕要核准，`browser/host.test.ts`「holds back buttons that send something, however they are reached」 | 擋不住，只剩核准 |
| C23 | 網站圖示的網址和同源的 APP | APP 不能用圖示知道本人去過哪些網站。APP 的 CSP 不准載入 Aina 的網址，伺服器也拒絕沒有來源和跨站的請求。真的有的圖示和編造的代號，APP 得到的結果一樣。代號也猜不出來（B9） | `browser-live.test.ts`「the person’s own tabs, and the icons in them, are theirs alone」、`adapters/apps.test.ts`「Aina answers no page without an origin, to read or to write, not even with the login」，`web/scripts/verify-apps.ts` 的「惡意 APP」步驟（`icon-…`，三種瀏覽器） | 有測試 |
| C29 | 檢視連結和同源的 APP | 訪客的 cookie 只到自己的連結。APP 的頁面沒有來源，就算瀏覽器帶上那個 cookie，`/api/shared/` 也不回應。`/share` 的 `frame-src` 只有連結的檔案，框不了 APP，其他頁面也框不了連結的檔案 | `adapters/shared.test.ts`「an app, whose page shares the address of Aina, reads nothing even with the cookie」、「its page frames files of links and nothing else, and no other page frames those」 | 有測試 |
| C30 | 檢視連結和 APP 的分享連結 | 拿著其中一種，在另一種的網址打不開任何東西，回應和亂猜的連結相同。能呼叫的動作各有一份名單。兩種訪客共用一份時間額度，換一種連結不會多拿。刪除專案、轉移擁有者時，兩種都關閉 | `adapters/app-access.test.ts`「is not someone with a view link: neither link opens anything where the other does」、「over it they wait, whatever they ask, and people with an account do not」，`projects/delete.test.ts`「every way in answers as for a project that never was」，`adapters/shared.test.ts`「giving the project to someone else closes every link, for good」 | 有測試 |
| C31 | 自動化和 APP 的後端 | 自動化只執行上線版，用負責人的權限，不超過「使用」和 `aina.json`，看不到不給 AI 夥伴看的內容，也不用任何人自己的金鑰。每個自動化一個程序。人和 AI 夥伴不能直接叫上線版的 `scheduled()`，畫面也送不進上線版的 `/api/hooks/`，所以假造不了驗過簽章的事件 | `actions/app-scheduled.test.ts`「it runs as whoever answers for it, in a process of its own and with nobody’s own key」、「a person cannot start it on the live version, and on a preview it changes nothing」、`adapters/app-backend.test.ts`「a page cannot make up a webhook’s event, however it writes the path; a preview may try it」、`automation/apps.test.ts`「what is taken back half way ends the run there」、「an agent may set one up for an app it can see, and is told of no other」 | 有測試 |

## 4. 預設值和失敗時的行為

| 編號 | 情況 | 結果 | 測試 | 狀態 |
|---|---|---|---|---|
| F1 | 沒有瀏覽器服務或 Chromium | 不提供瀏覽器，並說明原因 | `browser/host.test.ts`「says so when there is no Chromium」 | 有測試 |
| F2 | 主機不讓 Chromium 開沙盒 | 不提供瀏覽器，不會改成沒有沙盒 | `browser/host.test.ts`「never runs without its sandbox: says so when the machine refuses one」 | 有測試 |
| F3 | 沒有終端機服務 | 不提供終端機，macOS 也要明講才開 | `terminal-rules.test.ts`「no terminal unless it is asked for by name, also where it could run」 | 有測試 |
| F4 | 終端機啟動檢查沒過 | 不執行任何指令 | `terminal/host-counts.test.ts`「without a passed check nothing is started, for nobody」 | 有測試 |
| F5 | compose 沒有指定 profile | 瀏覽器和終端機的服務都不啟動 | `testing/compose.test.ts`「the browser is off until asked for, sees nothing of /data but the profiles, and nobody can reach it」、`terminal/compose.test.ts`「off until asked for, and nothing of /data but the work folders, no socket of Docker’s, no way in」 | 有測試 |
| F6 | 子程序逾時、當掉或太忙 | 這次失敗，不會改在 aina 裡算 | `isolate/pool.test.ts`「kills a job that never yields, without blocking this process, and works again after」 | 有測試 |
| F7 | APP 的回應少了隔開用的標頭 | 不送出去 | `adapters/apps.test.ts`「nothing at all goes out under /app/ without it」 | 有測試 |
| F8 | 沒設 `AINA_ORIGIN` | 只回應 localhost | `adapters/http.test.ts`「without AINA_ORIGIN, a name rebound to this machine reads and writes nothing; localhost on the port works」 | 有測試 |
| F9 | 沒有人告訴終端機或瀏覽器程式 Aina 的網址，或有一項讀不懂 | 不執行指令，也不開網頁，畫面說明要設什麼。aina 連上告訴它之後才開始提供。自動化和密鑰也不送出 | `terminal/host-counts.test.ts`「without an address of Aina’s nothing is started, for nobody」、「told later where Aina is, it is offered from then on, and the log says so once」、「one address in its own settings that cannot be read, and what aina says does not make up for it」、`browser/host.test.ts`「opens nothing without an address of Aina’s to keep it from」、「told later where Aina is, it opens pages from then on; one address it cannot read closes it again」、`programs/proxy.test.ts`「no address of Aina’s, or one that cannot be read, counts as knowing none」、「nothing at all while nobody said where Aina is」、`actions/outbound.test.ts`「not knowing every address of Aina’s, nothing goes out, and it says why」 | 有測試 |
| F10 | 三個容器拿到不同的 `AINA_ORIGIN` | aina 連上時會送來自己現在的網址，程式把它和自己環境變數裡的一起擋。`compose.yaml` 的三個服務共用 `x-shared` 和 `.env` | `terminal/host.test.ts`「told a new address of Aina’s, it closes that one too, opened and listed or not, and the old one stays closed」、`testing/compose.test.ts`「where Aina is stands in one place, and whoever changes it there tells all three」 | 有測試 |
| F11 | aina 的子程序關不住 | 停用匯入、匯出、APP 建置、SQL、公式、Markdown、換頭貼、圖片縮圖、APP 的封面和畫圖，紀錄寫原因和修法。封面的位置顯示圖示。其他照常 | `isolate/confine.test.ts`「no job runs when one child says so, or when the trial shows that a lock does not hold」、「Aina starts and serves, and its log says what is off, why, and what to do」、「every feature that needs a child says so, does nothing, and the rest works」 | 有測試 |
| F12 | `aina` 容器沒有額外限制（自己寫的設定檔或 `docker run`） | 照常啟動，第二層就沒有了。使用說明的每一個指令和 Unraid 的欄位都有寫 | `testing/compose.test.ts`「the guide in %s gives those who start aina without compose the same rights」 | 擋不住，只有使用說明 |
| F13 | 主金鑰遺失或換掉 | 密鑰用不了，也不會送出去，伺服器照常啟動 | `store/vault.test.ts`「with the key lost the server starts, names what has to be entered again, and takes it」、`automation/secrets.test.ts`「with another master key nothing is sent, and each says that it has to be given again」 | 有測試 |
| F14 | APP 沒有開放設定，或讀不到 | 只有擁有者和「開發」以上的人能打開 | `adapters/app-access.test.ts`「until its owner says otherwise, only they and the developers; to others nothing is there」 | 有測試 |
| F15 | `/data` 的擁有者沒有全部改好 | aina 不啟動，下次啟動接著改 | `testing/containers.test.ts`「what was left halfway is found at the next start, and what cannot be given away stops it with a reason」 | 有測試 |
| F16 | aina 的編號和終端機的專案相同，或兩個專案的編號相同 | entrypoint 不啟動，終端機在執行任何指令之前改發新的編號 | `testing/containers.test.ts`「a number that cannot be aina’s stops it before anything is touched, and says which and why: %s=%s」、`terminal/host.test.ts`「two projects are never one user, nor is one of them aina: %s」、`terminal/users.test.ts`「a number that is another project’s, aina’s or nobody’s to have is not kept」 | 有測試 |
| F17 | 沒有開終端機、專案封存、沒有開發伺服器 | 前兩種 `/app/<名稱>/dev/` 和不存在的網址相同。第三種只告訴開發者怎麼啟動 | `adapters/app-dev.test.ts`「without a server they are told how to start one」、「all of it ends when %s」 | 有測試 |

## 5. 擋不住的，寫給使用者看

- **AI 夥伴讀得到的，就可能離開 Aina。** AI 夥伴在 Aina 外面執行。終端機的允許清單只管指令，不管 AI 夥伴自己。不想外流的節點請設成不給 AI 夥伴看。
- **允許一個能上傳的網站，就等於允許把工作資料夾送出去。** GitHub 就是這種網站。
- **網頁、檔案和 webhook 裡的文字可能騙到 AI 夥伴。** Aina 會標明那是外面來的，但不能保證它不照做。能做的範圍只到它原本的權限，瀏覽器裡的送出要你核准。
- **同一個專案的圖片可能遇到同一個做縮圖的子程序。** 子程序是一個專案一個，不是一個人一個（決定 80）。某張圖攻破了解碼器時，之後在同一個子程序裡做的圖它都讀得到、改得了做出來的結果，包括這個人看不到、同一專案裡別人的圖。它仍然開不了檔案、連不到網路，碰不到別的專案。
- **同一個專案的指令彼此不隔開。** AI 夥伴寫的程式看得到你在 shell 裡正在處理的東西。不要在那裡輸入密碼。
- **別的專案看得到正在執行的程式和它的參數。** 密碼請放在檔案或環境變數。
- **Safari 不能完全關住惡意的 APP。** 它可以要瀏覽器先連到某個主機，用主機名稱夾帶幾十個字出去，多連幾次就能送更多。Chrome 和 Edge 擋得住。Firefox 在決定 26 的實驗裡沒有連，v0.1 不再測。DNS 查詢沒有測過。Safari 16.3 以前的版本更關不住：APP 可以把資料放進網址送出去。APP 讀得到的只有它宣告過、AI 夥伴自己也看得到的節點。
- **拿到分享連結的人都能打開 APP。** Aina 不知道他是誰，也擋不住他再轉給別人。連結也會留在反向代理的存取紀錄裡。覺得外流了就換一個連結。APP 列出來的資料他全都讀得到，不只畫面上看到的那些。
- **WebRTC 是平台的程式關掉的，不是瀏覽器的規則。** 只有 Chromium 有規則。Safari 和 Firefox 靠平台放在 APP 最前面的程式把它拿掉，前提是 APP 頁面裡能跑的程式都由平台送出：上線版是平台打包的那一支，開發中的每一支前面都加上這段。
- **APP 裡的套件和 APP 有一樣的權限。** 詳細資訊會列出套件，但 Aina 不檢查有沒有惡意。
- **Aina 有另一個公開名稱時，指令連得到那個名稱。** 沒有登入就讀不到資料。
- **開放整個內網網段時，指令也連得到那裡的其他服務。** 請只開放單一位址和埠。
- **瀏覽器程式把每個人的登入狀態放在同一個系統帳號底下。** 有人攻破 Chromium 的沙盒時，其他人的登入狀態也有危險。
- **主機的核心沒有 seccomp 時，不能匯入、匯出、建置 APP、查 SQL、算公式和寫 Markdown。** 有些 Synology 是這樣。
- **管理員看得到伺服器上的所有檔案。** 主金鑰擋得住只拿到資料庫檔案的人，擋不住能登入主機的人。

## 6. 缺口，由重到輕

| 編號 | 缺口 | 在哪裡 | 誰修 | 最小的修法 | 要補的測試 |
|---|---|---|---|---|---|
| G1 | 已修好（決定 33）。匯入、匯出、建置、SQL、公式和 Markdown 的子程序在收到內容前先鎖住自己。還沒鎖的是 `git`：`git push` 送來的 pack 由 aina 啟動的 `git` 解開，`git` 自己有漏洞時沒有第二層 | `feat/confined-children` | 已完成 | `git` 另外處理，v0.1 先寫明 | P4、C19 |
| G2 | Linux 上，AI 夥伴可以按 Control+V 貼出人複製過的內容，例如從密碼管理員複製的密碼 | main | 已修，見 B5 | 不用再做 | 已有 `browser/host.test.ts`「an agent pastes nothing: the clipboard may hold what the person copied」 |
| G3 | `aina` 容器沒有 `no-new-privileges`、`cap_drop` 和 `read_only`。瀏覽器和終端機都有 | main 的 `compose.yaml` | 已修。四項權限是一項一項拿掉試出來的，少一項就接不了別人的資料夾 | 加 `no-new-privileges`、`cap_drop: ALL`，只加回啟動時換擁有者和換使用者要的權限。`read_only` 加上 `/tmp` 的 tmpfs（推測，要用舊的資料夾試一次升級） | 比照 `terminal/compose.test.ts` 列出 `aina` 剛好需要的權限 |
| G4 | 終端機的 Linux 隔離測試不在 `bun run test` 裡，repo 也沒有 CI。amd64 沒跑過。沒有 Chromium 時瀏覽器測試會跳過而不是失敗 | main | 已有指令 `bun run --cwd server test:isolation`，做法和 amd64 的結果寫在前面的「一次跑完所有隔離測試」 | 加一個指令，把所有隔離測試放在一起跑，任何一個跳過就算失敗 | 那個指令在 amd64 容器裡跑過，結果寫進這份文件 |
| G5 | 瀏覽器容器的使用者、capability、seccomp、唯讀和掛載範圍沒有測試，改壞了不會有人知道 | main | 已修，見 B1 | 只加測試 | 讀 `compose.yaml`，確認只掛 `/data/users`、`cap_drop: ALL` 和 seccomp 檔 |
| G6 | 已接好：連線的程式只有 `programs/dial.ts` 一份，`inner` 只給終端機的代理 | main | 已修，見 C7 | 不用再做 | C7 |
| G7 | 已補上：開發模式只轉送狀態碼、內容種類和內容，轉址變成 502 | 決定 38 | 不用 | 不用 | C4、C5 |
| G8 | 已補上：終端機裡的 `pnpm` 接到平台的套件通道 | 決定 32 | 不用 | 不用 | C8、C9、C10 |
| G9 | 已補上：`verify-apps.ts` 的「惡意 APP」步驟在 Chromium 和 WebKit 都跑。沒裝 WebKit 時只跑 Chromium，結果會寫明。v0.1 不再測 Firefox，最後一次是決定 26 的 153 ESR | main | 升級瀏覽器或改 `app-policy.ts` 的人 | 加 `VERIFY_ENGINES=webkit` 再跑，沒有 WebKit 就失敗 | 兩種瀏覽器都拿不到 Aina 的資料 |
| G10 | 終端機和瀏覽器不知道 Aina 的網址時，不會停用。改網址後有沒有立刻擋住，也沒有測試 | main 和 `settings` | 已修，見 T6、B2、C20、F9 和 F10 | aina 一連上就先送網址，沒有收到任何網址時不提供 | C20 和 F9 |
| G11 | APP 後端做好了，見 K1 到 K16、C11 和 C12。訪客用後端（C13）只有預設擋住，開放的部分還沒做 | 決定 28 | 之後的分支 | 照決定 28 | C13 |
| G12 | Aina 的公開別名認不出來（`programs/reach.ts` 的 `byAddress`）。CONNECT 裡面也不檢查，同一個 CDN 上的其他網站可能連得到（推測） | main | 不修，寫在[終端機的說明](../guide/terminal.md#可以連到哪裡) | 不用 | 不用 |
| G13 | README 有幾處和實際不同 | main | 已改好，說明搬到 `docs/guide/` | 不用 | 不用 |

### 和使用者規則不完全相同的地方

- 規則 1 說能掛載的只有 app/、files/ 和暫存區。終端機容器掛的是整個 `/data/workspaces`，再用使用者編號隔開。files/ 沒有掛載，由平台複製。Agent 的指令因此仍然碰不到四個資料庫檔（T1），但專案之間靠的是使用者編號，不是掛載。
- 瀏覽器容器掛的是所有人的 `/data/users`。規則沒有提到瀏覽器。

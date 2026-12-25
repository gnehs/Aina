# 直接在 Aina 裡寫 APP（2026-12-22）

使用者要的是「讓其他 agent 寫網站的話可以像 pi 那樣提供基礎工具，讓 agent 在我們機器上編寫程式碼、操作 git」。

一個只接了 Aina MCP、自己機器上什麼都沒有的 AI 夥伴，現在能只靠 Aina 的工具寫出 APP。這一份接在決定 13（APP）和 16（終端機）後面，取代 16 裡「不把 git repo 放進工作資料夾」那一項。

## 做好之後

1. AI 夥伴建立 APP 節點和終端機節點。
2. 第一次用到工作資料夾時，專案的 repo 已經在 `~/app`。
3. 它用 `read_file`、`edit_file` 改程式，用 `run_command` 跑 `bun run typecheck`、`git commit`、`git push`。不用登入，也不用先裝套件。要用其他 npm 套件時跑 `pnpm add`（決定 32）。
4. `git push` 的輸出就有建置結果。失敗時有檔案、行號和怎麼改。
5. 推上去、建置成功就上線。上不了線的版本，它用 `publish_app` 請人按（決定 54）。

## 工具

照 pi：讀、寫、改、跑指令四個，參數用模型熟悉的名稱。

| 工具 | 參數 |
|---|---|
| `read_file` | `path`、`offset`（第幾行開始）、`limit`（幾行） |
| `write_file` | `path`、`content` |
| `edit_file` | `path`、`oldText`、`newText`。`oldText` 要完全相同，而且只出現一次 |
| `run_command` | `command`、`timeout`（秒）、`waitSeconds` |

- `write_file` 不再兼做取代，舊的 `find`、`replace`、`all` 拿掉。要全部取代就用 `run_command` 跑 `sed`。
- git、搜尋和列檔案都用 `run_command`，不另外加工具。
- `check_command` 和 `copy_file` 不變。前者是 MCP 一次呼叫不能等太久，後者是檔案庫只有平台碰得到。

## `~/app`

- 專案有這個 AI 夥伴看得到的 APP 節點時，讀寫檔案、跑指令、人開 shell 之前先準備好 repo。
- 已經有 `~/app` 時，只有在 main 前進了、它在 main 上、而且沒有任何還沒 commit 或還沒推送的東西時，才往前移到最新。其他情況一個字都不動，`run_command` 和 `read_file` 的回應用 `repo` 說明是哪一種、該怎麼做：還沒 commit 或推送、在別的分支、rebase 做到一半，或新的檔案會蓋掉被 `.gitignore` 忽略的檔案。
- **只有 `run_command`、`read_file` 和人開 shell 會往前移。** `write_file`、`edit_file` 和 `copy_file` 只確保 repo 在那裡。寫入的人手上是移動前的內容，先移再整個蓋掉，別人的修改就被還原，push 還會成功。不移的話 push 會被退回，`git pull` 把兩邊合起來。
- 往前移之後，每個 AI 夥伴下一次 `read_file` 或 `run_command` 的回應會說一次「已經更新到最新，之前讀過的檔案可能變了，請重讀」。讀取失敗時不算說過。
- **共用資料夾的另一個 AI 夥伴不會馬上收到通知。** 它要等到自己下一次讀檔或跑指令才知道。如果它讀過舊的內容，中間由別人往前移，它接著直接用 `write_file` 整個蓋掉，還是會還原別人的修改。`edit_file` 不會，它改的是檔案當下的內容。別人自己跑 `git pull` 或改檔案也不會通知。同一個 AI 夥伴開兩個對話時算同一個，只有先問的那個會看到。
- 準備最多 40 秒，和 `waitSeconds` 算在一起，所以一次 `run_command` 不會超過伺服器的閒置上限 60 秒。時間到或有人按「停止全部程式」時，先讓 git 自己收拾鎖檔，1.5 秒後才強制結束。被停止時，等著它的指令、讀寫和 shell 都不會開始。往前移到一半被停，已經換掉或拿掉的檔案會留在 `git status` 裡，跑 `git restore .` 就回到移動前。
- 第一次 clone 放在 `~/.tmp/aina-checkout.*`，完成才改名成 `~/app`。
- `~/app` 是別的東西（自己建的資料夾、別的 repo）時不碰它，也說明原因。
- 之後自己跑 `git pull` 照 git 的規則，它會蓋掉被忽略的同名檔案。
- commit 的作者是執行指令的人或 AI 夥伴。信箱用編號，不用真的信箱。
- repo 的真相仍然是 `projects/<id>/app.git`，`~/app` 是一般的 clone。平台從來不讀 `~/app`。

## `git pull` 和 `git push` 怎麼連回來

遠端是 `http://aina.internal/app.git`。這個名稱只有終端機的代理認得，因為只有它被告知要接到哪裡。其他出口（瀏覽器、平台代發的請求）都把它當成 Aina 自己，不查 DNS 就拒絕。

```
git ─ 專案的代理 ─ 終端機程式 ─ 原本的 socket ─ aina ─ 和外面 push 相同的程式
      只認這個名稱   核對憑證      說是哪個指令    重新檢查權限
```

比較過的做法：

| 做法 | 不選的原因 |
|---|---|
| 放一把 token 在環境變數，開放連到 Aina | 指令碰得到 Aina 的全部 API；token 比指令活得久 |
| git remote helper 走另一個 socket | 要在映像裡多一支程式和一種協定，macOS 的 sandbox 也要多開一個洞 |
| **專案原本的代理多認一個名稱** | 選這個。不多開埠，git 用的是一般的 HTTP，兩種系統相同 |

- **網址裡沒有專案。** 每個專案有自己的代理，所以是哪個專案由連線決定。沒有辦法寫出別的專案的 repo。
- **只有三個路徑**：`info/refs`、`git-upload-pack`、`git-receive-pack`。其他一律 404，不會送到 aina。
- **憑證是每個指令一把隨機的鑰匙**，寫在只有那個專案讀得到的檔案，由 `GIT_CONFIG_SYSTEM` 指過去。不在參數、環境變數和 `.git/config`。指令一結束就失效，檔案也刪掉，用它問到一半的請求一起結束。鑰匙只有終端機程式認得，拿到外面沒有用。
- **aina 不收鑰匙，只收「這是哪個指令」**。那份紀錄有 aina 的簽章，包含專案和身分，所以終端機程式自己被攻破時也寫不出別人的。aina 用當初啟動指令的登入重新算一次身分。接著走 `adapters/git.ts`，和從外面 push 是同一條檢查、同一種紀錄。撤銷 token、降級、暫停、刪掉終端機節點、封存專案之後，下一個請求就被拒絕。推送收完內容時再查一次。

### 擋不住的

同一個專案的指令共用一個 Linux 使用者，所以讀得到彼此的鑰匙。別人的指令正在跑的時候，另一個指令可以用那個人的名義 pull 和 push。

影響是「紀錄上寫錯人」，而且借到擁有者 AI 夥伴的鑰匙時，推的版本會自動上線（決定 54 的「守不住的」）。能跑指令的都已經有「開發」，本來就能 push 自己的。鑰匙不能讀寫其他資料，指令結束就沒用。人開著 shell 時，他的鑰匙一直有效，所以不用時請關掉。被撤銷的 AI 夥伴如果留了脫離的常駐程序，也可能這樣借用，要清掉就按「停止全部程式」。

準備 `~/app` 也是借用的一種。那段程式由平台發起，用的是剛好來的那個人的身分。hooks 和 fsmonitor 已經關掉，但 `~/app/.git/config` 裡的 filter 關不掉，所以同專案的程式可以讓它跑別的東西。**那個人不用跑指令，只是開 shell 或讀一個檔案就會觸發。** 能做到的事和借用鑰匙相同：把紀錄寫成那個人，到準備結束為止。

## 離線就有的工具

映像裡有一份唯讀的套件：`react`、`react-dom`、它們的型別、`@aina/sdk`、`@aina/ui`、`lucide-react`、`typescript`、`vite`、`@vitejs/plugin-react`。

- 清單是 repo 的 `app-kit/package.json`，版本全部鎖定。React 和圖示與平台建置用的是同一個版本，由測試檢查。
- `workspaces/node_modules` 是指向它的連結。Node、tsc 和 Vite 會往上找 `node_modules`，所以每個專案都用得到，不用各複製一份，`~/app` 裡也不會多出東西。Bun 不進不能列出內容的資料夾（上一層不能列出，才看不到別的專案），所以另外設 `NODE_PATH`。
- **放在哪裡**：映像裡是 `/opt/aina/kit/app-kit/node_modules`（`AINA_TERMINAL_KIT`），在 Mac 上是這個 repo 的 `app-kit/node_modules`。
- **不佔用 `~/app/node_modules`**。那個資料夾是專案的，`pnpm install` 可以直接在裡面建立（決定 32）。專案自己裝的先被找到，沒裝的才用平台的。範本的 `package.json` 不列平台已經有的，不然每次 `pnpm install` 都會再裝一份（[決定 74](74-terminal-space.md)）。
- 專案自己裝了另一份 React 時，平台的 `@aina/sdk` 和 `@aina/ui` 仍然用平台那一份。Vite 要設 `resolve.dedupe: ['react', 'react-dom']`，否則畫面上會有兩份 React。平台建置不受影響，它只用平台的版本。
- `tsc` 和 `vite` 在 PATH 的最後面。

## 說明文字

`get_app` 的 `howTo` 在終端機有開時教在 `~/app` 直接做，沒開時教怎麼從外面 clone。repo 裡 `AGENTS.md` 的「流程」兩種都寫，完整步驟在 skill `build-app`（決定 31）。`AGENTS.md` 只在建立 repo 時寫一次，所以裡面寫明以 `howTo` 為準。

## 權限

不變。要有「開發」，被暫停就停，專案封存就停。

## 不做

給人用的程式碼編輯器、分身、多個工作目錄、LSP、git 圖形介面、自動 commit、自動解衝突。安裝其他套件在決定 32。開發時的即時畫面在決定 38。

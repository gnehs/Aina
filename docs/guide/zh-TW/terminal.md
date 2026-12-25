[English](../terminal.md) · 繁體中文 · [日本語](../ja/terminal.md) · [简体中文](../zh-CN/terminal.md)

# 終端機

AI 夥伴用 MCP 跑指令、讀寫檔案，你在「終端機」節點上看輸出、停止指令、開自己的 shell。看和用都要「開發」權限。映像裡有 Bun、Python、git、ffmpeg、qpdf、poppler-utils 和中文字型，以及寫 APP 要用的 React、型別、`tsc` 和 Vite。

APP 要用其他 npm 套件時，在 `~/app` 執行 `pnpm add <套件名稱>`。套件由 Aina 代為下載，不用開放任何網站，而且只能下載，不能發佈。`pip install` 和 `bun add` 要先由專案擁有者在「詳細資訊」允許套件的網站，那裡有「加入 npm」和「加入 Python」，見[可以連到哪裡](#可以連到哪裡)。

一個專案的終端機 24 小時沒有人用，Aina 會清掉 `~/app` 裡裝好的套件（`node_modules`）和 pnpm 的 store。下一個指令或 shell 會先照 `pnpm-lock.yaml` 裝回來。工作資料夾裡其他的東西都留著，不能這樣裝回來的套件也留著，例如用 `npm install` 裝的、沒有 lockfile 的，或裝好後改過內容的。

> 容器已在 arm64 的 Ubuntu 24.04（Docker 29）上實際跑過，下面「檢查」的每一項都通過。amd64 只在模擬的虛擬機裡試過，真的 amd64 主機和 Unraid 還沒有。

專案有 APP 時，它的 git repo 會自動放在 `~/app`，`git pull` 和 `git push` 直接能用，所以 AI 夥伴自己的電腦上什麼都不用有。建置成功就上線，你會收到通知。

要邊改邊看，在 `~/app/apps/<名稱>` 執行 `aina-dev`，再從 APP 的「詳細資訊 → 開發」打開「開發中的畫面」。存檔後畫面馬上更新。這個畫面只有「開發」以上的人看得到，資料只能讀。

## 啟動

要 Docker 26 以上。終端機是另一個容器，看得到的只有 `/data/workspaces` 和一個 socket，看不到資料庫、檔案庫和還原點。沒有掛 Docker socket。

在 `.env` 加一行 `COMPOSE_PROFILES=terminal`，再啟動：

```sh
docker compose pull && docker compose up -d   # 用發佈好的映像
docker compose up -d --build                  # 從原始碼建置
```

- 和瀏覽器一起用時寫 `COMPOSE_PROFILES=browser,terminal`。
- `/data` 掛的是主機路徑（例如 Unraid）時，在 [`compose.override.yaml`](install.md#自己的修改放在-composeoverrideyaml) 把 `terminal` 的 `/workspaces` 指到它的 `workspaces` 資料夾。
- 不知道 Aina 的網址，或有一個讀不懂時，不提供終端機，和[瀏覽器](browser.md#用-compose-啟動)一樣。
- 容器用 root 啟動，因為它要替每個專案換成不同的系統使用者。`cap_add` 那七項和 seccomp 清單就是它需要的全部，不要改成 `privileged`，也不要加 `SYS_ADMIN`。隔離有一項不成立時，它不會提供終端機，節點上會寫原因。
- 只有一個容器的跑法（`--target single` 或 `aina`）沒有終端機。
- 映像裡工具的安全更新：發佈好的映像每週一更新一次，跑[升級](install.md#升級)的指令就拿得到。自己建置時見同一節的 `--build-arg`。

## 可以連到哪裡

預設哪裡都連不到。

- **網站**由專案擁有者在終端機節點的「詳細資訊」允許。指令被擋下時，那裡會列出網域，按一下就能允許。
- **內網位址**先由管理員在「設定」的「內網和 DNS」開放，專案擁有者再勾選。`localhost`、`169.254.x.x`、終端機自己那個容器的網路和 Aina 的網址永遠不能開。這台伺服器的區網 IP 和其他 Docker 網路認不出來，所以請開放單一位址和埠，例如 `192.168.1.20:8123`。開放整個網段時，指令也連得到伺服器上的其他服務。
- **Aina 的其他公開網址認不出來。** 有另一個網域或公開 IP 也通到 Aina 時，擁有者允許了那個網址，指令就連得到 Aina 的登入頁。沒有登入讀不到資料。把那個網址也列進「設定 → 網址和代理」就會擋。
- 所有連線都經過一個 HTTP 代理，它只檢查網域和埠，不看加密連線的內容。所以允許一個放在 CDN 上的網站時，同一個 CDN 上的其他網站也可能連得到。
- 預設只有 80 和 443 埠。擁有者允許 `github.com:22` 這種寫法時，能用代理的程式就能走 SSH，但映像裡沒有 `ssh`。git 請用 `https://`。

**要知道的事：**

- 允許一個能上傳的網站（例如 GitHub），就等於允許把工作資料夾的內容送過去。
- 不要把密碼放在程式的參數裡，例如 `curl -u 帳號:密碼`。別的專案的指令看得到正在跑的程式和它的參數。指令全文、檔案內容和環境變數看不到，所以密碼放在檔案或環境變數。`/dev/shm` 也是所有專案共用的，裡面的檔名別人看得到，內容看不到。
- 同專案的指令也能在別人的指令執行期間，用那個人的名義 pull 和 push 這個專案的 repo，修改紀錄就會寫錯人。`~/app` 也是大家共用的，別人放進去的檔案可能跟著一起推。擁有者的 AI 夥伴推的版本會自動上線，所以有不完全信任的成員能執行指令時，把專案改成每次都由你按上線。它碰不到 Aina 的其他資料。shell 不用時請關掉。
- 不要在 shell 裡輸入密碼。其他成員看不到你的 shell，但同專案的程式（包括 AI 夥伴寫的）和它用同一個系統帳號，看得到。

## APP 的後端

AI 夥伴寫的 APP 可以有自己的後端（`server/index.ts`），例如用你的金鑰去讀 Immich 的相簿。後端在這個容器裡執行，不用另外啟動。沒有終端機服務時 APP 照常能建置，但有後端的版本不能上線，節點上會寫原因。

- **和終端機的指令分開。** 每個「APP 的版本加一個人」是一個程序，有自己的系統使用者（40000 起）和暫存空間，指令改不了它，也讀不到它的資料。任何專案的指令都看得到後端啟動了哪些程式和參數，所以不要把個人資料放在參數裡。
- **沒有任何網路。** 後端要連的網站由 AI 夥伴寫在 `aina.json`，上線後就連得到，專案擁有者可以在 APP 的「詳細資訊 → 連線」關掉。請求由 Aina 代發，要金鑰的在同一個地方貼上，要登入的在那裡選[密碼管理器](agents.md#密碼管理器)的帳號密碼。內網位址另外要管理員在「設定 → 內網和 DNS」開放並勾選「平台代發」。服務和 Aina 在同一台主機時，用主機的區網 IP 和對外的埠，例如 `192.168.1.20:2283`。Aina 不會連到自己那個 Docker 網路裡的容器。
- **金鑰只貼在「連接」那一欄。** Aina 加密保存，送出時才加上，不會交給 APP 的畫面、後端或 AI 夥伴。但能改這個 APP 的人，可以讓它把用金鑰讀到的內容存進專案。
- **替每個 APP 另外建一把權限最小的金鑰**，只要讀取就建只能讀取的。有問題就到那個服務撤銷，不會影響其他 APP。對方的回應裡如果出現金鑰，Aina 會盡量遮掉，但不保證認得出每一種寫法。這段也沒有做過獨立的攻擊測試。
- **沒人用就關掉。** 最後一個請求結束 2 秒後，程序和它的暫存檔都會清掉。
- 上限和開關也在「設定 → 終端機」。開了這個服務就有後端。關掉「終端機」只會停掉指令，不會關掉後端，要另外關「執行 APP 的後端」。

後端要的比終端機多。少一件就不執行後端，終端機照常：

| 畫面寫的原因 | 怎麼修 |
|---|---|
| 在這台機器的 Linux 核心上隔不開後端 | 照[安裝說明](install.md#app-的後端要的核心)檢查主機的核心 |
| `compose.yaml` 是舊的 | 照[更新 compose.yaml](install.md#更新-composeyaml)加上那 18 行，再執行 `docker compose up -d`。有 `/run/aina-backend` 開頭的舊行就換掉 |
| 有一項隔離檢查沒有通過 | 看紀錄 `docker compose logs terminal \| grep 'backend program'` 寫的是哪一項。先確認 `cap_add`、`security_opt` 和映像都和這一版的 `compose.yaml` 相同。都相同還是一樣，請回報 |

後端不能執行時：

- **看得到這個 APP 的人**，在 APP 的節點上方看到原因和「請管理員……」。沒有後端的 APP 不會出現。
- **已經上線的 APP** 畫面照常打開。畫面向後端要資料時會失敗，得到同一句原因，怎麼顯示由 APP 決定。
- **要上線有後端的版本**會被退回，寫同一句原因。AI 夥伴用 `get_app` 也看得到。
- **管理員**在「設定 → 終端機」的「APP 的後端」看到它能不能執行，不能時寫同一句原因。更細的原因在 `docker compose logs terminal | grep 'backend program'`：`backend program: not offered` 後面。

## 設定

在「設定 → 終端機」改，範圍和預設見[全部的設定](install.md#全部的設定)。上限都是每個專案各自計算。

- 關掉終端機會停止所有正在跑的指令。工作資料夾留著。
- 調低記憶體、工作資料夾或程序數的上限時，正在用的專案先照舊，等它閒置停掉、下次再用才算。
- 記憶體每秒看一次，超過就停止用最多的指令。一秒內衝過頭的，由容器的 `mem_limit` 擋下，那個只能改 `compose.yaml`。
- 工作資料夾放不下的檔案不會寫入；指令寫到超過還繼續變大，就停止這個專案的所有程式。
- 同一台主機跑兩套 Aina 時，兩邊系統使用者編號相同的專案會共用程序數的額度，加起來超過就啟動不了新的指令。遇到時把「每個專案的程序數」調高。

## 在 Mac 上試用

開發機不用容器：在「設定 → 終端機」打開，或用 `AINA_TERMINAL=macos bun run --cwd server start` 啟動。它用系統的 `sandbox-exec` 隔離，**比容器弱**：指令以你的帳號執行，沒有程序數上限，只適合自己試用。預設是關的。

## 檢查

在主機上照順序做，每一步都附上應該看到的結果。

1. `docker compose --profile terminal ps`：`aina` 是 healthy，`terminal` 是 running。
2. `docker compose logs terminal`：有 `terminal program ready`。是 `not offered` 就代表隔離不成立，後面會寫是哪一項。`backend program ready` 是 APP 後端的同一件事。
3. `docker compose exec terminal ls /data /var/run/docker.sock`：兩個都應該說找不到。
4. 在 Aina 建立「終端機」節點，開一個 shell，輸入 `id`：`uid` 是 20000 以上，不是 0。
5. 在 shell 裡執行 `ls /workspaces`、`echo x > /etc/x`、`curl --noproxy '*' -m 3 https://1.1.1.1`：三個都要失敗。
6. `curl -sS https://example.com`：回 403，「詳細資訊」的「被擋下的連線」出現 `example.com`。按允許後再跑一次就會成功。
7. `curl -x $http_proxy --noproxy '' http://169.254.169.254/`：說不能連到，就算把它加進允許的網站也一樣。
8. 建立第二個專案和它的終端機。在第一個專案跑 `python3 -m http.server 8000`，在第二個跑 `curl --noproxy '*' http://127.0.0.1:8000`：連不到。
9. `docker compose stop terminal`，再到主機 `ps -eo uid,args | awk '$1 >= 20000 && $1 < 60000'`：沒有東西。

[English](../browser.md) · 繁體中文 · [日本語](../ja/browser.md) · [简体中文](../zh-CN/browser.md)

# 瀏覽器

AI 夥伴透過 MCP 操作真的 Chromium，你在專案的瀏覽器頁面即時看、暫停、接手和核准。每個人在每個專案有自己的瀏覽器和登入狀態，別人看不到畫面，管理員也一樣。AI 夥伴在它能寫入的專案裡就能用，也用得到你登入過的網站。不想給的話，在「設定 → AI 夥伴」關掉它的「用瀏覽器」。專案擁有者也可以在「專案設定 → 成員與 AI 夥伴」讓所有 AI 夥伴都不能用這個專案的瀏覽器。每個專案都有瀏覽器，從專案頁打開。從瀏覽器還是樹上一頁的舊版升級時，AI 夥伴只能在原本看得到瀏覽器節點的專案用。它也能用你[密碼管理器](agents.md#密碼管理器)裡的項目填表單。

> 容器已在 arm64 的 Ubuntu 24.04（Docker 29）上實際跑過，下面「檢查」的 1–6 和 10 都通過。**顯示卡（7–9）只試過兩張**：RTX 5060 Ti 能用，UHD 730 進不了沙箱，會改用 CPU。用顯示卡編碼畫面（8）在 5060 Ti 上編得出來，但第一版在 Mac 的 Chrome 上播不出來，修正後還沒有在這張卡上重試。第一次啟動請照「檢查」做一遍。

## 常用網站和瀏覽紀錄

新分頁的搜尋框下面有最多 8 個網站：自己加的排前面，其餘是最近常去的。每個網站的選單可以固定和移除。「瀏覽紀錄」依日期列出你打開過的網頁，可以搜尋、刪一筆或全部清除。從新分頁、「⋮」或 ⌘Y（其他系統是 Ctrl+H）打開。打網址時，會從瀏覽紀錄和自己加的網站列出最多 6 個網頁：按 Enter 還是去你打的字，要去建議的網頁就用方向鍵選或直接按。

只記你在自己分頁打開的網頁，AI 夥伴做的不記，最多 2,000 筆、90 天。每個專案各有一份，只有你看得到。「清除瀏覽資料」會一起刪掉。

<a id="pdf"></a>

## 把文件存成 PDF

PDF 也是瀏覽器服務做的。開著時，文件的「匯出…」有 PDF 可選，AI 夥伴用 `export_node` 和 `save_export` 也拿得到。沒開時不列這個選項，視窗裡會說原因。每份 PDF 由另一個 Chromium 印，它的設定檔是空的，沒有你登入過的網站，連不到任何網路，做完就關掉刪除。「用瀏覽器」的開關不影響這件事，因為它不打開任何網站。

## 用 compose 啟動

要 Docker 26 以上。瀏覽器是另一個容器，看得到的只有 `/data/users` 和一個 socket，看不到資料庫和專案。

在 `.env` 加一行 `COMPOSE_PROFILES=browser`，再啟動：

```sh
docker compose pull && docker compose up -d   # 用發佈好的映像
docker compose up -d --build                  # 從原始碼建置
```

- `/data` 掛的是主機路徑（例如 Unraid）時，在 [`compose.override.yaml`](install.md#自己的修改放在-composeoverrideyaml) 把 `browser` 的 `/profiles` 指到它的 `users` 資料夾，舊版 Docker 也適用。
- `deploy/browser-seccomp.json` 是 Docker 預設的清單，加上 Chromium 自己的沙箱要用的四個系統呼叫（`clone`、`unshare`、`setns`、`chroot`）。少了它 Chromium 不會啟動，畫面會說是沙箱的問題。不要改用 `seccomp=unconfined`、`privileged` 或 `--no-sandbox`，網頁裡的惡意程式就靠沙箱擋。
- 瀏覽器服務要知道哪些網址是 Aina 的，才擋得住。Aina 連上時會把現在的網址告訴它，在畫面改過也會。在那之前沒有 `AINA_ORIGIN`，或有一個網址讀不懂時，不提供瀏覽器，啟動紀錄會寫 `not offered, no_address`。每個網址都要以 `http://` 或 `https://` 開頭。
- 從 Aina 拿掉的網址，在瀏覽器服務重新啟動之前還是連不到，因為它可能仍然通到 Aina。終端機、自動化和金鑰也一樣，自動化和金鑰看的是 `aina` 服務。
- 主機關掉了 user namespace 也會有同樣的訊息。Debian 系看 `sysctl kernel.unprivileged_userns_clone`，Ubuntu 看 `sysctl kernel.apparmor_restrict_unprivileged_userns`。
- Chromium 的安全更新：發佈好的映像每週一更新一次，跑[升級](install.md#升級)的指令就拿得到。自己建置時見同一節的 `--build-arg`。

## 從 aina-single 換過來

`aina-single` 是把 Aina 和 Chromium 裝在一起的映像，已經不再發佈。舊的版本還在，但不會再更新，包括 Chromium 的安全修補。請改用 compose。資料會留著，還會多出 `aina-single` 沒有的終端機和 APP 後端：

1. 用 `docker stop aina && docker rm aina` 停掉並移除舊的容器。資料在掛到 `/data` 的 volume 或資料夾裡，不在容器裡。
2. 照[用發佈好的映像](install.md#用發佈好的映像)準備資料夾和 `.env`，先不要啟動。`AINA_ORIGIN`、`PUID` 和 `PGID` 照舊，再加上 `COMPOSE_PROFILES=browser,terminal`。
3. 在同一個資料夾的 `compose.override.yaml` 告訴 compose 資料在哪裡。原本用 `-v aina-data:/data` 的話：

   ```yaml
   volumes:
     aina-data:
       external: true
       name: aina-data
   ```

   原本掛的是主機上的資料夾時，照[自己的修改放在 compose.override.yaml](install.md#自己的修改放在-composeoverrideyaml) 寫路徑。
4. 執行 `docker compose pull && docker compose up -d`。

不需要瀏覽器的話，可以繼續用 `docker run` 跑 `aina` 映像，見[從原始碼建置](install.md#從原始碼建置)。

在開發機直接執行時，Aina 會找系統上的 Chromium 或 Playwright 裝的那一份。這種跑法隔離比較弱：瀏覽器程式和 Aina 是同一個系統使用者，只靠 Chromium 的沙箱隔開。找不到 Chromium 時 Aina 照常運作，瀏覽器頁面和管理員設定會說明原因。

## 設定

在「設定 → 瀏覽器」改，範圍和預設見[全部的設定](install.md#全部的設定)。

- 關掉瀏覽器會關閉正在開的，分頁留著，再打開時恢復。
- 調低記憶體上限不會關掉正在用的瀏覽器，等它下次啟動才算。
- 一個瀏覽器的記憶體是所有分頁加起來的，一個 YouTube 分頁約 1 GB。全部瀏覽器加起來另外受 `browser` 服務的 `mem_limit`（8 GB）限制，那個只能改 `compose.yaml`。記憶體小的主機兩個都調低。
- **DNS**（「設定 → 內網和 DNS」）：主機或路由器用 Surge、Clash 這類代理工具、把網站解析成 `198.18.x.x` 假位址時才需要，例如 `1.1.1.1`。Aina 會向它查真的位址，確認是公開網站才連。瀏覽器打開的網站名稱會送到這個 DNS 伺服器。沒有設定時，這種網路上的網站一律打不開。終端機用同一個。
- `AINA_BROWSER_ALLOW_PRIVATE`（`主機:埠`，用逗號分隔）不受內網位址清單的限制，連伺服器自己和 Aina 都能開。只給測試用，所以不在畫面上。

## 顯示卡加速

加速的是網頁本身的繪製（Intel 另外包括影片解碼）。傳到你畫面上的影像仍然由 Chromium 用 CPU 壓成 JPEG，但顯示卡省下了繪製的 CPU。有沒有顯示卡，Aina 每秒都最多傳 60 張。CPU、網路或裝置跟不上時會跳過一些畫面，不會越來越慢，畫面也會自動變輕。

在高解析螢幕上，捲動時傳的是一般解析度，畫面才跟得上手。停下來就會變回清晰。

用 NVIDIA 而且用 HTTPS（或 `localhost`）打開 Aina 時，畫面會再由顯示卡編成 H.264，流量少很多。用 HTTP 打開時瀏覽器不提供需要的解碼功能，所以仍然傳 JPEG。容器的 `NVIDIA_DRIVER_CAPABILITIES` 要有 `compute` 和 `video`，`compose.gpu-nvidia.yaml` 已經寫好，自己寫設定的要加上。編碼或播放做不到時會自動改回 JPEG，紀錄裡會有 `film:` 開頭的一行：編不出來記在 `browser`，觀看的裝置播不出來記在 `aina`。

一般網頁差別不大，捲動、動畫或影片時才有感。**沒有顯示卡加速時，網頁沒有 WebGL**（3D 和部分地圖）：Linux 的 Chromium 用 CPU 畫 WebGL 時，繪圖程序進不了沙箱，所以關掉。NVIDIA 沒有影片解碼，因為 Linux 的 Chromium 解影片走 VA-API。

顯示卡找不到、沒有用上或一直當掉時，會自動改用 CPU，瀏覽器照常能用。不需要也不要加 `privileged`、`--disable-gpu-sandbox` 或整個 `/dev/dri`。

用發佈好的映像時（只有 amd64），不用下面啟動的指令，把設定寫進 `.env`，之後照常用 `docker compose pull && docker compose up -d`：

```sh
COMPOSE_PROFILES=browser
COMPOSE_FILE=compose.yaml:compose.gpu-intel.yaml
RENDER_GID=109
```

- `COMPOSE_PROFILES` 在 `.env` 只能有一行，終端機也要時寫 `browser,terminal`。
- `RENDER_GID` 換成 `stat -c %g /dev/dri/renderD128` 印出的數字。NVIDIA 改用 `compose.gpu-nvidia.yaml`，不用這一行。
- 有 `compose.override.yaml` 時，一定要加在 `COMPOSE_FILE` 的最後面，見[這裡](install.md#自己的修改放在-composeoverrideyaml)。

**Intel**

試過的 UHD 730 目前用不了：繪圖程序進不了沙箱，Aina 會改用 CPU。原因看起來是 Intel 的 Mesa 驅動一載入就開背景執行緒。試過的設定都避不開。其他 Intel 顯示卡還沒試過，但用的是同一套驅動。以後 Mesa 或 Chromium 更新了可以再試，照「檢查」的 7 看結果。

1. 主機上要有 `/dev/dri/renderD128`。Unraid 沒有的話，在 `/boot/config/modprobe.d/` 確認沒有停用 `i915`，再重開。
2. 有兩張卡時，確認哪一個是 Intel：`cat /sys/class/drm/renderD128/device/vendor`，`0x8086` 是 Intel，`0x10de` 是 NVIDIA。不是 128 就設 `RENDER_NODE=/dev/dri/renderD129`。
3. 啟動：

   ```sh
   COMPOSE_PROFILES=browser RENDER_GID=$(stat -c %g /dev/dri/renderD128) \
     docker compose -f compose.yaml -f compose.gpu-intel.yaml up -d --build
   ```

**NVIDIA（例如 RTX 5060 Ti）**

1. 主機先裝驅動和 NVIDIA Container Toolkit。Unraid 在 Apps 裝「Nvidia-Driver」外掛，兩樣都有。主機上 `nvidia-smi` 要看得到卡。
2. 啟動：

   ```sh
   COMPOSE_PROFILES=browser \
     docker compose -f compose.yaml -f compose.gpu-nvidia.yaml up -d --build
   ```

兩張都有時用 NVIDIA，「自動選」也會先選它。

## 檢查

在主機上照順序做，每一步都附上應該看到的結果。

1. `docker compose --profile browser ps`：`aina` 是 healthy，`browser` 是 running。
2. `docker compose logs browser`：有 `browser program ready: /usr/lib/chromium/chromium`。
3. `docker compose exec browser ls /data`：應該失敗，因為這個容器裡沒有 `/data`。
4. 在 Aina 打開一個專案的瀏覽器，自己開 `https://example.com`，看得到畫面。每個網站都說打不開時，先看容器有沒有 DNS：`docker compose exec browser getent hosts example.com`。看到沙箱的訊息就回頭檢查 seccomp 和 user namespace。
5. 開 `http://<NAS 的 IP>` 和 `http://169.254.169.254`：兩個都要被拒絕。
6. 沙箱：開著一個網頁時，在主機上執行下面兩行。第一行要是 `0`。第二行的 `gpu-process` 和 `renderer` 都要是 `2`（Docker 一層，Chromium 自己一層），是 `1` 就代表那個程序沒有進沙箱。

   ```sh
   docker compose top browser | grep -c -- '--no-sandbox\|--disable-gpu-sandbox'
   docker compose exec browser sh -c 'for p in /proc/[0-9]*; do t=$(tr "\0" " " <$p/cmdline | grep -oE "type=(gpu-process|rendere[r])"); [ -n "$t" ] && echo "$t $(grep Seccomp_filters $p/status)"; done'
   ```
7. 顯示卡（有設才做）：開一個網頁，等 10 秒，`docker compose logs browser | grep graphics`。用上了會是 `using gpu`、`gpu_compositing enabled` 和卡的名稱，這是 Chromium 自己回報的。是 `using cpu` 就看 `note`：`no_device` 是裝置沒掛進來，`not_used` 是驅動不通，`not_sandboxed` 是驅動能用但繪圖程序進不了沙箱，`gpu_crashed` 是當掉後退回 CPU。管理員設定裡也看得到。
8. NVIDIA 編碼畫面：用 HTTPS 看著一個一直在動的網頁，看滿兩分鐘再到主機上執行 `nvidia-smi`，程序清單裡要還有 `/opt/aina/h264`。剛打開就看不算數：改傳 JPEG 以後，它閒置一分鐘才會結束。`docker compose logs aina browser | grep film:` 也要沒有東西。
9. Intel 影片解碼：`docker compose exec browser vainfo --display drm --device /dev/dri/renderD128` 要列出 `VAEntrypointVLD`，而且第 7 步的 `video_decode` 是 `enabled`。
10. `docker compose stop browser`，再到主機 `ps aux | grep -c '[c]hromium'`：要是 `0`。

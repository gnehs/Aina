[English](../install.md) · 繁體中文 · [日本語](../ja/install.md) · [简体中文](../zh-CN/install.md)

# 安裝和設定

## 用 Docker 啟動

需要 Docker 和 Docker Compose，用瀏覽器或終端機容器時要 Docker 26 以上。要執行 AI 夥伴寫的 APP 後端時，主機的核心也有條件，[先檢查](#app-的後端要的核心)。有兩種裝法：用發佈好的映像（下面這節，amd64 的 NAS 用這個），或[從原始碼建置](#從原始碼建置)。

### 用發佈好的映像

推到 `main` 和打 `v*` 標籤時，GitHub Actions 把映像推到 `ghcr.io/gnehs/`。目前只有 amd64。機器上不用放原始碼。

**ARM 的機器直接看[從原始碼建置](#從原始碼建置)。** `uname -m` 印出 `aarch64` 或 `arm64` 的就是，例如 Apple 晶片的 Mac 和 Raspberry Pi。在這些機器上第 2 步也會成功，到第 4 步的 `docker compose pull` 才失敗。那時 Compose 會建議執行 `docker compose build aina`，但這個資料夾沒有原始碼，建不起來。

1. 開一個資料夾：

   ```sh
   mkdir aina
   cd aina
   ```

2. 在那個資料夾，從映像裡取出 `compose.yaml` 和它要的檔案：

   ```sh
   docker create --pull always --name aina-deploy ghcr.io/gnehs/aina-deploy:main -
   docker cp aina-deploy:/aina/. .
   docker rm aina-deploy
   ```

   不用登入。第一行回 `denied` 或 `unauthorized` 時，代表那個映像不是公開的，要先登入：到 GitHub 的「Settings → Developer settings → Personal access tokens → Tokens (classic)」建一個只勾 `read:packages` 的 token（fine-grained token 不能用在 ghcr.io），執行下面這行，在提示輸入密碼時貼上 token。Docker 會把它記在 `~/.docker/config.json`。

   ```sh
   docker login ghcr.io -u 你的GitHub帳號
   ```

3. 在同一個資料夾建 `.env`：

   ```sh
   AINA_REGISTRY=ghcr.io/gnehs/
   AINA_TAG=main
   AINA_ORIGIN=http://192.168.1.10:3000
   AINA_LANGUAGE=zh-TW
   # AINA_PORT=3000
   PUID=1000
   PGID=1000
   # COMPOSE_PROFILES=browser,terminal
   ```

   `192.168.1.10:3000` 換成你在瀏覽器打開 Aina 的位址，`PUID` 和 `PGID` 見[檔案的擁有者](#檔案的擁有者)。`AINA_TAG` 可以是 `main`、版本號（例如 `1.2.3`）或 `sha-` 開頭的某一次建置，第 2 步的標籤用同一個。`AINA_LANGUAGE` 是紀錄、伺服器指令和預設的語言，要在第一次啟動前寫好，見[語言](#語言)。

   要用別的連接埠，例如 8080，把 `# AINA_PORT=3000` 改成 `AINA_PORT=8080`，`AINA_ORIGIN` 裡的埠也改成 8080（前面有反向代理時不用相同）。只改 `AINA_ORIGIN` 的話，容器仍然開在 3000，那個網址打不開。
4. 啟動：

   ```sh
   docker compose pull && docker compose up -d
   ```

5. 用 `docker compose logs aina` 看紀錄，裡面有建立第一個管理員的連結。接著照[從原始碼建置](#從原始碼建置)的第 3 步和第 4 步，建立帳號並設好登入方式。

### 自己的修改放在 compose.override.yaml

重新取出檔案時 `compose.yaml` 會被蓋掉，所以不要改它。自己的修改寫在同一個資料夾的 `compose.override.yaml`，Compose 會自動合併。例如把資料放在主機的路徑：

```yaml
services:
  aina:
    volumes:
      - /mnt/cache/appdata/aina:/data
  browser:
    volumes:
      - /mnt/cache/appdata/aina/users:/profiles
  terminal:
    volumes:
      - /mnt/cache/appdata/aina/workspaces:/workspaces
```

`.env` 裡設了 `COMPOSE_FILE`（顯示卡加速要用）時，Compose **只讀它列出的檔案**，不再自動讀 `compose.override.yaml`。要把它寫在最後面：

```sh
COMPOSE_FILE=compose.yaml:compose.gpu-intel.yaml:compose.override.yaml
```

漏掉的話，上面例子裡的 Aina 會改用一個空的具名卷啟動，看起來像資料全部不見了。停下來、補上再 `docker compose up -d` 就回來了。

### 從原始碼建置

1. 取得原始碼，在 repo 根目錄（`compose.yaml` 旁邊）建立 `.env`，再啟動。已經有 `.env` 時，下面的指令不會動它，要改就直接編輯那個檔案：

   ```sh
   git clone https://github.com/gnehs/Aina.git aina
   cd aina
   [ -e .env ] || cat > .env <<END
   AINA_ORIGIN=http://192.168.1.10:3000
   AINA_LANGUAGE=zh-TW
   # AINA_PORT=3000
   PUID=$(id -u)
   PGID=$(id -g)
   END
   docker compose up -d --build
   ```

   把 `192.168.1.10:3000` 換成你在瀏覽器打開 Aina 的位址。`PUID` 和 `PGID` 是 `/data` 裡檔案的擁有者，上面填的是你自己；你是 root 的話要改成別的帳號，見下面的「檔案的擁有者」。`AINA_LANGUAGE` 是紀錄、伺服器指令和預設的語言，要在第一次啟動前寫好，見[語言](#語言)。第一次建置要幾分鐘。

   要用別的連接埠，例如 8080，把 `# AINA_PORT=3000` 改成 `AINA_PORT=8080`，`AINA_ORIGIN` 裡的埠也改成 8080（前面有反向代理時不用相同）。只改 `AINA_ORIGIN` 的話，容器仍然開在 3000，那個網址打不開。

   `AINA_ORIGIN`、`AINA_PORT`、`AINA_LANGUAGE`、`PUID`、`PGID`、`UMASK` 和 `COMPOSE_PROFILES` 一律寫在 `.env`，不要改 `compose.yaml` 裡的某一個服務：這些值有好幾個容器要用，只改一個，瀏覽器和終端機就可能不提供服務或打不開檔案。其他設定裝好之後在畫面改，見下面的「設定」。
2. 等容器變成 healthy，再看紀錄：

   ```sh
   docker compose ps
   docker compose logs aina
   ```

3. 紀錄裡有一行「還沒有任何帳號」，下面是建立第一個管理員的連結。在瀏覽器打開它，填帳號名稱和顯示名稱，送出就登入了。時區照瀏覽器的，之後可以在「設定 → 個人資料」改。連結 15 分鐘內有效，只能用一次。過期就重新啟動容器（`docker compose restart aina`），紀錄會印出新的連結。建立管理員之後，紀錄不再印這個連結。
4. 到「設定 → 登入方式」設定密碼或新增 passkey。新帳號兩個都沒有，沒設就登出的話，只能用下一步的登入連結回來。passkey 只能在 HTTPS 或 `localhost` 的網址用，用區網 IP 的 HTTP 網址打開時請設定密碼。
5. 沒有密碼和 passkey 可用時，在主機上產生一次性登入連結：

   ```sh
   docker compose exec aina bun server/src/cli.ts login-link <帳號名稱>
   ```

   指令印出連結，15 分鐘內有效，只能用一次。登入後瀏覽器保持登入，閒置 30 天或登入滿 180 天才會結束。

不用 Compose 的話，用 `docker run`：

```sh
docker build -t aina .
docker run -d --name aina --restart unless-stopped --stop-timeout 20 \
  -p 3000:3000 -e AINA_ORIGIN=http://192.168.1.10:3000 -e AINA_LANGUAGE=zh-TW \
  -e PUID=1000 -e PGID=1000 -v aina-data:/data \
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID \
  --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777 \
  aina
```

`--read-only` 到 `--tmpfs` 這兩行是容器的限制，和 `compose.yaml` 的 `aina` 服務一樣，請不要省略：容器只能寫 `/data` 和記憶體裡的 `/tmp`，伺服器也拿不到任何系統權限。少了其中一項 `--cap-add`，容器可能換不了檔案的擁有者或使用者，啟動就會結束，紀錄裡會寫原因。

### 從別的裝置連線要列出網址

Aina 只回應「設定 → 網址和代理」列出的網址。第一次啟動還沒有畫面可以用，所以先用 `AINA_ORIGIN` 給一個，之後在畫面上加。都沒有時，只回應這台機器自己的名稱：`http://localhost:<埠>`、`http://127.0.0.1:<埠>`、`http://[::1]:<埠>`，埠是伺服器實際監聽的連接埠。用區網 IP、主機名稱或網域打開的請求，包括只是讀取的請求，一律回 403，回應內容說明要設什麼。啟動紀錄也會印出一行說明目前只能從哪裡連線。

這是為了擋 DNS rebinding：別人的網站可以讓自己的網域解析到你的機器，瀏覽器就會帶著 Aina 的登入 cookie 去讀寫。Aina 只認得你設定的網址，所以這種請求一定被拒絕。

用區網 IP 開的話，第一次啟動這樣給：

```sh
# .env
AINA_ORIGIN=http://192.168.1.10:3000
```

改完執行 `docker compose up -d`。

用好幾個網址開的話，在畫面上一行填一個。第一個網址會出現在分享連結和提示裡，連沒登入的人也看得到，所以要填對外的那一個，不要填內網位址。改的時候一定要包含你現在用的網址，不然存不了。

用 Docker 而且對外的連接埠不是 3000 時（例如 `-p 8080:3000`），容器內的伺服器不知道對外的連接埠，即使只在本機用 `http://localhost:8080` 開，也要設 `AINA_ORIGIN=http://localhost:8080`。Compose 沒設 `AINA_ORIGIN` 時預設是 `http://localhost:<AINA_PORT>`。

`/healthz` 不檢查網址，Docker 的健康檢查和監控程式可以用任何位址連。

## 設定

管理員在「設定」的「伺服器」那一組改，一個主題一頁。改了立刻生效，不用重新啟動；不是立刻的，那一項下面會說。誰改了哪一項，寫在「設定 → 紀錄和其他」。

**畫面上存的值優先，環境變數只是還沒改過時的值。** 所以現有的環境變數照樣有效，在畫面改過之後就不再看它，按「改回」又會回到它。密鑰加密後存放，畫面只說「已設定」，可以更換，不能讀回來。

### 改壞了怎麼救

畫面打不開或登不進去時，在伺服器上執行指令。伺服器執行中也能用，一秒內生效：

```sh
bun run --cwd server settings                      # 列出每一項、目前的值、從哪裡來
bun run --cwd server settings reset origins        # 一項改回環境變數或預設
bun run --cwd server settings reset sso            # 整套 SSO 都改回
bun run --cwd server settings reset all            # 全部改回
bun run --cwd server settings set origins http://192.168.1.10:3000
```

用 Docker 時寫成 `docker compose exec aina bun server/src/cli.ts settings reset origins`。密鑰不能用 `set` 填，因為指令會留在 shell 的紀錄裡，請到畫面上填。

存著的值壞掉時伺服器照常啟動，改用上一個能用的值，並在紀錄和畫面說明。

### 語言

介面有繁體中文、English、日本語和简体中文。

- **每個人選自己的：** 在「設定 → 個人資料」的「語言」。沒選時跟著瀏覽器。
- **伺服器的預設語言：** 管理員在「設定 → 一般」的「預設語言」改。沒選過語言、瀏覽器的語言 Aina 又沒有的人用它。主人沒選過語言的 AI 夥伴讀到的說明，還有紀錄和伺服器指令，也用它。
- **第一次啟動前**，在 `.env` 用 `AINA_LANGUAGE` 指定（`zh-TW`、`en`、`ja` 或 `zh-CN`），紀錄和建立管理員的連結才會是那個語言。沒設時看 `LC_ALL` 和 `LANG`，再沒有就是繁體中文。用 Compose 時，只有 `AINA_LANGUAGE` 會傳進容器。
- 容器剛啟動時檢查 `PUID` 和擁有者的那幾行紀錄，一直照環境變數，不看畫面上改的。
- 語言不影響 APP 的內容，也不會改掉已經寫好的東西。

### 全部的設定

這張表是伺服器認得的全部環境變數。不只一個容器要用的（`AINA_ORIGIN`、`AINA_PORT`、`AINA_LANGUAGE`、`PUID`、`PGID`、`UMASK`）寫在 `.env`，其他的寫在 `compose.yaml` 對應的服務底下；在畫面改過的由 Aina 送過去，不用再改 compose。

<!-- settings:doc -->

**一般**

| 項目 | 預設 | 範圍 | 什麼時候算數 | 環境變數 |
| --- | --- | --- | --- | --- |
| 預設語言 | 繁體中文 | 繁體中文、English、日本語、简体中文 | 立刻 | `AINA_LANGUAGE`、`LC_ALL`、`LANG` |

**登入和 SSO**

| 項目 | 預設 | 範圍 | 什麼時候算數 | 環境變數 |
| --- | --- | --- | --- | --- |
| 身分服務的網址 | 空白 | — | 立刻 | `AINA_OIDC_ISSUER` |
| Client ID | 空白 | — | 立刻 | `AINA_OIDC_CLIENT_ID` |
| Client secret | 空白 | — | 立刻 | `AINA_OIDC_CLIENT_SECRET`、`AINA_OIDC_CLIENT_SECRET_FILE` |
| 按鈕上的名稱 | SSO | — | 立刻 | `AINA_OIDC_NAME` |
| 可以自己加入的群組 | 空白 | — | 立刻 | `AINA_OIDC_GROUP` |
| 管理員群組 | 空白 | — | 立刻 | `AINA_OIDC_ADMIN_GROUP` |

**網址和代理**

| 項目 | 預設 | 範圍 | 什麼時候算數 | 環境變數 |
| --- | --- | --- | --- | --- |
| 網址 | 空白 | — | 立刻 | `AINA_ORIGIN` |
| 反向代理 | 空白 | — | 立刻 | `AINA_TRUSTED_PROXIES` |

**檔案**

| 項目 | 預設 | 範圍 | 什麼時候算數 | 環境變數 |
| --- | --- | --- | --- | --- |
| 單一檔案 | 2048 | 1–1048576 MB | 立刻 | `AINA_MAX_FILE_MB` |
| 每個專案的檔案總量 | 51200 | 1–104857600 MB | 立刻 | `AINA_MAX_PROJECT_FILES_MB` |
| 圖片縮圖快取的上限 | 2048 | 1–104857600 MB | 立刻 | `AINA_PICTURES_CACHE_MB` |
| 內建地圖 | 開 | 開、關 | 立刻 | `AINA_MAPS` |
| 地圖快取的上限 | 5120 | 1–104857600 MB | 立刻 | `AINA_MAPS_CACHE_MB` |

**瀏覽器**

| 項目 | 預設 | 範圍 | 什麼時候算數 | 環境變數 |
| --- | --- | --- | --- | --- |
| 提供瀏覽器 | 開 | 開、關 | 立刻 | `AINA_BROWSER` |
| 同時開著的瀏覽器 | 4 | 1–50 個 | 只影響之後新開的 | `AINA_BROWSER_MAX` |
| 每個人同時開著的 | 2 | 1–50 個 | 只影響之後新開的 | `AINA_BROWSER_MAX_PER_PERSON` |
| 一個瀏覽器的記憶體 | 4096 | 512–65536 MB | 調低時，正在用的先照舊 | `AINA_BROWSER_MEMORY_MB` |
| 閒置多久關閉 | 10 | 1–1440 分鐘 | 立刻 | `AINA_BROWSER_IDLE_MINUTES` |
| 用顯示卡畫網頁 | 不用 | 不用、自動選、Intel、NVIDIA | 下次啟動才用新的 | `AINA_BROWSER_GPU` |

**終端機**

| 項目 | 預設 | 範圍 | 什麼時候算數 | 環境變數 |
| --- | --- | --- | --- | --- |
| 提供終端機 | 開 | 開、關 | 立刻 | `AINA_TERMINAL` |
| 同時執行的指令 | 4 | 1–50 個 | 只影響之後新開的 | `AINA_TERMINAL_COMMANDS` |
| 指令平常能跑多久 | 10 | 1–1440 分鐘 | 只影響之後新開的 | `AINA_TERMINAL_MINUTES` |
| 指令最多能跑多久 | 60 | 1–1440 分鐘 | 只影響之後新開的 | `AINA_TERMINAL_MAX_MINUTES` |
| 每個專案的記憶體 | 2048 | 128–262144 MB | 調低時，正在用的先照舊 | `AINA_TERMINAL_MEMORY_MB` |
| 每個專案的工作資料夾 | 10240 | 100–10485760 MB | 調低時，正在用的先照舊 | `AINA_TERMINAL_DISK_MB` |
| 閒置多久停止 | 30 | 1–1440 分鐘 | 立刻 | `AINA_TERMINAL_IDLE_MINUTES` |
| 每個專案的程序數 | 200 | 20–10000 個 | 調低時，正在用的先照舊 | `AINA_TERMINAL_PROCESSES` |
| 磁碟至少要留多少 | 1024 | 100–1048576 MB | 立刻 | `AINA_TERMINAL_MIN_FREE_MB` |
| 執行 APP 的後端 | 開 | 開、關 | 立刻 | `AINA_APP_BACKEND` |
| APP 後端一個程序的記憶體 | 512 | 320–4096 MB | 只影響之後新開的 | `AINA_APP_BACKEND_MEMORY_MB` |
| APP 後端同時開幾個程序 | 16 | 1–16 個 | 立刻 | `AINA_APP_BACKEND_TOTAL` |
| 一個 APP 最多幾個程序 | 8 | 1–16 個 | 立刻 | `AINA_APP_BACKEND_PER_APP` |
| 一個後端程序同時處理幾個請求 | 20 | 1–200 個 | 立刻 | `AINA_APP_BACKEND_REQUESTS` |
| APP 後端排隊最多等多久 | 10 | 1–30 秒 | 立刻 | `AINA_APP_BACKEND_QUEUE_SECONDS` |
| APP 後端多久內要開始回應 | 30 | 1–300 秒 | 只影響之後新開的 | `AINA_APP_BACKEND_ANSWER_SECONDS` |
| APP 後端一個回應最長傳多久 | 5 | 1–60 分鐘 | 只影響之後新開的 | `AINA_APP_BACKEND_STREAM_MINUTES` |
| 回應後的收尾（waitUntil）最多多久 | 30 | 1–300 秒 | 只影響之後新開的 | `AINA_APP_BACKEND_AFTER_SECONDS` |
| APP 排程一次最長多久 | 5 | 1–60 分鐘 | 只影響之後新開的 | `AINA_APP_BACKEND_SCHEDULED_MINUTES` |
| 一個後端程序累計能用的 CPU 時間 | 60 | 2–3600 秒 | 只影響之後新開的 | `AINA_APP_BACKEND_CPU_SECONDS` |
| 一個後端程序的程序和執行緒 | 64 | 32–1000 個 | 只影響之後新開的 | `AINA_APP_BACKEND_THREADS` |

**內網和 DNS**

| 項目 | 預設 | 範圍 | 什麼時候算數 | 環境變數 |
| --- | --- | --- | --- | --- |
| DNS | 空白 | — | 立刻 | `AINA_DNS`、`AINA_BROWSER_DNS` |
| 時區 | 空白 | — | 下次啟動才用新的 | `TZ` |

**只能在啟動前決定**

| 環境變數 | 說明 | 為什麼不能在畫面改 |
| --- | --- | --- |
| `AINA_DATA` | 資料夾位置 | 設定就存在這個資料夾裡，要先知道它在哪裡 |
| `PORT`、`AINA_PORT` | 連接埠 | 容器對外的連接埠由 Docker 決定，程式改不到 |
| `PUID`、`PGID`、`UMASK` | 檔案的擁有者和權限 | 程式啟動前就要換好，Aina、瀏覽器和終端機要用一樣的 |
| `AINA_MASTER_KEY_FILE`、`AINA_MASTER_KEY` | 主金鑰 | 用來解開存起來的密碼、金鑰和其他機密，不能和它們放在一起 |
| `AINA_BROWSER_SOCKET`、`AINA_BROWSER_USERS`、`AINA_TERMINAL_SOCKET`、`AINA_TERMINAL_WORKSPACES`、`AINA_TERMINAL_RUNTIME`、`AINA_BACKEND_SOCKET`、`AINA_BACKEND_RUNTIME` | 服務之間的位置 | 容器之間共用，要在 compose 兩邊一起改 |
| `AINA_CHROMIUM` | Chromium 的位置 | 指定要執行哪個程式，能在畫面改就等於能執行任何檔案 |
| `AINA_BROWSER_ALLOW_PRIVATE`、`AINA_TERMINAL_ALLOW_PRIVATE`、`AINA_AUTOMATION_ALLOW_PRIVATE` | 測試用的例外位址 | 能連到伺服器自己，只給測試。一般的內網位址在「內網和 DNS」開放 |

<!-- /settings:doc -->

Compose 另外用到三個：`COMPOSE_PROFILES` 選要啟動哪些服務，`RENDER_NODE` 和 `RENDER_GID` 給顯示卡用，見[顯示卡加速](browser.md#顯示卡加速)。

要換對外的連接埠，Compose 改 `.env` 的 `AINA_PORT`，`docker run` 改 `-p` 左邊的數字，不要改 `PORT`。直接用這個埠連線時，[網址](#從別的裝置連線要列出網址)裡的埠也要一起改。

### 檔案的擁有者

`PUID` 和 `PGID` 只要設一次。用 Compose 時寫在 `.env`，Aina、瀏覽器、終端機和它們之間的 socket 都照這個值；用 `docker run` 時加 `-e PUID=… -e PGID=…`，只有一個容器的 `aina-single` 也一樣。

**查自己的編號：** 在主機上執行 `id 使用者名稱`，`uid=` 後面是 `PUID`，`gid=` 後面是 `PGID`。

**換編號：** 改 `.env`，再執行 `docker compose up -d`。Aina 啟動時會把 `/data` 改給新的擁有者，不用自己改，也不用刪除任何 volume。檔案多時要幾分鐘，做到一半被中斷的話，下次啟動會接著做完。

**不能用的編號：** `0`（root），還有 19998 到 59999。後面這一段留給終端機裡的專案，每個專案是一個系統使用者。Aina 用了其中一個，那個專案就能讀到不屬於它的東西，所以 Aina 會說明原因，然後不啟動。

啟動紀錄的前幾行會寫用哪個編號執行、`/data` 目前屬於誰，以及有沒有在改擁有者：

```
aina：以使用者 99、群組 100 執行（PUID、PGID），UMASK 是 022。
aina：/data 目前屬於 1000:1000，裡面有 1234 個檔案或資料夾要改成 99:100，正在處理。檔案多時要幾分鐘，請不要中斷。
aina：擁有者改好了。
```

改不了擁有者時 Aina 不會啟動，紀錄會寫原因。通常是 `/data` 在網路磁碟（NFS、SMB）上，請改放本機磁碟。

**`UMASK` 不影響這些：** 資料庫（`.db`，包括還原點）和 `master.key` 一律只有擁有者讀得到，終端機裡的指令一律用 `077`。

容器啟動時是 root，只做一件事：讓 `/data` 和 socket 屬於 `PUID:PGID`，然後切換成那個使用者執行伺服器。伺服器本身不用 root 執行，也沒有任何系統權限，除了 `/data` 和記憶體裡的 `/tmp` 都不能寫。

`docker run --user 99:100`（或 Compose 的 `user:`）也能用，但那時 `PUID` 和 `PGID` 沒有作用，容器不會改擁有者，`/data` 必須已經能被這個使用者寫入。同時用瀏覽器或終端機容器時請用 `PUID` 和 `PGID`，不要用 `user:`，不然 Aina 連不到它們。

### 放在反向代理後面

在「設定 → 網址和代理」加上使用者實際輸入的 HTTPS 網址，例如 `https://aina.example.com`，放第一個。反向代理要原樣轉送 `Host` 標頭：Aina 用它判斷請求是不是打到你設定的網址，不在清單裡就回 403。Aina 不讀 `X-Forwarded-Host`。Caddy 和 Traefik 預設就原樣轉送；nginx 要加 `proxy_set_header Host $http_host;`。登入 cookie 是否標成只走加密連線，看的是瀏覽器自己用的網址，不用另外送 `X-Forwarded-Proto`。

再填同一頁的「反向代理」告訴 Aina 前面有誰，它才會從 `X-Forwarded-For` 取得使用者的位址。填的時候，畫面會顯示這樣設 Aina 看到你的位址是什麼，和你裝置的位址一樣才是對的：

- 只有一層代理（Caddy、nginx、Traefik 直接接到 Aina）：填 `1`。
- 代理的位址固定：列出來，例如 `172.18.0.0/16` 或 `10.0.0.2,10.0.0.3`。Aina 從右往左跳過這些位址，取第一個不在清單裡的。

代理必須自己覆寫或附加 `X-Forwarded-For`，不能原樣轉送使用者送來的值，否則使用者可以假造位址。

**層數不要多填。** 多填一層，使用者自己送的位址就會被當真，他可以一直換位址，躲過登入次數的限制。

沒填卻收到代理標頭時，Aina 在紀錄印一次警告，並把位址當作不知道：裝置清單不顯示位址，登入次數只以帳號和瀏覽器計，不以位址計。這時「一個位址對很多帳號猜密碼」的限制不會生效，其他保護照常。AI 夥伴的連接申請也分不出來源，全部共用一個額度，有人大量申請時別人會被擋住。用檢視連結或 APP 公開連結進來的訪客也共用一個額度，一個人就能讓其他訪客都要等。

### Cloudflare

網址經過 Cloudflare（代理或 Tunnel）時，AI 夥伴和其他程式的請求可能在到達 Aina 之前就被擋下。兩種常見的樣子：

- 403，寫著 [error 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/)：[Browser Integrity Check](https://developers.cloudflare.com/waf/tools/browser-integrity-check/) 依請求的標頭擋下的，例如 Python 預設的 User-Agent。
- 回應標頭有 [`cf-mitigated: challenge`](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/)：Cloudflare 要對方做驗證，程式做不到。

**1010：只對給程式用的路徑關掉 Browser Integrity Check。** 在 Cloudflare 的 Rules [建一條 Configuration Rule](https://developers.cloudflare.com/rules/configuration-rules/create-dashboard/)（[免費方案可以建 10 條](https://developers.cloudflare.com/rules/configuration-rules/)），設定選 [Browser Integrity Check](https://developers.cloudflare.com/rules/configuration-rules/settings/) 關閉，條件填：

```text
http.host eq "aina.example.com" and (
  http.request.uri.path eq "/mcp"
  or http.request.uri.path eq "/connect.md"
  or starts_with(http.request.uri.path, "/.well-known/")
  or starts_with(http.request.uri.path, "/oauth/")
  or http.request.uri.path eq "/api/connect"
  or http.request.uri.path eq "/api/connect/token"
  or starts_with(http.request.uri.path, "/api/files/get/")
  or starts_with(http.request.uri.path, "/api/files/put/")
  or starts_with(http.request.uri.path, "/api/exports/get/")
  or starts_with(http.request.uri.path, "/api/avatars/put/")
  or starts_with(http.request.uri.path, "/git/")
  or starts_with(http.request.uri.path, "/hooks/")
)
```

`aina.example.com` 要換成你自己網址的主機名稱。有好幾個就都列，第一行改成 `http.host in {"aina.example.com" "aina.example.org"} and (`。

`/connect.md` 到 `/api/connect/token` 是連接用的。`/api/files/`、`/api/exports/` 和 `/api/avatars/put/` 的四個是 AI 夥伴用指令上傳下載的網址，`/git/` 給 `git`，`/hooks/` 給別的服務呼叫，它們一樣不是瀏覽器。用 SCIM 同步帳號的，再加 `/scim/`。其他路徑照舊。

放寬後少了什麼：Cloudflare 不再因為標頭可疑或沒有 User-Agent 而擋下這些路徑的請求，它們會直接到 Aina。Aina 自己的檢查不變：`/mcp` 和 `/git/` 要 token，上傳下載和 webhook 靠網址裡的密鑰，登記和申請連接本來就不用登入，其中登記不讓伺服器存任何東西，申請連接有次數限制（記得照上面填「反向代理」，不然所有來源共用一個額度）。這條規則只改這一個設定，你的 WAF 和速率限制照常。

**被要求驗證（challenge）時**，看是哪一項擋的（Cloudflare 的 Security Events 查得到）：

- Browser Integrity Check 對沒有或不標準的 User-Agent [也會要求驗證](https://developers.cloudflare.com/waf/tools/browser-integrity-check/)。用上面同一條規則。
- [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/)（免費方案）[不能只對部分路徑略過](https://developers.cloudflare.com/waf/feature-interoperability/)：Skip 規則沒有用，Configuration Rule 的設定裡也沒有它。只能整個網域關掉（整個網域少了對簡單自動程式的驗證），或者 AI 夥伴的來源位址固定時，用 [IP Access 規則](https://developers.cloudflare.com/waf/tools/ip-access-rules/)放行那個位址。代價是那個位址的請求不限路徑，都會略過你的自訂規則、速率限制和 WAF 受管規則，所以和別人共用的出口位址不要這樣放。
- [Super Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/super-bot-fight-mode/)（Pro 以上）可以用自訂規則對上面那些路徑略過，動作選 Skip，勾[「All Super Bot Fight Mode rules」](https://developers.cloudflare.com/waf/custom-rules/skip/options/)。走 Tunnel 的話，「Definitely Automated」要維持 Allow，不然 Tunnel 的連線可能被擋。
- [AI 爬蟲和 Agent 的存取政策](https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/)設成擋下 Agent 時，文件只寫了整個網域生效，沒有看到按路徑排除的方法。AI 夥伴被它擋住的話，把 Agent 改成允許。用 AI Crawl Control 擋爬蟲的，那是一條 WAF 自訂規則，[可以加路徑例外](https://developers.cloudflare.com/ai-crawl-control/configuration/ai-crawl-control-with-waf/)。
- Under Attack 模式可以用同樣的 Configuration Rule [只對這些路徑關掉](https://developers.cloudflare.com/waf/tools/security-level/)。

上面是照 2026-12 的官方文件寫的，沒有在實際的 Cloudflare 上試過。沒有確認：`git` 和各家 webhook 送出的請求會不會被擋（列進來是因為它們本來就由程式呼叫）。

### APP 的網址

AI 夥伴寫的 APP 就在 Aina 的網址底下的 `/app/<名稱>/`，不用另外設定網域、DNS 或憑證。反向代理要把 `/app/` 原樣轉送，也不要改掉 `Content-Security-Policy` 和 `Connection-Allowlist` 這兩個回應標頭：APP 靠它們和你的登入隔開。

反向代理也要能轉送 WebSocket。Aina 的終端機和瀏覽器即時畫面、APP 開發中的即時更新都用它。Caddy 和 Traefik 預設就可以，nginx 要加 `proxy_http_version 1.1;`、`proxy_set_header Upgrade $http_upgrade;` 和 `proxy_set_header Connection "upgrade";`。沒有轉送時，開發中的 APP 打得開，但存檔後要自己重新整理。

請用新版的瀏覽器：Chrome、Edge，或 Safari 16.4 以上。其他瀏覽器沒有測試過。

上線的 APP 一開始只有擁有者和開發者打得開。要給專案成員或有連結的人看，由擁有者在那個 APP 的「開放」打開。連結的隨機碼在網址裡，會出現在反向代理的存取紀錄，紀錄不要給別人看。

### APP 連到外部網站

APP 預設只連得到 Aina。它宣告要連的網站（例如地圖圖磚），上線後就連得到，APP 讀得到的資料和檔案都能送到那些網站。專案擁有者會在通知裡看到新增了哪些，在 APP 的「詳細資訊 → 連線」可以關掉任何一個，之後的新版也不會再打開。

- 連線是打開 APP 的那台電腦或手機直接發出的，不經過伺服器。對方看得到它的 IP 位址。
- 打開的人登入過那個網站時，APP 也可能用他的身分向它送出請求。
- AI 夥伴在它的瀏覽器裡試 APP 時，也連得到同一批網站。那時連線由伺服器發出，不帶任何登入。
- 關掉後，新打開的畫面馬上連不到。已經開著的畫面下一次讀寫資料時會重新載入；在那之前仍然連得到，要立刻停掉就關掉它。
- 有連結的訪客預設連不到外部網站，開放連結時可以一個一個勾選。
- 反向代理如果自己加 `Content-Security-Policy`，APP 會連不出去。

### Unraid 和 NAS

- 把 `/data` 掛到 cache 或 pool 的直接路徑，例如 `/mnt/cache/appdata/aina`，不要放在 `/mnt/user`。SQLite 在 `/mnt/user` 的 FUSE 檔案系統上可能遇到檔案鎖定問題。
- 用 Compose 時，掛載路徑寫在 [`compose.override.yaml`](#自己的修改放在-composeoverrideyaml)。
- 在 Unraid 把 `PUID` 設 `99`，`PGID` 設 `100`（`nobody` 和 `users`）。其他 NAS 用 `id 使用者名稱` 查，例如 Synology 的第一個使用者通常是 `1026` 和 `100`。
- 資料夾要放在本機磁碟。網路磁碟（NFS、SMB）上的 SQLite 不可靠。
- 用 Unraid 的介面（Docker → Add Container）安裝時，打開右上角的「Advanced View」，把下面這行貼到「Extra Parameters」。Privileged 維持關閉。

  ```
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777
  ```

  用含 Chromium 的 `aina-single` 時改貼這行。先把 repo 的 `deploy/browser-seccomp.json` 放到 `/mnt/user/appdata/aina-deploy/`，`seccomp=` 後面一定要是完整路徑：

  ```
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777 --init --shm-size 1g --security-opt seccomp=/mnt/user/appdata/aina-deploy/browser-seccomp.json
  ```

  連接埠和 `/data` 的路徑填在同一頁的其他欄位。`AINA_ORIGIN`、`AINA_LANGUAGE`、`PUID`、`PGID` 和 `UMASK` 用「Add another Path, Port, Variable, Label or Device」各加一個 Variable。

### 子程序的隔離

匯入、匯出、APP 建置、SQL 查詢、公式計算、文件的 Markdown、換頭貼，以及圖片縮圖和 HEIC，都要處理別人給的內容。Aina 在另外的程序裡做這些事，那些程序在收到內容之前就先把自己鎖起來，不能開檔案、連網路或啟動程式。

Aina 每次啟動都會實際試一次。鎖不住時，**這六項功能會停用，其他功能照常**，紀錄裡有一行「已停用匯入、匯出……」和原因。用 `docker compose logs aina | grep -E '已停用匯入|檢查子程序'` 查看，沒有東西就是正常。

| 紀錄寫的原因 | 怎麼修 |
|---|---|
| 主機的核心沒有 seccomp | 核心要 3.17 以上，而且編入 `CONFIG_SECCOMP_FILTER`。用 `zgrep CONFIG_SECCOMP_FILTER /proc/config.gz` 查看。有些 Synology 機型沒有，這種主機請把 Aina 裝在虛擬機器裡 |
| 容器不准子程序加上自己的 seccomp 限制 | 拿掉 `compose.yaml` 裡 `aina` 自訂的 `seccomp=` 設定，用 Docker 內建的 |
| 子程序關上之後還是做得到這些事，或做不出限制的清單 | 這是 Aina 的錯誤，請回報，並附上那一行 |
| 檢查子程序有沒有關住時，子程序沒有回應 | 多半是機器太忙或記憶體不夠。下次有人用到時會再檢查一次，一直出現就看主機的記憶體 |

不需要 `privileged`，也不需要多給任何權限。做法和限制在[決定 33](../../decisions/33-confined-children.md)。

### APP 的後端要的核心

APP 的後端在終端機容器裡執行，每個人的程序要互相隔開。Aina 啟動時問核心有沒有 Landlock，再選做法，不用設定。兩種都要 `compose.yaml` 裡給後端的那 18 行，從 0.1 升級的人要[自己加](#更新-composeyaml)：

- **有 Landlock**（Linux 5.13 以上而且有開）：用它列出後端可以碰的檔案。
- **沒有 Landlock**：把後端關在映像裡只有系統程式的資料夾。需要 Linux 5.9 以上。APP 的程式少幾樣功能，AI 夥伴的說明裡有寫。

兩種擋的東西一樣，差別在[決定 28](../../decisions/28-app-backend.md#核心沒有-landlock-時)。兩種都不行時**只有後端不執行，其他功能照常**。在主機上執行：

```sh
perl -e '$r=syscall(444,0,0,1); print $r>0 ? "landlock OK, ABI $r\n" : "landlock NO: $!\n"'
```

它只問核心支援到哪一版，不改任何設定，amd64 和 arm64 都能用。

| 看到什麼 | 怎麼修 |
|---|---|
| `landlock OK, ABI` 加一個數字 | 不用做什麼 |
| `landlock NO: Function not implemented` | 核心沒有編進 Landlock。用 `uname -r` 看版本，5.9 以上就不用做什麼。更舊的話更新主機的系統，或把 Aina 裝在虛擬機器裡，裡面用新的 Linux |
| `landlock NO: Operation not supported` | 核心有 Landlock，但開機時沒有開。後端照樣能執行，不用做什麼。想改用 Landlock 的話，把 `landlock` 加進開機參數 `lsm=` 的清單，原本的項目都要留著，再重新開機。原本的項目用 `cat /sys/kernel/security/lsm` 看 |

看到別的錯誤時，後端不會執行：Aina 只在得到上面這兩種回答時才用另一種做法。NAS 的核心常常比較舊，安裝前先查。啟動之後，管理員在「設定 → 終端機」的「APP 的後端」看得到能不能執行和原因。其他人會看到什麼，見[終端機](terminal.md#app-的後端)。

後端和專案的終端機指令共用終端機容器的記憶體（`compose.yaml` 的 `mem_limit`，6 GB）。Aina 平均每 0.1 秒看一次用量，超過上限就結束，但擋不住一瞬間吃滿。吃滿時核心先砍後端，再砍指令，所以沒做錯事的 APP 也可能有一次請求失敗，下一次就會重開。常常發生時，調高 `mem_limit`，或調低「APP 後端同時開幾個程序」和「每個專案的記憶體」。

<a id="notifications"></a>

## 手機和電腦通知

所有專案裡等你處理的事，側邊欄的「通知」頁都列得出來，錯誤和最近的修改也在那裡。

你不在電腦前時，有事等你，Aina 可以跳通知：有事等你核准、AI 夥伴需要幫忙、你的 AI 夥伴讓 APP 上線了，或自動化失敗了。點通知就到那個畫面。通知只寫是這四種的哪一種。

在「設定 → 通知」開啟，每台要收通知的裝置各開一次。「傳一則試試看」可以確認送不送得到。

- **要有 HTTPS 的網址。** 「設定 → 網址和代理」的清單裡要有一個 HTTPS 網址，Aina 用它向推播服務說明是誰送的。也要從那個網址打開 Aina：用 HTTP 打開時，瀏覽器不給通知。
- **iPhone 和 iPad：**先用 Safari 的分享按鈕把 Aina 加到主畫面，再從主畫面打開的 Aina 裡開啟通知。
- **伺服器要能連到網際網路。** 每一則通知由 Aina 用 HTTPS 直接送到瀏覽器廠商的推播服務（Apple、Google、Mozilla 或 Microsoft），不走 `HTTP_PROXY`。只服務區域網路的 NAS 要允許它對外連線。網路上的代理工具用自己的位址回答 DNS 時，在「設定 → 內網和 DNS」填真正的 DNS 伺服器。
- **那些服務看得到什麼：**通知內容有加密。他們看得到的是什麼時候送、送到哪台裝置，和你的 Aina 網址。

在某台裝置登出後，它就不再收到通知。重新登入後要再開一次。別人用同一個瀏覽器登入時，你在那裡的通知也會停掉。

## 升級

用發佈好的映像時，在放 `compose.yaml` 的資料夾：

```sh
docker compose pull && docker compose up -d
```

只會下載有變的層。只改程式的版本通常是幾 MB，各種情況的數字在[決定 39](../../decisions/39-images.md)。用 `main` 時，`aina` 每個新版本都會重新建立容器，`browser` 和 `terminal` 只有自己的內容變了才會，沒變的話裡面開著的網頁和正在跑的指令不受影響。改 `AINA_TAG`（換版本號或退回舊版）會讓三個都重新建立。

`main` 每週一會用當週的 Debian 和 Alpine 套件（包括 Chromium）重新發佈，所以沒有新版本時，每週跑一次上面那行就拿得到安全修補。版本號的標籤（例如 `1.2.3`）發佈後不再更新。

現在跑的是哪一版，看「設定 → 關於」：有版本和 commit。

[版本說明](https://github.com/gnehs/Aina/releases)提到 `compose.yaml` 有改時，要[更新 compose.yaml](#更新-composeyaml)，再跑上面那行。

### 更新 compose.yaml

沒有改過這個檔案的話，照安裝的第 2 步重新取出來。自己維護一份時，只改版本說明提到的地方。

**從 0.1 升級到 0.2：給 APP 的後端 18 行暫存空間。** 沒有這幾行，APP 的後端不會執行，管理員在「設定 → 終端機」的「APP 的後端」看得到原因，其他照常。不用終端機服務的話不用加。

1. 找到 `terminal` 服務的 `tmpfs:`。原本的 `/tmp` 和 `/run` 兩行留著。
2. 在同一個清單後面貼上這 18 行，縮排和那兩行對齊：

   ```yaml
   - /usr/aina:size=256m,mode=0711
   - /usr/aina/tmp/1/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/2/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/3/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/4/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/5/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/6/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/7/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/8/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/9/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/10/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/11/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/12/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/13/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/14/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/15/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/16/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/17/own:size=64m,nr_inodes=10k,mode=0700
   ```

3. 重新建立容器：

   ```sh
   docker compose up -d
   ```

4. 等一分鐘，執行 `docker compose logs terminal | grep 'backend program'`。最後一行是 `backend program ready` 就好了。是 `not offered` 的話，後面寫了原因。

這 18 行都是放在記憶體的暫存空間：1 個 256 MB，17 個 64 MB，用到才占，算在容器的 `mem_limit` 裡。它們沒有掛進主機的資料夾，也不用多給容器權限。改回 0.1 時可以留著。

**裝的是 0.2 發佈前的 `main`，而且加過 18 行 `/run/aina-backend` 開頭的：** 那是舊的位置，只有它們的話後端不會執行。把那 18 行刪掉，換成上面的 18 行，再做第 3 步和第 4 步。從 0.1 升級的人沒有這些行，不用找。

### 從原始碼升級

```sh
git pull
docker compose up -d --build
```

自己建置的映像，系統套件固定在 `Dockerfile` 開頭的 `DEBIAN_SNAPSHOT` 和 `ALPINE_REFRESH` 兩個日期。要拿比那更新的安全修補，建置時給今天的日期：

```sh
docker compose build --build-arg DEBIAN_SNAPSHOT=$(date -u +%Y%m%dT000000Z) --build-arg ALPINE_REFRESH=$(date -u +%F)
docker compose up -d
```

這樣做之後，每次升級都用這兩行。改回 `up -d --build` 會用回 `Dockerfile` 寫的日期。

### 升級前記下目前的版本

用發佈好的映像時，升級前執行這行，它印出可以退回來的標籤，例如 `sha-0123456789ab-20261221`：

```sh
docker inspect -f 'sha-{{printf "%.12s" (index .Config.Labels "org.opencontainers.image.revision")}}-{{index .Config.Labels "io.github.aina.packages-date"}}' "$(docker compose ps -q aina)"
```

### 升級時資料庫的變化和退回舊版

啟動時，如果有還沒套用的資料庫升級（migration），伺服器先用 `VACUUM INTO` 把要改的資料庫複製一份，再套用。複本放在 `/data/pre-migration/<時間>-<名稱>/`，名稱是 `aina`，或 `<專案編號>-data`、`<專案編號>-log`。每個資料庫保留最近 3 份。複製失敗時不升級，伺服器直接停下來報錯。資料庫裡有這個版本不認得的升級，或已套用的升級檔被改過時，伺服器會說明原因並拒絕啟動，不會改動資料夾。

要退回舊版，把 `.env` 的 `AINA_TAG` 改成升級前記下的標籤（從原始碼建置時 `git checkout` 舊版），停止容器。新版本沒有升級過資料庫的話，直接啟動舊版就好：`docker compose pull && docker compose up -d`。舊版拒絕啟動、說有不認得的升級時，再把 `pre-migration/` 裡對應的 `.db` 複製回原位置（先刪掉原位置的 `-wal` 和 `-shm`），然後啟動。**這樣會失去升級之後寫進那些資料庫的所有資料。**

## 用 HTTP 的風險

Aina 本身不提供 HTTPS。只用 HTTP 連線時，內容、登入連結和登入 cookie 在網路上都是明文，同一個網路上的人看得到。HTTP 下 cookie 也不能標成只走加密連線。所以 HTTP 只適合你信任的區網，或前面有 VPN、Tailscale 這類加密通道。

passkey 需要 HTTPS（`localhost` 例外），所以用 HTTP 連線時登入頁只提供帳號密碼。密碼在 HTTP 下同樣以明文經過網路，這是 HTTP 本身的限制，不是密碼登入造成的。

HTTP 下瀏覽器也不讓網頁讀剪貼簿，所以在試算表和瀏覽器的右鍵選單按「貼上」，可能貼不到別的程式複製的內容。請改用 Ctrl+V 或 ⌘V，複製不受影響。AI 夥伴寫的 APP 也用不到剪貼簿和 `crypto.randomUUID` 這類只給 HTTPS 的功能。

帳號選單的「安裝 Aina…」可以把 Aina 加到主畫面，有自己的視窗。iPhone 和 iPad 用 HTTP 也可以；Android 用 HTTP 只能加成捷徑，電腦上的 Chrome 和 Edge 用 HTTP 不會提供安裝。

APP 上線後，「詳細資訊」標題「⋯」裡的「加到主畫面…」可以把那個 APP 單獨加到主畫面，有自己的圖示和名稱。用 HTTPS（或 `localhost`）開 Aina、瀏覽器是 Chrome 或 Edge 158 起時，裡面有「安裝到這個裝置」，按了打開 APP，再按一次就裝好，已經裝了 Aina 也可以。沒有這個按鈕時，已經裝了 Aina 的 Chrome 和 Edge 不會讓你再裝 APP，先移除 Aina，裝好 APP，再把 Aina 裝回來。

對外開放時，請放在有 HTTPS 的反向代理或隧道後面。

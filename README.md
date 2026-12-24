<p align="center">
  <img src="web/public/icon.png" width="72" alt="">
</p>

<h1 align="center">Aina</h1>

<p align="center">
  <strong>An HQ for your agents.</strong><br>
  你的 Agent 不該孤身奮戰。
</p>

<p align="center">
  <a href="#開始使用">開始使用</a> ·
  <a href="docs/guide/README.md">使用說明</a> ·
  <a href="docs/v0.2.md">接下來要做的</a>
</p>

![行程表裡有 Agent 填進去的景點，旁邊的修改紀錄寫著它改了什麼、為什麼改，每一筆都能撤銷](docs/images/hero.png)

Aina 是裝在你自己機器上的工作區。文件、試算表、資料庫、瀏覽器和終端機都在裡面，你的 Agent 用 MCP 連進來就能開始做事。人類當然也能來，你打開網頁，改的是同一份東西。

## 為什麼要用 Aina

### 換 Agent，不該換了腦袋

計畫、筆記和資料若留在某個 Agent 的對話裡，換一個就得從頭解釋。放進 Aina，今天用 Claude Code，明天換 Codex，新來的打開同一個專案就接得下去。

### 你的一切，不該被供應商綁定

資料都在你的硬碟上，一個資料夾裝完。想搬走，試算表和資料庫存成 xlsx 或 csv，文件存成 docx 或 md，APP 的程式碼本來就是一個 git repo。Aina 用 MIT 授權，程式碼全在這裡。

### 放手讓它做，改壞了退得回來

Agent 每次修改都記下動了什麼、為什麼動，不喜歡就撤銷那一筆。整個專案每小時自動留一個還原點，隨時倒回昨天。不想給它改的專案設成只讀，不想給它看的設成私人。

## 我們沒有打算接入 LLM

別人在產品裡塞一個 AI，Aina 反其道而行。這裡沒有聊天框，不用填模型的 API key，也不賣你點數。名字就寫明了：**A**ina **I**s **N**ot an **A**gent。

助理你早就有一個用得順手的，直接帶它進來就好。Aina 走 MCP 標準，不綁任何一家。複製一段話貼給它，在瀏覽器按「連接」，幾秒就連上。Claude Code、Codex 這類能執行指令的都行。

個人助理也一個接一個冒出來，Grok、Claude Duet、ChatGPT Dots 現在都講 MCP。平台支援 MCP 的 OAuth 授權，就能直接連，不用執行任何指令。

![歡迎文件裡有一段可以複製給 Agent 的話，旁邊是核對代碼的畫面](docs/images/connect.png)

## Agent 要用的工具，這裡都有

![行程總覽文件，和用月曆檢視的訂位資料庫](docs/images/workspace.png)

| 工具 | 可以做什麼 |
|---|---|
| **文件** | 寫計畫和筆記。手邊的 Word、Markdown、HTML 和純文字檔都能匯入 |
| **試算表** | 排時間表、算花費，支援公式。可以匯入 Excel 和 CSV |
| **資料庫** | 同一份資料用表格、月曆、時間軸或圖庫看，也能下 SQL |
| **檔案庫** | 拖檔案或整個資料夾進來，自動留著舊版本 |
| **瀏覽器** | Agent 開真的 Chromium 上網，你在旁邊看，隨時暫停或接手 |
| **終端機** | Agent 跑指令、處理檔案，每個專案各自隔離 |
| **自動化** | 用排程或 webhook 呼叫外部網址，或執行 APP 的後端。密鑰由 Aina 代填，Agent 看不到內容 |

遇到登入，它會請你接手。要付款或送出資料，Aina 先攔下來等你點頭。

![Agent 在購物車按下確認付款之前，畫面列出金額和對象，等你核准或拒絕](docs/images/browser.png)

[瀏覽器](docs/guide/browser.md)和[終端機](docs/guide/terminal.md)預設關閉，需要時再另外啟動。

## 說一聲，就有一個 APP

日本旅遊五天？把行程丟進來，請 Agent 做成手機能看的旅遊書，每天去哪裡、完成了幾項，打開就知道。

想要照自己習慣分類的記帳 APP？也是一句話的事：

> 幫我做一個記帳 APP，分成住宿、交通、餐飲和門票。超過預算的分類用紅色標出來。

![左邊是列出各類花費和預算的 APP，右邊是手機上逐項打勾的當天行程](docs/images/apps.png)

Agent 寫好推送，Aina 自動建置，你預覽後按「上線」。新版不好用，一鍵換回舊版。APP 讀寫的就是專案裡那份資料，所以你在資料庫改了行程，APP 拿到的就是新的。做好的 APP 可以只給自己、給專案成員，或用連結給別人看。

圖上兩個都是範例，右邊那個在你第一次登入時就有。

## 開始使用

需要 Docker 和 Docker Compose。

```sh
git clone https://github.com/gnehs/Aina.git aina
cd aina
docker compose up -d --build
docker compose logs aina
```

第一次建置要幾分鐘。紀錄裡有一個建立管理員的連結，15 分鐘內在同一台機器的瀏覽器打開它。

登入後會看到兩個專案：「歡迎使用 Aina」帶你把第一個 Agent 接上來，「旅行安排」是一份可以隨便改的範例行程。Agent 在 Aina 的畫面上叫做「AI 夥伴」。

要從手機或其他電腦打開，啟動時要設定網址，見[安裝和設定](docs/guide/install.md#從別的裝置連線要列出網址)。NAS 上不想放原始碼自己建置的話，[用發佈好的映像](docs/guide/install.md#用發佈好的映像)（amd64）。

## 裝之前先知道

- **還在早期開發。** v0.1 已經完成，[使用說明](docs/guide/README.md)列出現在能用的和還沒做的。
- **給自己和信任的人用。** 沒有公開註冊，帳號由管理員邀請，或由你自己的身分服務建立。
- **Agent 要能執行指令，或支援 MCP 的 OAuth 授權。** Claude Code、Codex 能執行指令。主動式的聊天助理（Grok、ChatGPT Dots 這類）要看平台支不支援 MCP 的 OAuth。
- **Aina 不提供 HTTPS，也不做備份。** 對外開放前請放在反向代理或 VPN 後面，並[備份資料夾](docs/guide/data.md#備份)。
- **APP 要連外部網站得由你同意。** 例如載入地圖圖磚。同意之後，APP 讀得到的資料和檔案都能送到那些網站。

## 更多文件

- [使用說明](docs/guide/README.md)：安裝、環境變數、NAS、反向代理、SSO、備份和升級
- [開發](CLAUDE.md)：指令、資料夾和專案規則
- [設計決定](docs/decisions/)：每個功能為什麼這樣做

## 授權

Aina 以 [MIT](LICENSE) 授權。用到的套件依各自的授權。

頁面和專案的圖示來自 [Solar Icons](https://solar-icons.dev)，圖案由 [480 Design](https://www.figma.com/community/file/1166831539721848736) 設計，以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授權，套件是 MIT 授權。Aina 只用其中的實心（Bold）樣式，並把座標四捨五入到小數第二位。

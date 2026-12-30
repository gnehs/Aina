<p align="center"><a href="README.md">English</a> · 繁體中文 · <a href="README.ja.md">日本語</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <img src="web/public/icon.png" width="72" alt="">
</p>

<h1 align="center">Aina</h1>

<p align="center">
  <strong>An HQ for your agents.</strong><br>
  別讓你的 Agent 孤軍奮戰。
</p>

<p align="center">
  <a href="https://aina.gnehs.net/">官網</a> ·
  <a href="https://aina.gnehs.net/#film">操作影片</a> ·
  <a href="https://aina.gnehs.net/compare/">比較</a> ·
  <a href="#開始使用">開始使用</a> ·
  <a href="docs/guide/zh-TW/README.md">使用說明</a> ·
  <a href="docs/v0.4.md#ideas">接下來可能做的</a>
</p>

![行程表裡有 AI 夥伴加進去的幾站，旁邊的修改紀錄寫著它改了什麼、為什麼改，每一筆都能撤銷](docs/images/zh-TW/hero.webp)

Aina 是裝在你自己機器上的工作區。文件、試算表、資料庫、瀏覽器和終端機都備齊了，你的 Agent 用 MCP 來報到，當天上工。人類也歡迎，你打開網頁，改的就是同一份，不用再互傳「最終版」。

## 為什麼要用 Aina

### 換 Agent，不用換腦袋

計畫、筆記和資料若留在某個 Agent 的對話裡，換一個就得從頭解釋。放進 Aina，今天用 Claude Code，明天換 Codex，新同事打開同一個專案就能接手，交接會議都省了。

### 你的東西，不該被供應商綁架

資料都在你的硬碟上，一個資料夾裝完。哪天想搬走，不用辦離職手續：試算表和資料庫存成 xlsx 或 csv，文件存成 docx 或 md，APP 的程式碼本來就是一個 git repo。Aina 採 MIT 授權，程式碼全在這裡。

### 放手讓它做，改壞了隨時還原

Agent 每次修改，都會交代動了什麼、為什麼動，比有些同事還清楚。不喜歡，就撤銷那一筆。整個專案每小時自動留一個還原點，隨時可以倒回昨天。不想讓它改的專案設成「只讀」，不想讓它看的設成「私人」。

## 我們沒打算接 LLM，AI 請自備

別人在產品裡塞一個 AI，Aina 反其道而行。這裡沒有聊天框，不用填模型的 API key，也沒有點數要儲值。名字裡就講明白了：**A**ina **I**s **N**ot an **A**gent。

助理你早就有一個用得順手的，直接帶它進來就好。Aina 走 MCP 標準，不綁任何一家。複製一段話貼給它，在瀏覽器按「連接」，幾秒就連上。Claude Code、Codex 這類能執行指令的都行。

個人助理也一個接一個冒出來，Grok、Claude Duet、ChatGPT Dots 現在都講 MCP。平台支援 MCP 的 OAuth 授權，就能直接連，不用執行任何指令。

![歡迎文件裡有一段可以複製給 Agent 的話，旁邊是核對代碼的畫面](docs/images/zh-TW/connect.webp)

## Agent 要的工具都在這，人類也歡迎

![行程總覽文件，和加總旅費的試算表](docs/images/zh-TW/workspace.webp)

| 工具 | 可以做什麼 |
|---|---|
| **文件** | 寫計畫、記筆記，試算表和資料庫可以直接嵌進來。手邊的 Word、Markdown、HTML 和純文字檔都能匯入 |
| **試算表** | 排時間表、算花費，支援公式。可以匯入 Excel 和 CSV |
| **資料庫** | 同一份資料，想用表格、月曆、時間軸還是圖庫看都行，也能下 SQL |
| **行事曆** | 所有專案接下來的事都在一頁，看月曆或清單都行，不想看的可以關掉 |
| **檔案庫** | 檔案或整個資料夾拖進來就好，舊版本會自動留著 |
| **瀏覽器** | Agent 開真的 Chromium 上網，你在旁邊看，隨時可以暫停或接手 |
| **終端機** | Agent 在這裡跑指令、處理檔案，專案之間互相隔離 |
| **自動化** | 時間到了，或收到 webhook，就去呼叫外部網址，或執行 APP 的後端。金鑰由 Aina 代填，不會交給 Agent |

遇到要登入的網站，Agent 會請你接手。要付款或送出資料，Aina 會先攔下來等你點頭。用圖片做的按鈕可能認不出來。

![Agent 在購物車按下確認付款之前，畫面列出金額和對象，等你核准或拒絕](docs/images/zh-TW/browser.webp)

[瀏覽器](docs/guide/zh-TW/browser.md)和[終端機](docs/guide/zh-TW/terminal.md)預設關閉，要用的時候再另外啟動。

## 想要什麼 APP，叫 Agent 做

日本旅遊五天？沒問題，你的旅遊書馬上來。把行程丟進來，請 Agent 做成手機能看的，每天去哪裡、完成了幾項，打開就知道。

想要自己的記帳 APP？小事一樁：

> 幫我做一個記帳 APP，分成住宿、交通、餐飲和門票。超過預算的分類用紅色標出來。

![左邊是列出各類花費和預算的 APP，右邊是手機上逐項打勾的出發前準備](docs/images/zh-TW/apps.webp)

Agent 寫好推送，Aina 自動建置、上線，並告訴你改了什麼。新版不好用，一鍵換回舊版。想每次自己按上線也可以。APP 讀寫的就是專案裡那份資料，所以你在資料庫改了行程，APP 也會跟著變。做好的 APP 可以只給自己、給專案成員，或用連結給別人看。

圖上兩個都是範例，右邊那個在你第一次登入時就有。

## 開始使用

NAS、家裡的伺服器、閒置的筆電都可以，只要有 Docker 和 Docker Compose。要用瀏覽器和終端機的話，Docker 要 26 以上。

### 請 Agent 裝

到[安裝頁](https://aina.gnehs.net/install/)複製一段 prompt，貼給那台機器上的 Claude Code 或 Codex。它會照[安裝說明](docs/guide/zh-TW/install.md)一步一步做，該由你決定的會先問你。

### 自己裝

```sh
git clone https://github.com/gnehs/Aina.git aina
cd aina
echo AINA_LANGUAGE=zh-TW >> .env
docker compose up -d --build
docker compose logs aina
```

第三行決定紀錄和伺服器的語言，介面的語言每個人登入後自己選。第一次建置要幾分鐘，剛好泡杯咖啡。紀錄裡有一個建立管理員的連結，15 分鐘內在同一台機器的瀏覽器打開它。

登入後會看到兩個專案：「歡迎使用 Aina」帶你把第一個 Agent 接上來，「北海道旅遊」是一份可以隨便改的範例行程。記得到「設定 → 登入方式」設定密碼，不然登出後要在主機上產生連結才進得來。網址是 HTTPS 或 `localhost` 時，也可以用 passkey。Agent 在 Aina 的畫面上叫做「AI 夥伴」。

要從手機或其他電腦打開，啟動時要設定網址，見[安裝和設定](docs/guide/zh-TW/install.md#從別的裝置連線要列出網址)。x86-64 的機器不想自己建置的話，可以[用發佈好的映像檔](docs/guide/zh-TW/install.md#用發佈好的映像)。

不想半夜爬起來重開機？雲端版還沒開放，可以先[留下 email](https://aina.gnehs.net/pricing/)，開放時會通知你。

## 裝之前先知道

- **還在早期開發。** v0.5 已經完成，[使用說明](docs/guide/zh-TW/README.md)列出現在能用的和還沒做的。
- **給自己和信得過的人用。** 沒有公開註冊，帳號由管理員邀請，或由你自己的身分服務建立。
- **Agent 要能執行指令，或支援 MCP 的 OAuth 授權。** Claude Code、Codex 能執行指令。主動式的聊天助理（Grok、ChatGPT Dots 這類）要看平台支不支援 MCP 的 OAuth。
- **Aina 不提供 HTTPS，也不做備份。** 對外開放前請放在反向代理或 VPN 後面，並[備份資料夾](docs/guide/zh-TW/data.md#備份)。
- **APP 連哪些外部網站，你看得到也關得掉。** 例如載入地圖圖磚。連得到的時候，APP 讀得到的資料和檔案都能送到那些網站。

## 更多文件

- [官網](https://aina.gnehs.net/)：操作影片和安裝指南，有繁體中文、简体中文、日本語和 English
- [使用說明](docs/guide/zh-TW/README.md)：安裝、環境變數、NAS、反向代理、SSO、備份和升級
- [開發](CLAUDE.md)：指令、資料夾和專案規則
- [設計決定](docs/decisions/)：每個功能為什麼這樣做

## 授權

Aina 以 [MIT](LICENSE) 授權。用到的套件依各自的授權。

頁面和專案的圖示來自 [Solar Icons](https://solar-icons.dev)，圖案由 [480 Design](https://www.figma.com/community/file/1166831539721848736) 設計，以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授權，套件是 MIT 授權。Aina 只用其中的實心（Bold）樣式，並把座標四捨五入到小數第二位。

APP 的封面用 [Takumi](https://takumi.kane.tw)（MIT 或 Apache-2.0）畫，字型是 [Noto Sans](https://fonts.google.com/noto)（[SIL Open Font License](https://openfontlicense.org)）。表情符號來自 Twitter 和其他貢獻者的 [Twemoji](https://github.com/jdecked/twemoji)，以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授權，由 [twemoji-colr-font](https://www.npmjs.com/package/twemoji-colr-font) 做成字型。

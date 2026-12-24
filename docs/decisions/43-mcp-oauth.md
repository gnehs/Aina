# 43　貼上 MCP 網址就能連接（MCP OAuth）

使用者 2026-12-23：從 v0.2 提前到 v0.1。Rakazo 的連接卡只收 MCP 網址，按下去回「Could not start MCP OAuth」，因為 Aina 沒有 OAuth。這是[決定 18](18-connect-agent.md)「下一輪」的那一欄。

## 使用者看到什麼

1. 在 Rakazo 這類工具貼上 `https://aina.example.com/mcp`，按連接。
2. 瀏覽器打開 Aina 的確認頁。沒登入就先登入。
3. 頁面寫「Rakazo 想連到你的 Aina」和「同意後會回到 rakazo.example」加上路徑。按「連接」。
4. 瀏覽器回到那個工具，已經連上。

確認頁和決定 18 是同一頁：可以改名、接到原本的 AI 夥伴、選到期日。不同的只有兩件：沒有代碼要核對，改成顯示會回到哪個網站。

按「這不是我的」會停在 Aina 的「已經拒絕」，不會回到那個工具。申請可能是別人騙你打開的，這時不該把你送去他的網站。

## 邀請文字先給 MCP 網址（2026-12-24）

決定 18 的那段話寫死「先讀 `connect.md`，照著做」，`connect.md` 一開頭就是用 shell 申請、把 token 存成檔案。支援 OAuth 的平台（例如 Muse）本來不用執行任何指令，卻一開始就被帶進裝置授權，還可能被平台自己的安全檢查擋下。

所以同一段話改成兩種 Agent 都能用：

```
請用 MCP 連到我的 Aina：https://aina.example.com/mcp
支援 OAuth 就直接連，我會在瀏覽器確認。
不支援再讀 https://aina.example.com/connect.md?l=zh-TW，照裡面的步驟申請。名字用你平常的稱呼，系統寫你在哪個工具或平台上執行。
```

- `connect.md` 在任何指令之前先請 Agent 選連接方式。走 OAuth 的跳過裝置授權，只讀最後給所有人的「連上之後」和「Aina 可以做什麼」。
- 裝置授權那一段寫明它照 RFC 8628、連到哪裡、暫存放哪裡、token 最後存在哪裡。「由使用者決定」和「不要把 token 印出來」照舊。
- 走 OAuth 時沒有代碼，所以畫面和說明不再說每個 AI 夥伴都會給代碼。
- 確認頁和兩種流程的程式都沒有變。已經複製出去的舊文字照樣能用，會讀到新的 `connect.md`。
- 網址後面的 `?l=` 是這段話的語言，因為 AI 夥伴自己去抓時不會說它要哪一種。沒有或不認得時，照請求和伺服器的語言。四種語言的指令、位址和參數都相同（2026-12-24）。

## 流程和位址

照 MCP 授權規格：OAuth 2.1 的授權碼加 PKCE（只收 S256），公開客戶端，沒有客戶端密碼。

| 位址 | 做什麼 |
|---|---|
| `/mcp` 沒有 token 或 token 無效 | 401，`WWW-Authenticate: Bearer resource_metadata="…"`。帶了無效的 token 時加 `error="invalid_token"` |
| `GET /.well-known/oauth-protected-resource`，後面可以加 `/mcp` | RFC 9728 |
| `GET /.well-known/oauth-authorization-server` | RFC 8414 |
| 其他 `/.well-known/…` | 404，不再回 Aina 的首頁 |
| `POST /oauth/register` | RFC 7591 |
| `GET /oauth/authorize` | 記下申請，導到 `/connect/代碼` |
| `POST /api/connect/token` | 多收 `grant_type=authorization_code` |

所有網址都用這個請求打開 Aina 的那一個（`siteOf`），和 `connect.md` 相同。

## 資料形狀

**登記不存任何東西。** `client_id` 就是登記的內容（名稱和導回網址）編成的字串，收到時用同一個 schema 再讀一次。登記本來就是任何人不用登入都能做的，所以簽章或資料表都不會讓它更可信。這樣沒有人能用登記塞滿資料庫，伺服器重開後工具存著的 `client_id` 也還能用。

工具一次登記好幾個導回網址時（Cursor 同時送 `cursor://`、`https://` 和本機的 `http://`），不收的丟掉，回應只列收下的；一個都不剩才回 `invalid_redirect_uri`。

工具自己的登入要把 `state` 綁在使用者的瀏覽器上，不然別人可以把他的授權結果接到你在那個工具的帳號。這是工具那一邊的事，Aina 驗不到。

**申請是同一種申請。** `auth/connect.ts` 的 `Request` 把「token 怎麼交出去」收成一欄：

- `poll`：申請密碼的雜湊、詢問的間隔。決定 18 的流程，行為不變。
- `return`：`clientId`、`redirectUri`、`state`、`challenge`，和同意後才有的授權碼雜湊。

次數限制、總量、10 分鐘過期、一個申請只能決定一次、token 在交出的那一刻才產生，兩種共用同一段程式。

**授權碼**在同意時產生，只存雜湊，只出現在同意的那個回應裡。之後再讀這個申請不會再看到。同一個人再按一次同意，會換一個新的授權碼，舊的失效。

## 安全

| 風險 | 處理 |
|---|---|
| 別人傳他的連結騙你按 | 沒有代碼可以核對，所以頁面把導回的網站放大，寫明「不是你剛剛按連接的工具就不要同意」。名稱是工具自己填的，網站不是 |
| 借用大網站的名字 | 有些網站誰都能放頁面（`script.google.com`），所以網站下面還列出路徑，不含查詢字串。工具的申請不顯示來源位址：那是按的人自己的瀏覽器，只會讓人放心 |
| 導回網址被換掉 | 要和登記的完全相同。只有本機位址可以換埠，因為桌面工具每次的埠不同（RFC 8252 §7.3） |
| 危險的導回網址 | 只收 `https:`，和本機（`localhost`、`127.0.0.1`、`[::1]`）的 `http:`。不收帳號密碼、`#` 和自訂協定 |
| 授權碼外流 | 要有對的 `code_verifier`、`client_id` 和 `redirect_uri` 才換得到 token。驗證沒過不會動到申請，所以只撿到授權碼的人也不能讓它失效 |
| 授權碼用第二次 | 三項都對時，回 `invalid_grant`，並撤銷第一次交出的 token，和決定 18 相同 |
| 同意前就導走 | 登記對誰都開放，先導回就成了開放重新導向（RFC 9700 §4.11）。申請有任何問題都在 Aina 的錯誤頁說明，回 400，太多次回 429，不導走 |
| 導回 Aina 自己 | APP 和 Aina 同一個主機，拿得到網址上的授權碼。限制過的 AI 夥伴可以放一個 APP、自稱別的工具，換到權限更大的 token。`/oauth/authorize` 拒絕主機（含埠）和 Aina 任何一個網址相同的導回網址 |
| 別的網站用隱藏框架耗掉訪客的次數 | `Sec-Fetch-Dest` 有送但不是 `document` 時，在計次前就回錯誤頁 |
| 雙擊劫持：別的網站把小視窗蓋在確認頁上，第一下點擊時關掉，第二下落在「連接」 | 頁面看得到、有焦點滿半秒後「連接」才算數，每次拿回焦點重新算。外觀不變，鍵盤也一樣 |
| 跳轉混淆 | 導回時帶 `iss`（RFC 9207） |
| APP 或別的網頁代按 | 和決定 18 相同：核准只收登入的人，並檢查 Origin |

`/mcp` 不讀 cookie，所以沒有 `Origin` 的請求可以越過 Origin 檢查，走到 401。帶了不對的 `Origin` 照樣是 403。

## 不做

- 自訂協定的導回網址（`cursor://` 之類）。這些工具能執行指令，用決定 18 的那段話連接。
- Client ID Metadata Documents：要讓 Aina 去抓別人給的網址。
- refresh token：token 預設不會到期。選了到期日的，到期後再連一次，接到原本的 AI 夥伴。
- `scope`：能做什麼由主人在 Aina 決定（決定 41），不由工具要求。送來的 `scope` 和 `resource` 不看，token 本來就只有 Aina 認得。
- 在別人的網頁裡執行的客戶端（CORS）。

## 連接說明補完（2026-12-24）

`connect.md` 加了「OAuth 的位址和限制」，給要自己填位址或自己發請求的平台；會自動探索的看第一行就能跳過。另外加一段怎麼認出被 Cloudflare 擋下。管理員要做的事在 `docs/guide/install.md` 的 Cloudflare 一節。

取捨：

- `connect.md` 要 AI 夥伴帶 `resource`。MCP 規格要求客戶端帶，Aina 照舊不看。
- Cloudflare 放行的範圍不只連接用的四個路徑，加上 `/connect.md`、檔案上傳下載、匯出下載、`/git/` 和 `/hooks/`。它們都是給程式呼叫的，靠 token 或網址裡的密鑰，不靠瀏覽器。少列一個，症狀是連上了卻傳不了檔案。`/scim/` 只有用的人要加。
- 網站前面的 Cloudflare 連 `/connect.md` 都擋時，AI 夥伴讀不到說明裡的那一段。貼給 AI 夥伴的那段話沒有為此加長。
- 不教改 User-Agent。Cloudflare 的文件建議程式帶能辨認自己的 User-Agent，但放不放行該由管理員決定。

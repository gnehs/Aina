# 帳號和登入

## 管理員能做什麼

管理員在介面上看不到別人的專案內容，但這不是安全邊界。管理員可以產生任何帳號的重設連結，用它設新的密碼或 passkey，登入那個帳號，看到那個人看得到的所有東西。架設和管理伺服器的人本來就能讀 `/data` 裡的資料庫，Aina 擋不住，也不假裝擋得住。

Aina 做的是留下紀錄：

- 每個帳號在「設定 → 登入裝置」有一份帳號安全紀錄，記下誰在什麼時候產生或作廢重設連結、用重設連結重設、新增或移除密碼和 passkey、連結或解除 SSO、停用或啟用帳號、設為或取消管理員，以及刪除專案。只有本人看得到，管理員不能修改或刪除。
- 帳號被重設後，本人下次登入會看到通知，說是哪個管理員產生的連結。
- 重設會清掉原本的密碼、所有 passkey、SSO 連結和所有登入，所以本人一定會發現自己被登出。
- 「設定 → 帳號和邀請」列出所有還沒用掉的重設連結和邀請，任何管理員都能作廢。產生連結的人不再是管理員或被停用後，他產生的連結和邀請就不能用。

## 只用 passkey 登入

「設定 → 登入設定」的「允許用密碼登入」可以關掉，之後只能用 passkey 和伺服器指令印出的一次性連結登入。要關掉，Aina 的網址必須是 HTTPS（或 `localhost`），而且每個啟用中的帳號都要先有 passkey，或已經連結 SSO，否則「設定 → 登入設定」會列出還沒有的人並拒絕。關掉後，邀請和重設連結也只能設 passkey。

密碼在比對前會做 Unicode 正規化（NFKC），所以用輸入法打出的全形英數字和半形是同一個密碼。

## 用 Pocket ID 登入（SSO 和 SCIM）

下面用 Pocket ID v3 說明。其他支援 OIDC 的身分服務照同樣的方式設定，只是畫面不同。

### 登入

1. 在 Pocket ID 的 OIDC Clients 新增一個 client。Callback URL 填 `<Aina 的網址>/auth/sso/callback`，例如 `https://aina.example.com/auth/sso/callback`。`AINA_ORIGIN` 列了好幾個網址時，每個會用來登入的網址都要填一個。
2. 記下 client ID 和 client secret。secret 只顯示一次。
3. 在這個 client 的 Access 分頁決定誰可以登入（選群組或所有使用者）。新的 client 預設誰都不能登入。
4. 設定 Aina 的環境變數，重新啟動：

   ```sh
   AINA_OIDC_ISSUER=https://id.example.com
   AINA_OIDC_CLIENT_ID=<client ID>
   AINA_OIDC_CLIENT_SECRET=<client secret>
   AINA_OIDC_NAME="Pocket ID"
   AINA_OIDC_GROUP=family
   AINA_OIDC_ADMIN_GROUP=aina-admins
   ```

   群組填 Pocket ID 群組的 Name，不是 Friendly Name。Aina 只從環境變數讀這些設定，不存進資料庫，也不顯示 secret。
5. 已經有 Aina 帳號的人先用原本的方式登入，到「設定 → 登入方式」按「連結 Pocket ID」。

要知道的事：

- **Aina 用身分服務的網址加 `sub` 認人，不看 email，也不看帳號名稱。** 帳號名稱相同的人第一次用 SSO 登入時，會得到一個新帳號（例如 `ann-2`），不會進到原本的 `ann`。所以既有的人要自己連結，不能直接從登入頁進來。
- **靠群組自動建立的帳號，每次用 SSO 登入都要還在群組裡。** 離開群組的人會看到「這個身分不能登入」。帳號不會因此停用：已經登入的裝置、密碼、passkey 和 AI 夥伴都還有效，要靠 SCIM 或手動停用。靠 SCIM 名冊建立的帳號也一樣，離開名冊就不能再用 SSO 登入。
- 用邀請、重設連結，或自己在「設定 → 登入方式」連結的人不看群組，因為有人明確允許他。離開群組的人要留下來時，給他一個重設連結，請他選 SSO。
- 設了 `AINA_OIDC_ADMIN_GROUP` 後，SSO 登入會讓管理員身分和群組一致，包括取消。最後一位啟用中的管理員不會被取消。**第一次用 SSO 登入前，先把自己放進那個群組。**
- 還沒有任何帳號時，只有管理員群組的人可以用 SSO 建立第一個帳號。
- Aina 的伺服器要連得到 `AINA_OIDC_ISSUER`，瀏覽器也要連得到同一個網址。
- 身分服務請用 HTTPS。用 HTTP 時，同一個網路上的人可以冒充身分服務，登入任何帳號。啟動紀錄會警告，`localhost` 除外。

### SCIM：移除的人自動停用

只設 SSO 的話，在 Pocket ID 移除的人只是不能再用 SSO 登入。他已經登入的瀏覽器、密碼、passkey 和 AI 夥伴都還有效，要到 Aina 的「設定 → 帳號和邀請」手動停用。設好 SCIM 就會自動停用。

1. 在 Aina 的「設定 → 登入設定」最下面按「產生 token」，複製 SCIM 網址和 token。token 只顯示一次。
2. 在 Pocket ID 的 Administration → Configuration → Features 開啟 SCIM。
3. 在 client 的 SCIM 分頁貼上網址和 token，啟用，按 Sync now。
4. 回到 Aina 的「設定 → 登入設定」，會看到最近一次同步的時間和名冊人數。

Pocket ID 每小時同步一次，有人變動時約 5 分鐘後同步。同步之後：

- 被移除、停用或離開允許群組的人，Aina 帳號立刻停用，所有登入和 AI 夥伴都失效。專案留著。
- 重新加回來的人，同一個帳號會恢復，但不會恢復管理員身分。他下次用 SSO 登入時，在 `AINA_OIDC_ADMIN_GROUP` 裡才會再是管理員，或由別的管理員設定。
- 管理員在 Aina 停用的帳號不會被 SCIM 恢復。已經由身分服務停用的帳號，在「設定 → 帳號和邀請」按「改由管理員停用」也一樣。
- 停用帳號時，還沒用掉的重設連結和一次性登入連結一起作廢，恢復後也不能再用。
- 本人解除 SSO 連結，或改連別的身分，原本的身分被移除時帳號仍然會停用。
- 用重設連結重設過的帳號，和以前連結的身分完全切斷，SCIM 不再管它。要讓 SCIM 繼續管，重設時選 SSO，或之後到「設定 → 登入方式」重新連結。
- 最後一位啟用中的管理員不會被停用。Aina 對這個請求回 409，「設定 → 登入設定」會顯示。先設定另一位管理員，下次同步就會停用。
- 名冊裡的人第一次用 SSO 登入時不用邀請。名冊不會自己建立帳號。
- SCIM 的群組只存起來給 Pocket ID 核對，不給任何權限。

**管理員離開時，重新產生 token。** 產生 token 的人看過它，可能還留著。他被停用或不再是管理員之後，那把 token 只能停用帳號，不能恢復帳號，也不能讓新的人進名冊，Aina 對這些請求回 403。「設定 → 登入設定」會提醒你重新產生，再貼到 Pocket ID。

token 只能用在產生它時的身分服務。換了 `AINA_OIDC_ISSUER` 之後要重新產生。

Pocket ID 連到 Aina 用的主機名稱也要列在 `AINA_ORIGIN`，否則 Aina 回 403。例如 Pocket ID 在容器裡、Aina 直接跑在主機上時，SCIM 網址是 `http://host.docker.internal:3000/scim/v2`，`AINA_ORIGIN` 要設成 `http://localhost:3000,http://host.docker.internal:3000`。第一個要是你在瀏覽器用的網址。

### 只允許 SSO 登入

「設定 → 登入設定」可以打開「只允許 SSO 登入」，密碼和 passkey 就都不能登入。打開前，你自己要在同一個瀏覽器用 SSO 登入過，而且在 15 分鐘內。

打開後，已經登入的裝置不會被登出，包括之前用密碼或 passkey 登入的。那些登入會繼續有效，直到 30 天沒用或登入滿 180 天。想早點結束：

- 每個人在「設定 → 登入裝置」按「登出其他所有裝置」。
- 管理員在帳號清單停用一個帳號再啟用，會登出那個人的所有裝置，也會作廢他還沒用掉的連結。

Aina 沒有一次登出所有人的功能。

身分服務壞掉時，用伺服器指令 `login-link` 產生的一次性連結登入，再到「設定 → 登入設定」關掉。把 `AINA_OIDC_ISSUER` 拿掉重新啟動，密碼和 passkey 也會恢復。

### 在本機試 Pocket ID

- Pocket ID 的 `APP_URL` 要和瀏覽器打開它的網址完全相同，passkey 才能用。只能是 HTTPS 或 `http://localhost:1411`。
- Aina 直接跑在主機上時，`AINA_OIDC_ISSUER=http://localhost:1411` 可以用。Aina 也在容器裡時不行，因為容器裡的 `localhost` 是容器自己。這時請給 Pocket ID 一個兩邊都連得到的 HTTPS 網址。

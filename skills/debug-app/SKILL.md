---
name: debug-app
description: APP 建置失敗、打開是空白、後端出錯、讀不到或寫不進資料時怎麼查，怎麼自己試畫面、上線前先看，以及怎麼讓人邊看邊改。
---

# APP 出問題時

先呼叫 `get_app`，照順序看：

| 看哪裡 | 代表什麼 |
|---|---|
| `latest` 的 `ok` 是 `false` | 建置失敗。`issues` 有檔案、行號和改法。上線的舊版不受影響 |
| `runtimeErrors` | 有人打開時丟出的錯誤，`stack` 已經換回你的檔案和行號。`number` 是第幾版，修好之後舊版的錯誤還會留著 |
| `live` 是 `null` | 還沒上線，或擁有者下線了 |
| `access` | 上線版開放給誰。別人說打不開時先看這裡，只有擁有者能改 |

`runtimeErrors` 只有沒被接住的錯誤。空的 `catch` 會讓你什麼都看不到，所以一定要顯示出來。

## 症狀

| 症狀 | 原因 | 改法 |
|---|---|---|
| 建置失敗，說 `aina.json` 沒有 `look` | 這是舊 APP，畫面要先換成現在的元件，才能上線新版。後面列的是自己寫的元件和顏色在哪裡 | 照 `app-ui` 的「把舊 APP 換成新風格」做。不要只補 `look` 就推：建得起來，但上線的畫面會新舊混在一起 |
| 某一欄永遠空白 | 欄位名稱和資料表不同。讀的時候不會報錯 | 用 `list_tables` 對名稱 |
| 關聯那一欄空白 | 連到另一個資料庫，但沒有宣告 | 加進 `aina.json` 的 `read` |
| 檔案那一欄空白 | 檔案不在這個 APP 自己的資料夾 | 用 `files.upload()` 存進來。要讀檔案庫其他地方才把 `aina.json` 的 `files` 設成 `true` |
| `not_found` | 節點沒寫進 `aina.json`、已經刪除，或這個人看不到 | 補上宣告，重新推送 |
| 外部的圖片或 `fetch` 被擋，主控台說違反 Content Security Policy | 主機名稱沒寫進 `sites`，這一版還沒上線，或擁有者關掉了 | 對 `get_app` 的 `reach.open`。在 `reach.closed` 的，請擁有者在 APP 的「詳細資訊 → 連線」打開，再重新打開畫面 |
| 只有你的瀏覽器裡外部圖片或 `fetch` 失敗，但 `reach.open` 有那個主機 | 你的瀏覽器不替畫面送 `Authorization`，預覽只送 `GET` 和 `HEAD`，也不收 16 MB 以上的檔案和 `EventSource` | 是這幾種就不是壞了，請使用者打開 `preview` 確認，不要為此改程式 |
| 按外部連結沒出現「要打開外部網站嗎？」 | 主控台「Aina 沒有打開連結」那一行寫了原因。你的瀏覽器一律如此 | 照那一行改。你自己試到這行就夠了，打開請使用者確認 |
| 按外部連結後畫面變空白，主控台也沒有「Aina 沒有打開連結」 | 這是舊版本，建置時還沒有外部連結的功能 | 改一下那個 APP 的任何檔案再推送 |
| `fetch` 外部網站說 CORS | 對方不接受 `Origin: null` | 換一個服務，或改由你抓回來寫進資料庫 |
| `not_allowed`，在預覽時寫入 | 預覽只能讀 | 用 `canWrite` 藏起按鈕 |
| `invalid` | 值不符合欄位 | `issues` 寫了哪一格和怎麼改 |
| 合計比實際少 | 只加總了拿到的列 | 改用 `sql()`，見 `app-data` |
| 一直重新讀取 | effect 的依賴每次都是新物件 | 查詢條件放在元件外面 |
| 樣式沒有出現 | 用了 `<style>`、CSS-in-JS、HTML 字串裡的 `style="…"` 或 `setAttribute('style', …)` | 改成 CSS 檔的 class，或設 `el.style`。`get_app` 的 `issues` 指出 APP 自己哪一行 |
| 型別檢查找不到某個套件，那段程式是 `git pull` 拿到的 | 別人加了套件 | 在 `~/app` 執行 `pnpm install` |
| `aina-dev` 或建置說 lockfile 對不上 | 只提交了 `package.json` | 執行 `pnpm install`，再把 `pnpm-lock.yaml` 一起提交 |
| 重新整理後設定不見了 | 存在瀏覽器裡 | 寫進資料庫 |
| 改好了但別人看到舊的 | 新版本沒有上線，push 的輸出寫了原因 | 用 `publish_app` 再試一次。還是不行，它會留話，把 `url` 交給擁有者 |
| 剛上線的版本壞了 | | 先用 `publish_app` 加上 `number` 換回上一版，再修。只能換回擁有者最後選的，或之後上線過的 |

## 自己試畫面

推送成功後，用 `browser_open` 打開 `preview`。主人可以關掉你的瀏覽器。關掉時就說明你沒看過畫面，不要在自己的電腦另外拼一個來看。

1. `browser_read` 看文字和按鈕，版面才用 `browser_screenshot`。電腦尺寸看完，用 `browser_act` 的 `resize` 把 `size` 填 `phone`，再讀一次、截一次圖，確認字沒有擠在一起、沒有東西超出畫面，按鈕也按得到。看完填 `desktop` 換回來。
2. `browser_devtools` 的 `show` 填 `console` 看錯誤，填 `network` 看請求。
3. `preview` 只能讀，寫入的按鈕和表單都不會出現。寫入的格式用 MCP 的 `write_rows` 加 `dry_run` 試，它會檢查但不留下資料。告訴使用者表單你沒試過。外部網站的地圖、圖片和資料看得到，但要在 `get_app` 的 `reach.open` 裡；新寫進 `sites` 的，那一版上線後才連得到。
4. 要看有資料的樣子，就自己建一個資料庫放假資料，在試排的 APP（見「上線前先看」）指過去看。照片先傳到檔案庫，`files` 設成 `true`。看完刪掉假資料。
5. `version` 填 `live` 會真的寫入使用者的資料。沒有得到同意就只看不按，也不要在他的資料庫寫測試列。

算錢、分帳、日期這類計算放在不 import SDK 的檔案，用 `bun test` 測，測試檔放在 `~/app` 外面。

## 上線前先看

推到 main 就上線，開發中的畫面你的瀏覽器又打不開。正在用的 APP 要大改畫面時，另外建一個試排的 APP，推它不會動到原本的：

1. 用 `create_node` 建 `kind` 是 `app` 的節點，名稱加「（試排）」，`get_app` 拿到 `folder`，再 `git pull`。
2. 把原本資料夾的檔案複製過去，`package.json` 的 `name` 留試排的。裝過別的套件就再跑 `pnpm install`。試排的 `aina.json` 把 `write` 的節點都移到 `read`，才不會改到真的資料；有自己上傳的檔案時，`files` 設成 `true`。
3. 改試排的，推送。你打開兩邊的 `preview` 比，再把 push 輸出的網址給使用者，告訴他這一份不能儲存。只有擁有者和開發者打得開。
4. 他同意後，用 `delete_node` 刪掉試排的節點，把畫面的檔案搬回原本的資料夾，刪掉試排的資料夾，再推送。`aina.json` 的 `write` 和 `files` 照原本的，不要一起搬。

試排期間不要改 `packages/`，那會連原本的 APP 一起換。有 `connect` 的，試排要請人再連接一次，而且寫到那個服務是真的，先拿掉會寫入的呼叫。

## 邊改邊看

使用者想看著畫面跟你一起改時用：

```json run_command
{ "projectId": "prj_…", "command": "cd ~/app/apps/… && aina-dev", "timeout": 3600, "waitSeconds": 2, "reason": "讓使用者邊看邊改" }
```

輸出說「開發伺服器在執行」後，把 `get_app` 的 `devUrl` 給他。還沒說就用 `check_command` 接著看。之後每次存檔他的畫面就會更新。

- 只有「開發」以上的人打得開，你的瀏覽器也打不開。你自己要看畫面就推送，再看 `preview`；後端用 `call_app` 就能試。
- 資料只能讀，範圍是最近一次建置成功的 `aina.json`。改了它要先推送，只有 `look` 存檔就算數。
- 一個專案一次只能開發一個 APP，最多 60 分鐘，到了再啟動一次。看輸出和停止都用 `check_command`。
- 說沒有這個資料夾，或「請在 APP 的資料夾裡執行」時，`~/app` 還沒有這個 APP。先用 `run_command` 跑 `git pull`。
- 改完還是要推送。上線的是推送的程式，不是這個畫面。

## 後端出問題時

1. 用 `call_app` 打那個路徑，看狀態和回應。預覽和開發中出錯時，回應就寫了檔案和行號。不用開瀏覽器。
2. 用 `get_app_logs` 看那一次印了什麼。要找別人遇到的錯誤，設 `failedOnly`：上線版別人的請求只給狀態和出錯的位置，照位置用自己的請求重現。
3. 改完推送，用 `call_app` 再打一次。還沒推送的程式用 `version` 填 `dev`，先在終端機啟動 `aina-dev`（見「邊改邊看」）。

```json call_app
{ "projectId": "prj_…", "nodeId": "nd_…", "path": "/api/albums", "version": "dev" }
```

```json get_app_logs
{ "projectId": "prj_…", "nodeId": "nd_…", "limit": 5 }
```

`call_app` 打的是預覽，寫入一定失敗。回應是 `not_connected` 時，金鑰請人在專案首頁按「連接」貼上；登入的連接用 `list_secrets` 找出項目，再用 `suggest_login` 推薦，告訴使用者專案首頁在等他按。是 `not_agreed` 時，看 `reach.closed`：在裡面就是擁有者關掉了，不在就是這一版還沒上線。`console` 不要印出個人資料。

`login` 的連接預覽時送不出登入，怎麼試見 `AGENTS.md` 的「登入網站」。上線後的錯誤：

| 看到 | 怎麼做 |
|---|---|
| `not_connected` | 還沒選項目、選的那個刪掉了、缺了欄位或改了能用的網站，或連接的設定改過。用 `suggest_login` 推薦，請人到專案首頁按一下 |
| `field_not_declared` | 內文裡用了 `fields` 沒寫的欄位。加進去，上線後請人重選 |
| `bad_request` | 多半是替身放錯地方，看 `Connection` 的型別說明 |
| 登入後又被導回登入頁 | 通常是下一個請求沒帶 cookie，或登入回 3xx 時沒處理 |

## 推送被退回

| 看到 | 怎麼做 |
|---|---|
| `non-fast-forward` 或 `fetch first` | `git pull --rebase` 再推。只收 main，不收強制推送 |
| 回應的 `repo` 說 `~/app` 落後 | 照它寫的做，通常是先 commit 再 pull |
| 403 或 404 | 那個指令已經結束，或你的權限變了。重新跑一個 `run_command` |

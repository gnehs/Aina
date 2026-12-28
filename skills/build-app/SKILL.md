---
name: build-app
description: 從零做出一個 APP 到上線的完整步驟，附能直接改的範例。要做或要改 APP 時先讀這份。
---

# 做一個 APP

下面做一個「書單」。換成你的題目照做，順序不要換：資料放資料庫時，先有它的編號才寫得了程式。每段 JSON 就是要給那個工具的參數，不用先查工具的說明。

使用者沒說清楚的事，挑最可能的一種做，最後告訴他。動手前先決定三件事：他最常做的動作、他最想看到的數字或清單、數字的單位（幣別、公斤）。

要改的是現有的 APP，而且它的 `aina.json` 沒有 `look` 時，先讀 `app-ui` 的「把舊 APP 換成新風格」。沒換好之前，任何修改都不能上線。

## 1. 看專案裡有什麼

用 `get_project` 看樹，用 `list_tables` 看現有的資料表。人已經有那份資料就接著用，不要另外建一份。

- 你的角色要是 `develop` 才能推程式。不是就停下來，請使用者調整。
- 寫入都要附 `reason`，樹和資料庫的寫入還要附 `basis`：第一次用 `get_project` 回的，之後用上一次回應的 `change.rev`。新節點的編號在回應的 `value.id`。

## 2. 建資料庫

```json create_node
{ "projectId": "prj_…", "basis": 0, "parentId": null, "kind": "database", "title": "書單資料", "reason": "書單 APP 的資料" }
```

新的資料庫有一張空的「資料表 1」。加上自己的表，同時把它刪掉：

```json change_tables
{
  "projectId": "prj_…",
  "nodeId": "nd_…",
  "basis": 0,
  "reason": "書單 APP 要的資料表",
  "ops": [
    {
      "op": "add",
      "name": "書",
      "columns": [
        { "name": "名稱", "type": "text" },
        { "name": "作者", "type": "text" },
        { "name": "狀態", "type": "select", "options": ["想讀", "在讀", "讀完"] },
        { "name": "讀到第幾章", "type": "number" },
        { "name": "讀完日", "type": "date" }
      ]
    },
    { "op": "delete", "table": "資料表 1" }
  ]
}
```

- 一個 APP 一個資料庫。自己還有其他資料的東西（人、店家、地點）另開一張表，用 `relation` 欄連過去，不要用文字重複寫。同一次新增的表可以直接互相關聯。
- 第一欄是那一列的名字，關聯和搜尋都顯示它。放人看得懂的文字，不要放編號。
- 算得出來的數字（合計、餘額）不要存成欄位，在畫面上算。
- 人也會直接看和改這些表，所以用中文命名。
- 不要放假資料，人要自己刪。

## 3. 建 APP，拿到程式

```json create_node
{ "projectId": "prj_…", "basis": 0, "parentId": null, "kind": "app", "title": "我的書單", "reason": "使用者要一個書單 APP" }
```

```json get_app
{ "projectId": "prj_…", "nodeId": "nd_…" }
```

記下 `folder`，下面寫成 `apps/…`。`howTo` 叫你 `git clone` 時，這台 Aina 沒有終端機，改照最後一節做。否則專案的樹上要有一個終端機節點，沒有才建：

```json create_node
{ "projectId": "prj_…", "basis": 0, "parentId": null, "kind": "terminal", "title": "終端機", "reason": "寫 APP 用" }
```

repo 會自動放進 `~/app`。寫檔之前一定先讀這個檔案，它是這個 repo 的規則，讀它也會讓 `~/app` 更新到有你的新 APP：

```json read_file
{ "projectId": "prj_…", "path": "app/AGENTS.md" }
```

比較舊的 repo，`AGENTS.md` 和 `types/` 可能過期，以附檔 [AGENTS.md](AGENTS.md) 和 `app-data`、`app-ui` 的型別為準。

## 4. 寫程式

先讀這兩份，再看範例。第一份說什麼情況用哪個元件，第二份是全部的元件，各附一行範例：

```json read_skill
{ "skill": "app-ui" }
```

```json read_skill
{ "skill": "app-ui", "file": "components.md" }
```

要合計、關聯或好幾張表，再讀 `app-data`。

範例在附檔，照它的寫法改，再用 `write_file` 存到 `app/apps/…/` 底下：

| 檔案 | 附檔 |
|---|---|
| `aina.json` | [example/aina.json](example/aina.json) |
| `src/App.tsx` | [example/App.tsx](example/App.tsx) |

`src/main.tsx` 只負責把 `App` 放上畫面，不用改。

要用金鑰連別的服務（例如相簿）或登入別的網站，另外要寫 `server/index.ts`，先讀 `AGENTS.md` 的「後端」。資料在那個服務裡就不用建資料庫。推上去之後，請要用的人在專案首頁按「連接」貼金鑰，再用 `call_app` 打一次，見 `debug-app`。要登入的改看 `AGENTS.md` 的「登入網站」：先用 `list_secrets` 看那個網站的項目有哪些欄位，把要用的寫進 `connect` 的 `fields`，程式用 `field()` 放進內文，推上去後用 `suggest_login` 推薦那一項，告訴使用者到專案首頁按一下。

`aina.json` 的 `look` 決定畫面的樣子，一定要寫，照 `app-ui` 的「選風格」選，顏色挑和題目有關的。`cover` 是封面，出現在專案首頁和分享連結的預覽。把那一句話換成你的題目，寫 APP 能做什麼，不要寫資料裡的內容。沒寫就用預設的。其他寫法在 `AGENTS.md` 的「封面」。

範例只有一張表、一個清單。篩選、分批列出和直接改數字照它寫，其他的照你的資料選元件。每個畫面什麼最大、怎麼分組，照 `app-ui` 的「好掃視」決定。

## 5. 檢查，推上去

推上去、建置成功就上線了，已經在用的人會換到新版。做完一個能用的樣子才推，不要推寫到一半的。正在用的 APP 要大改畫面，先照 `debug-app` 的「上線前先看」給使用者看過。

```json run_command
{ "projectId": "prj_…", "command": "cd ~/app && bun run typecheck && git add -A && git commit -m 書單第一版 && git push", "reason": "檢查並推送" }
```

看輸出：「第 N 版上線了」附網址，第 1 版是空的範本。「沒有上線」後面是原因，照第 7 節請人按。失敗會附檔案、行號和改法，修好再推。「有 N 件事要注意」是建得起來、用起來會壞的地方（例如會被擋掉的樣式），上線了也要照行號改完再推。自己寫的元件和顏色也列在這裡，怎麼處理見 `AGENTS.md` 的「畫面」。欄位和資料表的名稱打錯，型別檢查和建置都不會說，所以推之前再對一次 `list_tables`。

## 6. 看過畫面

```json browser_open
{ "projectId": "prj_…", "app": { "nodeId": "nd_…", "version": "preview" }, "read": true }
```

樹上要有瀏覽器節點（`kind` 是 `browser`），沒有才建。工具表裡沒有 `browser_open`，就是主人關掉了你的瀏覽器：跳過，最後告訴使用者畫面你沒看過。看到問題時讀 `debug-app`。改壞了正在用的 APP，先用 `publish_app` 加上 `number` 換回上一版，再修。

封面也看一眼，回應會附上圖。字太長被截掉或顏色不合就改 `aina.json`：

```json get_app
{ "projectId": "prj_…", "nodeId": "nd_…", "cover": "preview" }
```

使用者想邊看邊改時，讀 `debug-app` 的「邊改邊看」。

## 7. 告訴使用者

給他 push 輸出的網址，不要自己拼，也不用教他去側邊欄找。說清楚：

1. 畫面有什麼、會讀寫哪些資料、連到哪些外部網站。
2. 只有擁有者和開發者打得開。要給別人用，請擁有者改 APP 節點的「開放」。
3. 你沒有親自試過的部分。

push 說「沒有上線」時，用 `publish_app` 留話，把回應的 `url` 交給擁有者。他打開就看得到你的說明，可以預覽再按「上線」。不用等：

```json publish_app
{
  "projectId": "prj_…",
  "nodeId": "nd_…",
  "note": "列出所有的書，可以新增、改狀態、刪除。會讀寫「書單資料」。",
  "reason": "第一版做好了"
}
```

`note` 寫他看得到的改變和會動到哪些資料。

## 沒有終端機時

在你自己的電腦做第 4 和第 5 步，先建一個空的資料夾，在裡面 clone。MCP 用的 token 放在環境變數 `AINA_TOKEN`，這樣寫不會把它存進 repo 或鑰匙圈。之後 `git push` 也用它，所以開新的 shell 要再設一次。`REPO` 是 `get_app` 的 `repo`：

```sh clone
git clone \
  -c credential.helper= \
  -c credential.helper='!f() { echo username=agent; echo "password=$AINA_TOKEN"; }; f' \
  "$REPO" aina-app
```

檔案在 `aina-app/apps/…/`。要檢查型別，先照 `AGENTS.md` 的「在自己的電腦上檢查型別」，把套件裝在 repo 的上一層。你也沒有電腦可用時，把這件事告訴使用者。

# AI 夥伴從回應看得出哪裡不對（2026-12-24）

`docs/v0.3.md`「AI 夥伴做 APP 時少走冤枉路」的三項：會被擋掉的樣式、修改紀錄的摘要、錯誤附的範例。

## 一、會被擋掉的樣式，建置時說

APP 的頁面用 `style-src` 擋掉行內樣式（[決定 26](26-app-sandbox.md)），擋掉時建置成功、畫面上也沒有錯誤。建置時讀 APP 自己的程式，找到就附在那一版的訊息裡。建置照樣成功、照樣上線。

用和 APP 頁面相同的 `style-src` 在 Chromium 161 量到的：

| 寫法 | 結果 | 建置時 |
|---|---|---|
| `innerHTML`、`insertAdjacentHTML`、`outerHTML`、`createContextualFragment` 的 `style="…"`，含 SVG | 擋 | 警告 |
| 同樣方式放進的 `<style>`，和 `createElement('style')` 後寫 `textContent` | 擋 | 警告 |
| `setAttribute('style', …)`、`setAttributeNS`、`setAttributeNode` | 擋 | 前兩個警告 |
| `el.style.x`、`setProperty`、`cssText`、`el.style = '…'` | 有效 | 不說 |
| `adoptedStyleSheets`、在已載入的樣式表 `insertRule` | 有效 | 不說 |
| HTML 字串先給 `<template>` 或 `DOMParser`，再把節點搬進頁面 | 有效 | 分不出來，照樣警告 |

- 讀語法樹（`@babel/parser`，在建置的子程序裡），只看字串、樣板字串、相加的字串、JSX 的 `<style>` 和那兩種呼叫。註解不看。`style=` 前面要有標籤才算，React 會當成文字顯示的位置（子節點、`srcDoc` 以外的屬性）不算。
- 只看打包進頁面的 repo 檔案（`apps/<名稱>/` 和 `packages/`），不看 npm 套件。套件另有原本的提醒（[決定 32](32-app-packages.md)）。
- 同一種寫法合成一則：第一處的檔案、行號和那一行，加上另外幾處（最多列 5 處）。最多三則。
- AI 夥伴在 `git push` 的輸出、`publish_app`（`notices`）和 `get_app`（`latest.issues`）看得到。人的畫面原本只在建置失敗時列訊息，不另外加。

### 取捨

- 不改 CSP。
- 只在字串裡找，所以這幾種看不出來：函式庫的方法（例如 d3 的 `.attr('style', …)`）、拆成好幾次 `+=` 的字串、屬性名稱放在變數裡。
- 匯出成檔案或複製到剪貼簿的 HTML 字串用行內樣式是可以的，也會被警告。警告的文字寫「放進畫面會被擋掉」。

## 二、修改紀錄預設只給摘要

以前 `list_changes` 回每一筆的每一列改前改後，AI 夥伴回報 40 筆 72 萬字。

- `list_changes` 預設每筆只有：`id`、時間、誰、動作、原因、`groupId`、動到的節點（`id` 和標題，最多 10 個）、每張表改了幾列。事件的 `detail` 短（300 字內）就附上，不然標 `detailOmitted`。預設 40 筆。
- 帶 `changeId` 或 `groupId` 才給每一列的 `before`、`after`。超過 500 字的文字、超過 100 項的清單只給開頭。再加 `row`（那一列的 `table` 和 `key`）就給那一列的完整內容。
- 回應最多約 40,000 字元（單獨一筆或一列本身更大時照給）。沒給完時有 `next`，填進 `cursor`、其他欄位照舊，接著拿。一筆修改的列太多時從停下的那一列接著給。
- 摘要是從同一個讀者原本拿得到的完整紀錄整理的（`history/digest.ts`），隱藏節點的列、標題和事件照樣不存在。
- 人的畫面要整列，改用新的 `history.read_changes`：只給人、沒有 MCP 工具，輸入輸出和以前的 `list_changes` 相同。`history.recent` 沒有變。

量到的（一個專案，19 次各 25 段的文件寫入、19 次各 180 格的試算表寫入，取 40 筆，回應的 JSON 字元數）：以前 1,716,374，現在 11,836。

### 取捨

- 沒有「全部整列」的開關。要看很多筆的內容就一筆一筆查。
- `undo` 回傳衝突時附的整列內容沒有改。

## 三、錯誤附的範例照抄不會再缺欄位

退回時附的是動作的 `example`，裡面沒有 `reason` 和 `as`，回報是「說我漏了，範例裡也沒有」。

- 附範例時照呼叫的人補上（`actions/invoke.ts` 的 `exampleFor`）：AI 夥伴和自動化的寫入加 `reason`；連線底下有登記名字的 AI 夥伴再加 `as`。人、沒登記名字的連線、透過 APP 的呼叫看不到 `as`。各動作的 `example` 不用改。
- 缺的欄位一次列完：欄位本身的問題、`reason`、`as` 放在同一個回應。
- MCP 工具表原本把 `reason` 列成可省略。AI 夥伴拿到的工具表現在把寫入工具的 `reason` 列在 `required`。

### 取捨

- 只登記一個名字時，範例的 `as` 就是那個名字。好幾個名字時不知道呼叫的是誰，範例寫「你登記的名字」，錯誤訊息列出有哪些；隨便挑一個會讓照抄的夥伴冒用別人的名字。
- 工具表的 `as` 照舊列成可省略：要不要附看連線有沒有登記名字，連線的說明和退回的訊息會講。

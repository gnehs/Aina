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

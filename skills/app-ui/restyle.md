# 把舊 APP 換成新風格

`aina.json` 沒有 `look` 的是舊 APP。`@aina/ui` 換過一套樣子，舊 APP 要把每個畫面都改寫成現在的元件，才能上線新版，連小修正也一樣。線上的版本照常可用，所以全部換好再推，不要推一半。

換的是畫面。功能、資料和資料庫的欄位都不變。

## 1. 先告訴使用者

動手前說清楚：

- 畫面會變，功能和資料不變。
- 為什麼：Aina 的元件換了一套，要先換好才能更新這個 APP。
- 換好之前，大家用的還是現在這一版。

## 2. 列出現在有什麼

讀完這個 APP 的程式，每個畫面寫下：看得到什麼、能做什麼、讀寫哪些資料、空白和出錯時顯示什麼、只能讀的人看到什麼。再用 `browser_open` 打開 `preview` 對一次，那裡還是舊的樣子。

第 5 步要拿這張清單對照。

## 3. 換型別，選風格

- repo 的 `types/aina-ui.d.ts` 裡找不到 `DetailProps`，就是舊的。用附檔 `aina-ui.d.ts` 整份換掉，不然型別檢查不認得新元件。
- repo 的 `AGENTS.md` 寫著「沒有 `look` 的舊 APP 維持原本的樣子」，或沒提到 `look`，也是舊的。用 `build-app` 的附檔 `AGENTS.md` 整份換掉，使用者自己加的段落留著。
- 照 `app-ui` 的「選風格」選，寫進 `aina.json`，例如 `"look": { "style": "tool" }`。原本有主色的，`color` 挑最接近的，名稱列在 `AGENTS.md` 的「封面」。

## 4. 重寫每個畫面

先讀附檔 `components.md`。一次寫一個畫面，從 `Page` 開始。讀寫資料的程式留著，不要動。

| 原本自己寫的 | 換成 |
|---|---|
| 標題、頁面外框、最上面的大圖 | `Page` 和它的 `actions`、`back`、`cover` |
| 換頁的選單 | `Nav` |
| `<button>` | `Button`，只有圖示的用 `IconButton` |
| 用一排按鈕切換或篩選 | `SegmentedControl`、`Tabs`、`FilterBar`、`DateBar` |
| 像按鈕的 `<a>` | `ButtonLink` |
| `<form>` 和欄位的標籤 | `Form`、`Field` |
| `<input>` | `Input`。日期用 `DateInput` 或 `DateRangeInput`，數量用 `NumberStepper`，勾選用 `Checkbox` 或 `Switch`，單選用 `RadioGroup`，選檔案用 `FileDrop` |
| `<select>`、`<textarea>` | `Select`，選項很多用 `SearchSelect`；`Textarea` |
| `<table>` | 對照好幾欄用 `Table`，一筆的名稱和值用 `DetailList`，其他用 `List` |
| `<dialog>` 和自己做的彈出視窗 | `Dialog`，刪除前用 `ConfirmDialog`，看一筆的明細用 `Aside` 加 `Detail` |
| 卡片、數字、標籤、頭貼、進度 | `Card`、`Stat`、`Badge`、`Avatar`、`Progress` |
| `<img>`、相簿、圖表 | `Image`、`Gallery`、`BarChart`、`LineChart` |
| 讀取中、空白、錯誤訊息 | `Loading`、`EmptyState`、`Notice` |
| 排版和間距的 CSS | `Section`、`Stack`、`Inline`、`Grid` |

- 拿掉自己寫的顏色、字級、間距、圓角和陰影，改 `--aina-accent` 的那幾行也是。`import '@aina/sdk/style.css'` 一起拿掉。沒有人用的 class 和檔案就刪掉。
- 這個 APP 的主角沒有合適的元件時可以自己畫，例如座位圖和棋盤。顏色和間距用 `--aina-` 變數，裡面的按鈕和欄位還是用元件。
- 建置的清單每種只詳細寫第一處。自己再找一次，剩下的都要說得出為什麼留著：

```sh
cd ~/app && grep -rnsE '<(button|input|select|textarea|table|dialog)|#[0-9a-fA-F]{3,8}|(rgb|hsl|oklch)a?\(' apps/…/src packages
```

## 5. 對照、看過、推送

1. 拿第 2 步的清單逐項對照。每一項都要找得到，寫進資料庫的內容也要和以前一樣。少了就補，想拿掉的先問使用者。
2. 有終端機時，用 `aina-dev` 請使用者先看，做法在 `debug-app` 的「邊改邊看」。還沒推送就看得到新的樣子。
3. 跑 `bun run typecheck`，推送。建置成功就上線了。
4. 馬上打開 `preview`，每個畫面用電腦和手機尺寸各看一次，做法在 `debug-app` 的「自己試畫面」。你的瀏覽器不能切換深色，請使用者用深色看一次。
5. 有東西壞了，先用 `publish_app` 加上 `number` 換回原本那一版，再修。沒有 `look` 的舊版也換得回去。

最後告訴使用者換了哪些畫面，還有你沒試過的部分。

## 同一個 repo 還有別的舊 APP

一次換一個。`packages/` 是共用的，改了它，還沒換的舊 APP 也會重新建置而失敗，線上的版本照常。告訴使用者還有哪些沒換，不要自己接著全部換掉。

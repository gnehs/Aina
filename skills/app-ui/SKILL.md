---
name: app-ui
description: APP 的畫面怎麼做：有哪些元件、版面怎麼排、每個畫面要有的狀態、文字怎麼寫，以及怎麼把舊 APP 換成新風格。
---

# APP 的畫面

用 `@aina/ui` 的元件組，規則在 repo 的 `AGENTS.md`「畫面」。

| 要什麼 | 讀 |
|---|---|
| 有哪些元件，各一行範例 | 附檔 [components.md](components.md)。寫程式之前先讀，有的就不要自己做 |
| 一個元件的所有 props | repo 的 `types/aina-ui.d.ts`，或附檔 [aina-ui.d.ts](aina-ui.d.ts) |
| 合計、圖表和預算的完整一頁 | 附檔 [dashboard.tsx](dashboard.tsx) |
| 地圖 | 附檔 [maps.md](maps.md)，範例是 [map.tsx](map.tsx)。不用裝東西，也不用寫 `sites` |

## 選風格

寫程式之前先選，寫在 `aina.json` 的 `look`。看人打開它要做什麼：

| 這個 APP 是 | `style` |
|---|---|
| 會一直回來做事的：記帳、庫存、名單、訂位 | `tool` |
| 拿來讀的：行程、食譜、筆記、作品集 | `story` |
| 邀請和活動：派對、展覽、報名 | `poster` |

- 分不出來就用 `tool`。
- 一個畫面要對照很多筆資料，加 `"density": "compact"`。內容少、慢慢看的用 `roomy`。其他不用寫。
- `story` 和 `poster` 有主圖時放 `Page` 的 `cover`。沒有合適的圖就不要給，不要拿不相干的圖充數。

## 把舊 APP 換成新風格

建置說 `aina.json` 沒有 `look`，或使用者要你換成新的樣子時做。只加一行 `look` 不夠，每個畫面都要用現在的元件重寫。先告訴使用者畫面會變，再照附檔 [restyle.md](restyle.md) 做：

```json read_skill
{ "skill": "app-ui", "file": "restyle.md" }
```

## 選元件

| 要做什麼 | 用 |
|---|---|
| 只看某一類、某個狀態或地方 | `FilterBar`，選項再多也是一行 |
| 連續幾天，一次看一天 | `DateBar`，自己先選今天 |
| 同一份資料換一種看法 | 二到四種用 `SegmentedControl`，整塊內容不同用 `Tabs` |
| 照時間排的行程和紀錄 | `Timeline`，時間給 `time` |
| 很多張照片 | `Gallery`，已經能放大和左右換張 |
| 一排照片或推薦卡 | `Carousel`。全部都要看到用 `Grid` |
| 一張圖 | `Image` |
| 列出人：成員、誰付的、誰訂的 | 每個名字前面放 `Avatar`，在 `ListItem` 的 `icon` 或表格的第一欄 |
| 超過 50 筆的清單 | 先列 50 筆，下面放 `LoadMore`，寫法在下面 |
| 在清單上直接改數量 | `NumberStepper` 加 `onSave`，放在 `ListItem` 的 `actions` |
| 一個人或一張單裡有好幾樣東西 | 每筆一張 `Card`，裡面用 `DetailList`，一樣一列，最後是合計。不要串成一行小字 |
| 一筆的明細、小計、送出前再看一次 | `DetailList`。很多筆用 `Table` |
| 按一筆看明細，看完接著看下一筆 | `ListItem` 或 `Table` 的列按了才放 `Detail`，包在 `Aside` 裡。寬螢幕排在清單旁邊 |
| 做到第幾步 | `Steps` |
| 要填好幾類東西：預約、報名、申請 | 分成幾步，一步只問一類，最後一步用 `DetailList` 列出全部。上面放 `Steps` |
| 不是每個人都要看的長文字 | `Collapsible` |
| 小標籤、小標題 | `Badge`、`Section`，不要自己做 |

表單裡：

| 要填什麼 | 用 |
|---|---|
| 選一個 | 四個以內用 `SegmentedControl`，字比較長用 `RadioGroup`，到十個用 `Select`，再多用 `SearchSelect` |
| 選好幾個 | `SearchSelect` 加 `multiple` |
| 一天 | `DateInput` |
| 從哪天到哪天 | 一個 `DateRangeInput`，不要用兩個 `DateInput`。兩格的名稱用 `startLabel` 和 `endLabel` 改 |
| 數量、人數 | `NumberStepper`。金額用 `Input` 加 `inputMode="decimal"` |
| 分數 | `Rating`。不在表單裡時用 `onSave`，按了就存 |

**篩選不要用一排 `Button`。** 手機上會換成好幾行，也分不出是動作還是篩選。

日期和篩選一起用時，`FilterBar` 給 `options`，因為給 `data` 附上的數量算的是每一天的：

```tsx
import type { Row } from '@aina/sdk'
import { DateBar, FilterBar, Stack } from '@aina/ui'
import { useState } from 'react'

export function Bookings({ rows }: { rows: Row[] }) {
  const [day, setDay] = useState('')
  const [kind, setKind] = useState<string | null>(null)
  const shown = rows.filter((r) => r.cells['日期'] === day && (!kind || r.cells['服務'] === kind))
  return (
    <Stack>
      <DateBar label="日期" dates={rows.map((r) => r.cells['日期'])} value={day} onChange={setDay} />
      <FilterBar label="服務" options={['剪髮', '染髮']} value={kind} onChange={setKind} />
      {shown.length} 筆
    </Stack>
  )
}
```

清單可以篩選時，一次讀 500 筆，在畫面上先篩再切，篩選才不會漏掉還沒載入的：

```tsx
import type { Row } from '@aina/sdk'
import { FilterBar, List, ListItem, LoadMore, Stack } from '@aina/ui'
import { useState } from 'react'

export function Books({ rows }: { rows: Row[] }) {
  const [state, setState] = useState<string | null>(null)
  const [count, setCount] = useState(50)
  const found = rows.filter((r) => !state || r.cells['狀態'] === state)
  return (
    <Stack>
      <FilterBar label="狀態" data={{ columns: ['狀態'], rows }} column="狀態" value={state} onChange={setState} />
      <List label="書">
        {found.slice(0, count).map((r) => (
          <ListItem key={r.rowId} title={String(r.cells['名稱'] ?? '')} />
        ))}
      </List>
      <LoadMore shown={Math.min(count, found.length)} total={found.length} onLoadMore={() => setCount(count + 50)} />
    </Stack>
  )
}
```

## 版面

多數人用手機開，先想 390px 寬。

- 打開第一眼要看到最想知道的數字或清單，和最常做的那個動作。記帳就是總花費和「記一筆」。
- 最常做的動作放 `Page` 的 `actions`，用 `variant="primary"`，一個畫面一個。
- 表單放進 `Dialog`，按了才打開。關掉時裡面的輸入會清空，不用自己重設。能猜的先填好：今天的日期、上次用的類別、只有一個選項的人。
- 要給人看的說明、規則和注意事項放在畫面上，用 `readDoc()` 從文件讀進來。不要寫「請到文件看」，打開 APP 的人不一定看得到那份文件。
- 依人選的條件找適合的（推薦、配對、手上的東西能做什麼）：有符合一項就列，符合多的在前，每筆寫出還差什麼。不要設「只差一兩項」的門檻，條件選得少時會變成什麼都沒有。
- 分成好幾步的，送出後停在完成的畫面：寫出剛存了什麼，再給「再填一筆」的按鈕。只跳 `toast()`，人沒看到會再送一次。
- 很少改的東西（成員、匯率、設定）放到另一頁，用 `Nav` 切換。
- 要對照好幾欄數字才用 `Table`，其他清單用 `List`。一列是一個人（成員、訂單、分工）時，`icon` 給 `<Avatar name={…} />`。列很多時照日期或類別分成幾個 `Section`，各附小計。
- 數字用 `Stat`，好幾個放進 `<Grid phoneColumns={2}>`。比大小用 `BarChart`，看變化用 `LineChart`。圖表直接收 `useRows()` 和 `sql()` 的結果。
- 最想知道的金額和時間放在 `title`、`time` 或 `Stat`，不要放進灰色小字的 `meta`。
- 自己寫的版面裡，長的文字加 `min-width: 0` 和 `overflow-wrap: anywhere`。

## 每個畫面都要有的狀態

| 狀態 | 怎麼做 |
|---|---|
| 讀取中 | `data` 是 `null` 而且沒有 `error`，放 `Loading`，`of` 選接近內容的形狀：`list`、`cards`、`stats`、`text`。重新讀取時留著原本的內容 |
| 空白 | `EmptyState`：一句話說還沒有什麼，不放插圖、不解釋功能。能寫入的人附上第一步的按鈕 |
| 讀取失敗 | `Notice` 顯示 `error.message`。它是寫給人看的中文 |
| 儲存中 | `Form` 的 `onSubmit` 回傳 Promise，做完之前不會送出第二次。其他按鈕用 `busy` |
| 儲存失敗 | 表單裡用 `Notice` 顯示 `message`，不關對話框，輸入的內容留著。清單上的動作用 `toast()` |
| 只能讀 | `canWrite` 是 `false` 就不顯示寫入的按鈕 |
| 要刪除 | `ConfirmDialog`，寫出刪的是哪一筆 |

## 平台擋掉、又不會報錯的

- `<style>` 標籤和 CSS-in-JS 沒有作用。樣式寫在 CSS 檔再 import，React 的 `style={{ }}` 可以用。
- 定位、相機和麥克風拿不到。使用者要這些時先說明做不到，不要做一個壞的。
- 外部圖片和外部 API 要先宣告，做法在 repo 的 `AGENTS.md`「連外部網站」。地圖不用連外部網站，見附檔 [maps.md](maps.md)。
- 更新狀態的函式裡不要讀 `e.currentTarget`，那時它已經是 `null`，整個畫面會變白。先存起來：`const { value } = e.currentTarget`，再用 `value`。

## 文字

- 台灣用語：儲存、設定、螢幕、資訊、影片、預設。不寫保存、設置、屏幕、信息、視頻、默認。
- `@aina/ui` 自己的字、日期和數字是台灣繁體中文。APP 用別的語言寫時，在 `src/main.tsx` 第一行寫 `document.documentElement.lang = 'en'`（或 `'ja'`、`'zh-CN'`），範本裡的中文也要全部換掉。
- 按鈕寫動作和對象：「記一筆」「加入旅伴」。不要寫「確定」「提交」，同一個畫面不要有兩顆一樣的字。
- 不要在畫面上解釋怎麼操作。需要說明才看得懂，就改版面。
- 數字帶單位，用 `formatNumber()`。日圓這類不是台幣的，自己給函式：`` (n) => `¥${n.toLocaleString('zh-TW')}` ``。
- 日期在標題和句子裡寫「4 月 1 日（三）」，在按鈕、小字和表格裡寫「4/1（三）」。不要直接印出 2026-04-01，不是今年的才寫年。
- 不要用 emoji 當圖示。

## 推上去之前，對著程式看一遍

- 畫面上每個人的名字前面都有 `Avatar`。
- 會超過 50 筆的 `List` 都切過，下面有 `LoadMore`。一次畫出 500 筆在手機上會卡。
- 篩選是 `FilterBar`，起訖是 `DateRangeInput`，數量和人數是 `NumberStepper`，沒有拿別的拼。
- 短的數字卡放在 `<Grid phoneColumns={2}>` 裡。

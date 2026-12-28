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
- `density` 平常不寫。主要畫面是一張要逐欄比數字的 `Table` 才加 `"density": "compact"`，資料多不是理由。內容少、慢慢看的用 `roomy`。
- `story` 和 `poster` 有主圖時放 `Page` 的 `cover`。沒有合適的圖就不要給，不要拿不相干的圖充數。

## 把舊 APP 換成新風格

建置說 `aina.json` 沒有 `look`，或使用者要你換成新的樣子時做。只加一行 `look` 不夠。照附檔 [restyle.md](restyle.md) 做：

```json read_skill
{ "skill": "app-ui", "file": "restyle.md" }
```

## 選元件

| 要做什麼 | 用 |
|---|---|
| 只看某一類、某個狀態或地方 | `FilterBar`，選項再多也是一行 |
| 連續幾天，一次看一天 | `DateBar`，自己先選今天 |
| 同一份資料換一種看法 | 二到四種用 `SegmentedControl`，整塊內容不同用 `Tabs` |
| 有日期的紀錄：花費、發票、訂位 | 一天一個 `Section date`，裡面放 `List`，見「好掃視」 |
| 一天裡照時刻排的行程 | `Timeline`，時間給 `time` |
| 很多張照片 | `Gallery`，已經能放大和左右換張 |
| 一排照片或推薦卡 | `Carousel`。全部都要看到用 `Grid` |
| 列出人：成員、誰付的、誰訂的 | 每個名字前面放 `Avatar` |
| 超過 50 筆的清單 | 先列 50 筆，下面放 `LoadMore` |
| 在清單上直接改數量 | `NumberStepper` 加 `onSave`，放在 `ListItem` 的 `actions` |
| 一個人或一張單裡有好幾樣東西 | 十張以內每筆一張 `Card`，裡面用 `DetailList`，一樣一列，最後是合計。更多就用 `List` 列名稱和合計，按了才看明細 |
| 一筆的明細、小計、送出前再看一次 | `DetailList`，只放一筆。很多筆用 `List` |
| 按一筆看明細，看完接著看下一筆 | `ListItem` 或 `Table` 的列按了才放 `Detail`，包在 `Aside` 裡，那一列給 `current`。寬螢幕排在清單旁邊 |
| 要填好幾類東西：預約、報名、申請 | 分成幾步，一步只問一類，最後一步用 `DetailList` 列出全部。上面放 `Steps` |
| 小標籤、小標題 | `Badge`、`Section`，不要自己做 |

表單裡：

| 要填什麼 | 用 |
|---|---|
| 選一個 | 四個以內用 `SegmentedControl`，字比較長用 `RadioGroup`，到十個用 `Select`，再多用 `SearchSelect` |
| 選好幾個 | `SearchSelect` 加 `multiple` |
| 一天 | `DateInput` |
| 從哪天到哪天 | 一個 `DateRangeInput`，不要用兩個 `DateInput`。兩格的名稱用 `startLabel` 和 `endLabel` 改 |
| 數量、人數 | `NumberStepper`。金額用 `Input` 加 `inputMode="decimal"` |

**篩選不要用一排 `Button`。** 手機上會換成好幾行，也分不出是動作還是篩選。和 `DateBar` 一起用時，`FilterBar` 給 `options`：給 `data` 附上的數量算的是每一天的。可以篩選的清單一次讀 500 筆，先篩再切，才不會漏掉還沒列出的，寫法見 `build-app` 的範例。

## 好掃視

寫每個畫面之前先決定：人打開來找什麼、照什麼分組、每一列靠什麼認出來。

1. **只有一個最大的。** 找的是數字就用 `<Stat main>`，找的是下一件事（下一班車、正在播的）就用 `<Card main label="接下來" value="18:00" title="晚餐">`。兩種加起來一個畫面一個。其他數字用一般的 `Stat`，最多三個。
2. **先分組再列。** 有日期的一天一個 `<Section date="2026-04-01">`，新的在前（還沒到的就近的在前），列裡不再寫日期。沒有日期的照狀態或類別分。組和組之間靠留白，不要自己加線和框。
3. **一列只有四樣**：左邊 `icon`、`title` 是人認得的名稱、`meta` 一行小字、右邊 `value` 是要看的數字或時間。`icon` 是人就放 `Avatar`，其他放 `Tile`：一個字加顏色，同一類永遠同一色，`FilterBar` 的選項也給那個 `color`。其他欄位按了才在 `Detail` 裡看。
4. **`Table` 只給要直著比兩欄以上數字的資料**，例如各月的收入和支出。說不出在比哪兩欄，就用 `List`。

```tsx
import type { Row } from '@aina/sdk'
import { formatNumber, List, ListItem, Section, Stack, Stat, Tile, type TileProps } from '@aina/ui'

const colors: Record<string, TileProps['color']> = { 餐飲: 'orange', 交通: 'teal', 住宿: 'indigo' }

/** rows 照日期排，新的在前，先切成 50 筆。month 是用 sql() 加總的。 */
export function Expenses({ rows, month }: { rows: Row[]; month: number | null }) {
  const dayOf = (r: Row) => String(r.cells['日期'] ?? '')
  return (
    <Stack>
      <Stat main label="這個月花了" value={month} format="money" />
      {[...new Set(rows.map(dayOf))].map((day) => (
        <Section key={day} {...(day ? { date: day } : { title: '沒有日期' })}>
          <List label={day || '沒有日期'}>
            {rows.filter((r) => dayOf(r) === day).map((r) => {
              const kind = String(r.cells['類別'] ?? '其他')
              return (
                <ListItem
                  key={r.rowId}
                  icon={<Tile color={colors[kind] ?? 'gray'}>{kind.slice(0, 1)}</Tile>}
                  title={String(r.cells['名稱'] ?? '')}
                  meta={kind}
                  value={formatNumber(Number(r.cells['金額'] ?? 0), 'money')}
                />
              )
            })}
          </List>
        </Section>
      ))}
    </Stack>
  )
}
```

## 版面

多數人用手機開，先想 390px 寬。

- 最常做的動作放 `Page` 的 `actions`，用 `variant="primary"`，一個畫面一個。
- 表單放進 `Dialog`，按了才打開。關掉時裡面的輸入會清空，不用自己重設。能猜的先填好：今天的日期、上次用的類別、只有一個選項的人。
- 要給人看的說明、規則和注意事項放在畫面上，用 `readDoc()` 從文件讀進來。不要寫「請到文件看」，打開 APP 的人不一定看得到那份文件。
- 依人選的條件找適合的（推薦、配對、手上的東西能做什麼）：有符合一項就列，符合多的在前，每筆寫出還差什麼。不要設「只差一兩項」的門檻，條件選得少時會變成什麼都沒有。
- 分成好幾步的，送出後停在完成的畫面：寫出剛存了什麼，再給「再填一筆」的按鈕。只跳 `toast()`，人沒看到會再送一次。
- 很少改的東西（成員、匯率、設定）放到另一頁，用 `Nav` 切換。
- 好幾個 `Stat` 放進 `<Grid phoneColumns={2}>`。比大小用 `BarChart`，看變化用 `LineChart`。長條要能按了看那個月，給 `onPick`，選中的給 `main`。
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

## 不會報錯，但會壞掉的

- 定位、相機和麥克風拿不到。使用者要這些時先說做不到。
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

- 每個畫面說得出最大的那一塊是什麼，而且只有一塊。
- 有日期的清單都用 `Section date` 分組。每個 `ListItem` 都有 `icon`，要看的數字在 `value`，不在 `meta`。
- 每個 `Table` 都說得出在比哪兩欄。
- 畫面上每個人的名字前面都有 `Avatar`。
- 會超過 50 筆的 `List` 都切過，下面有 `LoadMore`。
- 篩選是 `FilterBar`，起訖是 `DateRangeInput`，數量和人數是 `NumberStepper`。

推上去之後看手機和電腦的截圖：最先看到的不是人要找的，就回到「好掃視」改。

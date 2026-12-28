---
name: app-ui
description: APP 的画面怎么做：有哪些组件、版面怎么排、每个画面要有的状态、文字怎么写，以及怎么把旧 APP 换成新风格。
---

# APP 的画面

用 `@aina/ui` 的组件组，规则在 repo 的 `AGENTS.md`“画面”。

| 要什么 | 读 |
|---|---|
| 有哪些组件，各一行范例 | 附件 [components.md](components.md)。写程序之前先读，有的就不要自己做 |
| 一个组件的所有 props | repo 的 `types/aina-ui.d.ts`，或附件 [aina-ui.d.ts](aina-ui.d.ts) |
| 合计、图表和预算的完整一页 | 附件 [dashboard.tsx](dashboard.tsx) |
| 地图 | 附件 [maps.md](maps.md)，范例是 [map.tsx](map.tsx)。不用装东西，也不用写 `sites` |

## 选风格

写程序之前先选，写在 `aina.json` 的 `look`。看人打开它要做什么：

| 这个 APP 是 | `style` |
|---|---|
| 会一直回来做事的：记账、库存、名单、预订 | `tool` |
| 拿来读的：行程、食谱、笔记、作品集 | `story` |
| 邀请和活动：派对、展览、报名 | `poster` |

- 分不出来就用 `tool`。
- 一个画面要对照很多条数据，加 `"density": "compact"`。内容少、慢慢看的用 `roomy`。其他不用写。
- `story` 和 `poster` 有主图时放 `Page` 的 `cover`。没有合适的图就不要给，不要拿不相干的图充数。

## 把旧 APP 换成新风格

构建说 `aina.json` 没有 `look`，或用户要你换成新的样子时做。只加一行 `look` 不够，每个画面都要用现在的组件重写。先告诉用户画面会变，再照附件 [restyle.md](restyle.md) 做：

```json read_skill
{ "skill": "app-ui", "file": "restyle.md" }
```

## 选组件

| 要做什么 | 用 |
|---|---|
| 只看某一类、某个状态或地方 | `FilterBar`，选项再多也是一行 |
| 连续几天，一次看一天 | `DateBar`，自己先选今天 |
| 同一份数据换一种看法 | 二到四种用 `SegmentedControl`，整块内容不同用 `Tabs` |
| 照时间排的行程和记录 | `Timeline`，时间给 `time` |
| 很多张照片 | `Gallery`，已经能放大和左右换张 |
| 一排照片或推荐卡 | `Carousel`。全部都要看到用 `Grid` |
| 一张图 | `Image` |
| 列出人：成员、谁付的、谁订的 | 每个名字前面放 `Avatar`，在 `ListItem` 的 `icon` 或表格的第一列 |
| 超过 50 条的列表 | 先列 50 条，下面放 `LoadMore`，写法在下面 |
| 在列表上直接改数量 | `NumberStepper` 加 `onSave`，放在 `ListItem` 的 `actions` |
| 一个人或一张单里有好几样东西 | 每条一张 `Card`，里面用 `DetailList`，一样一行，最后是合计。不要串成一行小字 |
| 一条的明细、小计、送出前再看一次 | `DetailList`。很多条用 `Table` |
| 按一条看明细，看完接着看下一条 | `ListItem` 或 `Table` 的行按了才放 `Detail`，包在 `Aside` 里。宽屏幕排在列表旁边 |
| 做到第几步 | `Steps` |
| 要填好几类东西：预约、报名、申请 | 分成几步，一步只问一类，最后一步用 `DetailList` 列出全部。上面放 `Steps` |
| 不是每个人都要看的长文字 | `Collapsible` |
| 小标签、小标题 | `Badge`、`Section`，不要自己做 |

表单里：

| 要填什么 | 用 |
|---|---|
| 选一个 | 四个以内用 `SegmentedControl`，字比较长用 `RadioGroup`，到十个用 `Select`，再多用 `SearchSelect` |
| 选好几个 | `SearchSelect` 加 `multiple` |
| 一天 | `DateInput` |
| 从哪天到哪天 | 一个 `DateRangeInput`，不要用两个 `DateInput`。两格的名称用 `startLabel` 和 `endLabel` 改 |
| 数量、人数 | `NumberStepper`。金额用 `Input` 加 `inputMode="decimal"` |
| 分数 | `Rating`。不在表单里时用 `onSave`，按了就存 |

**筛选不要用一排 `Button`。** 手机上会换成好几行，也分不出是动作还是筛选。

日期和筛选一起用时，`FilterBar` 给 `options`，因为给 `data` 附上的数量算的是每一天的：

```tsx
import type { Row } from '@aina/sdk'
import { DateBar, FilterBar, Stack } from '@aina/ui'
import { useState } from 'react'

export function Bookings({ rows }: { rows: Row[] }) {
  const [day, setDay] = useState('')
  const [kind, setKind] = useState<string | null>(null)
  const shown = rows.filter((r) => r.cells['日期'] === day && (!kind || r.cells['服务'] === kind))
  return (
    <Stack>
      <DateBar label="日期" dates={rows.map((r) => r.cells['日期'])} value={day} onChange={setDay} />
      <FilterBar label="服务" options={['剪发', '染发']} value={kind} onChange={setKind} />
      {shown.length} 条
    </Stack>
  )
}
```

列表可以筛选时，一次读 500 条，在画面上先筛再切，筛选才不会漏掉还没加载的：

```tsx
import type { Row } from '@aina/sdk'
import { FilterBar, List, ListItem, LoadMore, Stack } from '@aina/ui'
import { useState } from 'react'

export function Books({ rows }: { rows: Row[] }) {
  const [state, setState] = useState<string | null>(null)
  const [count, setCount] = useState(50)
  const found = rows.filter((r) => !state || r.cells['状态'] === state)
  return (
    <Stack>
      <FilterBar label="状态" data={{ columns: ['状态'], rows }} column="状态" value={state} onChange={setState} />
      <List label="书">
        {found.slice(0, count).map((r) => (
          <ListItem key={r.rowId} title={String(r.cells['名称'] ?? '')} />
        ))}
      </List>
      <LoadMore shown={Math.min(count, found.length)} total={found.length} onLoadMore={() => setCount(count + 50)} />
    </Stack>
  )
}
```

## 版面

多数人用手机开，先想 390px 宽。

- 打开第一眼要看到最想知道的数字或列表，和最常做的那个动作。记账就是总花费和“记一条”。
- 最常做的动作放 `Page` 的 `actions`，用 `variant="primary"`，一个画面一个。
- 表单放进 `Dialog`，按了才打开。关掉时里面的输入会清空，不用自己重置。能猜的先填好：今天的日期、上次用的类别、只有一个选项的人。
- 要给人看的说明、规则和注意事项放在画面上，用 `readDoc()` 从文档读进来。不要写“请到文档看”，打开 APP 的人不一定看得到那份文档。
- 按人选的条件找适合的（推荐、配对、手上的东西能做什么）：有符合一项就列，符合多的在前，每条写出还差什么。不要设“只差一两项”的门槛，条件选得少时会变成什么都没有。
- 分成好几步的，送出后停在完成的画面：写出刚存了什么，再给“再填一条”的按钮。只跳 `toast()`，人没看到会再送一次。
- 很少改的东西（成员、汇率、设置）放到另一页，用 `Nav` 切换。
- 要对照好几列数字才用 `Table`，其他列表用 `List`。一行是一个人（成员、订单、分工）时，`icon` 给 `<Avatar name={…} />`。行很多时照日期或类别分成几个 `Section`，各附小计。
- 数字用 `Stat`，好几个放进 `<Grid phoneColumns={2}>`。比大小用 `BarChart`，看变化用 `LineChart`。图表直接收 `useRows()` 和 `sql()` 的结果。
- 最想知道的金额和时间放在 `title`、`time` 或 `Stat`，不要放进灰色小字的 `meta`。
- 自己写的版面里，长的文字加 `min-width: 0` 和 `overflow-wrap: anywhere`。

## 每个画面都要有的状态

| 状态 | 怎么做 |
|---|---|
| 读取中 | `data` 是 `null` 而且没有 `error`，放 `Loading`，`of` 选接近内容的形状：`list`、`cards`、`stats`、`text`。重新读取时留着原本的内容 |
| 空白 | `EmptyState`：一句话说还没有什么，不放插图、不解释功能。能写入的人附上第一步的按钮 |
| 读取失败 | `Notice` 显示 `error.message`。它是写给人看的中文 |
| 保存中 | `Form` 的 `onSubmit` 返回 Promise，做完之前不会送出第二次。其他按钮用 `busy` |
| 保存失败 | 表单里用 `Notice` 显示 `message`，不关对话框，输入的内容留着。列表上的动作用 `toast()` |
| 只能读 | `canWrite` 是 `false` 就不显示写入的按钮 |
| 要删除 | `ConfirmDialog`，写出删的是哪一条 |

## 平台挡掉、又不会报错的

- `<style>` 标签和 CSS-in-JS 没有作用。样式写在 CSS 文件再 import，React 的 `style={{ }}` 可以用。
- 定位、相机和麦克风拿不到。用户要这些时先说明做不到，不要做一个坏的。
- 外部图片和外部 API 要先声明，做法在 repo 的 `AGENTS.md`“连外部网站”。地图不用连外部网站，见附件 [maps.md](maps.md)。
- 更新状态的函数里不要读 `e.currentTarget`，那时它已经是 `null`，整个画面会变白。先存起来：`const { value } = e.currentTarget`，再用 `value`。

## 文字

- 大陆用语：保存、设置、屏幕、信息、视频、默认。不写储存、设定、萤幕、资讯、影片、预设。
- `@aina/ui` 自己的字、日期和数字默认是台湾的繁体中文。APP 用简体中文写时，在 `src/main.tsx` 第一行写 `document.documentElement.lang = 'zh-CN'`（英文是 `'en'`，日文是 `'ja'`），模板里的繁体中文也要全部换掉。
- 按钮写动作和对象：“记一条”“加入旅伴”。不要写“确定”“提交”，同一个画面不要有两颗一样的字。
- 不要在画面上解释怎么操作。需要说明才看得懂，就改版面。
- 数字带单位，用 `formatNumber()`。日元这类不是台币的，自己给函数：`` (n) => `¥${n.toLocaleString('zh-CN')}` ``。
- 日期在标题和句子里写“4 月 1 日（三）”，在按钮、小字和表格里写“4/1（三）”。不要直接打印出 2026-04-01，不是今年的才写年。
- 不要用 emoji 当图标。

## 推上去之前，对着程序看一遍

- 画面上每个人的名字前面都有 `Avatar`。
- 会超过 50 条的 `List` 都切过，下面有 `LoadMore`。一次画出 500 条在手机上会卡。
- 筛选是 `FilterBar`，起止是 `DateRangeInput`，数量和人数是 `NumberStepper`，没有拿别的拼。
- 短的数字卡放在 `<Grid phoneColumns={2}>` 里。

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
- `density` 平常不写。主要画面是一张要逐列比数字的 `Table` 才加 `"density": "compact"`，数据多不是理由。内容少、慢慢看的用 `roomy`。
- `story` 和 `poster` 有主图时放 `Page` 的 `cover`。没有合适的图就不要给，不要拿不相干的图充数。

## 把旧 APP 换成新风格

构建说 `aina.json` 没有 `look`，或用户要你换成新的样子时做。只加一行 `look` 不够。照附件 [restyle.md](restyle.md) 做：

```json read_skill
{ "skill": "app-ui", "file": "restyle.md" }
```

## 选组件

| 要做什么 | 用 |
|---|---|
| 只看某一类、某个状态或地方 | `FilterBar`，选项再多也是一行 |
| 连续几天，一次看一天 | `DateBar`，自己先选今天 |
| 同一份数据换一种看法 | 二到四种用 `SegmentedControl`，整块内容不同用 `Tabs` |
| 有日期的记录：花费、发票、预订 | 一天一个 `Section date`，里面放 `List`，见“好扫视” |
| 一天里照时刻排的行程 | `Timeline`，时间给 `time` |
| 很多张照片 | `Gallery`，已经能放大和左右换张 |
| 一排照片或推荐卡 | `Carousel`。全部都要看到用 `Grid` |
| 列出人：成员、谁付的、谁订的 | 每个名字前面放 `Avatar` |
| 超过 50 条的列表 | 先列 50 条，下面放 `LoadMore` |
| 在列表上直接改数量 | `NumberStepper` 加 `onSave`，放在 `ListItem` 的 `actions` |
| 一个人或一张单里有好几样东西 | 十张以内每条一张 `Card`，里面用 `DetailList`，一样一行，最后是合计。更多就用 `List` 行名称和合计，按了才看明细 |
| 一条的明细、小计、送出前再看一次 | `DetailList`，只放一条。很多条用 `List` |
| 按一条看明细，看完接着看下一条 | `ListItem` 或 `Table` 的行按了才放 `Detail`，包在 `Aside` 里，那一行给 `current`。宽屏幕排在列表旁边 |
| 要填好几类东西：预约、报名、申请 | 分成几步，一步只问一类，最后一步用 `DetailList` 列出全部。上面放 `Steps` |
| 小标签、小标题 | `Badge`、`Section`，不要自己做 |

表单里：

| 要填什么 | 用 |
|---|---|
| 选一个 | 四个以内用 `SegmentedControl`，字比较长用 `RadioGroup`，到十个用 `Select`，再多用 `SearchSelect` |
| 选好几个 | `SearchSelect` 加 `multiple` |
| 一天 | `DateInput` |
| 从哪天到哪天 | 一个 `DateRangeInput`，不要用两个 `DateInput`。两格的名称用 `startLabel` 和 `endLabel` 改 |
| 数量、人数 | `NumberStepper`。金额用 `Input` 加 `inputMode="decimal"` |

**筛选不要用一排 `Button`。** 手机上会换成好几行，也分不出是动作还是筛选。和 `DateBar` 一起用时，`FilterBar` 给 `options`：给 `data` 附上的数量算的是每一天的。可以筛选的列表一次读 500 条，先筛再切，才不会漏掉还没列出的，写法见 `build-app` 的范例。

## 好扫视

写每个画面之前先决定：人打开来找什么、照什么分组、每一行靠什么认出来。

1. **只有一个最大的。** 找的是数字就用 `<Stat main>`，找的是下一件事（下一班车、正在播的）就用 `<Card main label="接下来" value="18:00" title="晚餐">`。两种加起来一个画面一个。其他数字用一般的 `Stat`，最多三个。
2. **先分组再行。** 有日期的一天一个 `<Section date="2026-04-01">`，新的在前（还没到的就近的在前），行里不再写日期。没有日期的照状态或类别分。组和组之间靠留白，不要自己加线和框。
3. **一行只有四样**：左边 `icon`、`title` 是人认得的名称、`meta` 一行小字、右边 `value` 是要看的数字或时间。`icon` 是人就放 `Avatar`，其他放 `Tile`：一个字加颜色，同一类永远同一色，`FilterBar` 的选项也给那个 `color`。其他字段按了才在 `Detail` 里看。
4. **`Table` 只给要直着比两列以上数字的数据**，例如各月的收入和支出。说不出在比哪两列，就用 `List`。

```tsx
import type { Row } from '@aina/sdk'
import { formatNumber, List, ListItem, Section, Stack, Stat, Tile, type TileProps } from '@aina/ui'

const colors: Record<string, TileProps['color']> = { 餐饮: 'orange', 交通: 'teal', 住宿: 'indigo' }

/** rows 照日期排，新的在前，先切成 50 条。month 是用 sql() 合计的。 */
export function Expenses({ rows, month }: { rows: Row[]; month: number | null }) {
  const dayOf = (r: Row) => String(r.cells['日期'] ?? '')
  return (
    <Stack>
      <Stat main label="这个月花了" value={month} format="money" />
      {[...new Set(rows.map(dayOf))].map((day) => (
        <Section key={day} {...(day ? { date: day } : { title: '没有日期' })}>
          <List label={day || '没有日期'}>
            {rows.filter((r) => dayOf(r) === day).map((r) => {
              const kind = String(r.cells['类别'] ?? '其他')
              return (
                <ListItem
                  key={r.rowId}
                  icon={<Tile color={colors[kind] ?? 'gray'}>{kind.slice(0, 1)}</Tile>}
                  title={String(r.cells['名称'] ?? '')}
                  meta={kind}
                  value={formatNumber(Number(r.cells['金额'] ?? 0), 'money')}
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

多数人用手机开，先想 390px 宽。

- 最常做的动作放 `Page` 的 `actions`，用 `variant="primary"`，一个画面一个。
- 表单放进 `Dialog`，按了才打开。关掉时里面的输入会清空，不用自己重置。能猜的先填好：今天的日期、上次用的类别、只有一个选项的人。
- 要给人看的说明、规则和注意事项放在画面上，用 `readDoc()` 从文档读进来。不要写“请到文档看”，打开 APP 的人不一定看得到那份文档。
- 按人选的条件找适合的（推荐、配对、手上的东西能做什么）：有符合一项就列，符合多的在前，每条写出还差什么。不要设“只差一两项”的门槛，条件选得少时会变成什么都没有。
- 分成好几步的，送出后停在完成的画面：写出刚存了什么，再给“再填一条”的按钮。只跳 `toast()`，人没看到会再送一次。
- 很少改的东西（成员、汇率、设置）放到另一页，用 `Nav` 切换。
- 好几个 `Stat` 放进 `<Grid phoneColumns={2}>`。比大小用 `BarChart`，看变化用 `LineChart`。长条要能按了看那个月，给 `onPick`，选中的给 `main`。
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

## 不会报错，但会坏掉的

- 定位、相机和麦克风拿不到。用户要这些时先说做不到。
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

- 每个画面说得出最大的那一块是什么，而且只有一块。
- 有日期的列表都用 `Section date` 分组。每个 `ListItem` 都有 `icon`，要看的数字在 `value`，不在 `meta`。
- 每个 `Table` 都说得出在比哪两列。
- 画面上每个人的名字前面都有 `Avatar`。
- 会超过 50 条的 `List` 都切过，下面有 `LoadMore`。
- 筛选是 `FilterBar`，起止是 `DateRangeInput`，数量和人数是 `NumberStepper`。

推上去之后看手机和电脑的截屏：最先看到的不是人要找的，就回到“好扫视”改。

# 把旧 APP 换成新风格

`aina.json` 没有 `look` 的是旧 APP。`@aina/ui` 换过一套样子，旧 APP 要把每个画面都改写成现在的组件，才能上线新版，连小修正也一样。在线的版本照常可用，所以全部换好再推，不要推一半。

换的是画面。功能、数据和数据库的字段都不变。

## 1. 先告诉用户

动手前说清楚：

- 画面会变，功能和数据不变。
- 为什么：Aina 的组件换了一套，要先换好才能更新这个 APP。
- 换好之前，大家用的还是现在这一版。

## 2. 列出现在有什么

读完这个 APP 的程序，每个画面写下：看得到什么、能做什么、读写哪些数据、空白和出错时显示什么、只能读的人看到什么。再用 `browser_open` 打开 `preview` 对一次，那里还是旧的样子。

第 5 步要拿这张列表对照。

## 3. 换类型，选风格

- repo 的 `types/aina-ui.d.ts` 里找不到 `DetailProps`，就是旧的。用附件 `aina-ui.d.ts` 整份换掉，不然类型检查不认得新组件。
- repo 的 `AGENTS.md` 写着“没有 `look` 的旧 APP 维持原本的样子”，或没提到 `look`，也是旧的。用 `build-app` 的附件 `AGENTS.md` 整份换掉，用户自己加的段落留着。
- 照 `app-ui` 的“选风格”选，写进 `aina.json`，例如 `"look": { "style": "tool" }`。原本有主色的，`color` 挑最接近的，名称列在 `AGENTS.md` 的“封面”。

## 4. 重写每个画面

先读附件 `components.md`。一次写一个画面，从 `Page` 开始。读写数据的程序留着，不要动。

| 原本自己写的 | 换成 |
|---|---|
| 标题、页面外框、最上面的大图 | `Page` 和它的 `actions`、`back`、`cover` |
| 换页的菜单 | `Nav` |
| `<button>` | `Button`，只有图标的用 `IconButton` |
| 用一排按钮切换或筛选 | `SegmentedControl`、`Tabs`、`FilterBar`、`DateBar` |
| 像按钮的 `<a>` | `ButtonLink` |
| `<form>` 和字段的标签 | `Form`、`Field` |
| `<input>` | `Input`。日期用 `DateInput` 或 `DateRangeInput`，数量用 `NumberStepper`，勾选用 `Checkbox` 或 `Switch`，单选用 `RadioGroup`，选文件用 `FileDrop` |
| `<select>`、`<textarea>` | `Select`，选项很多用 `SearchSelect`；`Textarea` |
| `<table>` | 对照好几列用 `Table`，一条的名称和值用 `DetailList`，其他用 `List` |
| `<dialog>` 和自己做的弹出窗口 | `Dialog`，删除前用 `ConfirmDialog`，看一条的明细用 `Aside` 加 `Detail` |
| 卡片、数字、标签、头像、进度 | `Card`、`Stat`、`Badge`、`Avatar`、`Progress` |
| `<img>`、相册、图表 | `Image`、`Gallery`、`BarChart`、`LineChart` |
| 读取中、空白、错误消息 | `Loading`、`EmptyState`、`Notice` |
| 排版和间距的 CSS | `Section`、`Stack`、`Inline`、`Grid` |

- 拿掉自己写的颜色、字级、间距、圆角和阴影，改 `--aina-accent` 的那几行也是。`import '@aina/sdk/style.css'` 一起拿掉。没有人用的 class 和文件就删掉。
- 这个 APP 的主角没有合适的组件时可以自己画，例如座位图和棋盘。颜色和间距用 `--aina-` 变量，里面的按钮和字段还是用组件。
- 构建的列表每种只详细写第一处。自己再找一次，剩下的都要说得出为什么留着：

```sh
cd ~/app && grep -rnsE '<(button|input|select|textarea|table|dialog)|#[0-9a-fA-F]{3,8}|(rgb|hsl|oklch)a?\(' apps/…/src packages
```

## 5. 对照、看过、推送

1. 拿第 2 步的列表逐项对照。每一项都要找得到，写进数据库的内容也要和以前一样。少了就补，想拿掉的先问用户。
2. 有终端时，用 `aina-dev` 请用户先看，做法在 `debug-app` 的“边改边看”。还没推送就看得到新的样子。
3. 跑 `bun run typecheck`，推送。构建成功就上线了。
4. 马上打开 `preview`，每个画面用电脑和手机尺寸各看一次，做法在 `debug-app` 的“自己试画面”。你的浏览器不能切换深色，请用户用深色看一次。
5. 有东西坏了，先用 `publish_app` 加上 `number` 换回原本那一版，再修。没有 `look` 的旧版也换得回去。

最后告诉用户换了哪些画面，还有你没试过的部分。

## 同一个 repo 还有别的旧 APP

一次换一个。`packages/` 是共用的，改了它，还没换的旧 APP 也会重新构建而失败，在线的版本照常。告诉用户还有哪些没换，不要自己接着全部换掉。

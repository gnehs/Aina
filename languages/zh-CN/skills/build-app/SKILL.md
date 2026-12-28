---
name: build-app
description: 从零做出一个 APP 到上线的完整步骤，附能直接改的范例。要做或要改 APP 时先读这份。
---

# 做一个 APP

下面做一个“书单”。换成你的题目照做，顺序不要换：数据放数据库时，先有它的编号才写得了程序。每段 JSON 就是要给那个工具的参数，不用先查工具的说明。

用户没说清楚的事，挑最可能的一种做，最后告诉他。动手前先决定三件事：他最常做的动作、他最想看到的数字或列表、数字的单位（币种、公斤）。

要改的是现有的 APP，而且它的 `aina.json` 没有 `look` 时，先读 `app-ui` 的“把旧 APP 换成新风格”。没换好之前，任何修改都不能上线。

## 1. 看项目里有什么

用 `get_project` 看树，用 `list_tables` 看现有的数据表。人已经有那份数据就接着用，不要另外建一份。

- 你的角色要是 `develop` 才能推程序。不是就停下来，请用户调整。
- 写入都要附 `reason`，树和数据库的写入还要附 `basis`：第一次用 `get_project` 回的，之后用上一次响应的 `change.rev`。新节点的编号在响应的 `value.id`。

## 2. 建数据库

```json create_node
{ "projectId": "prj_…", "basis": 0, "parentId": null, "kind": "database", "title": "书单数据", "reason": "书单 APP 的数据" }
```

新的数据库有一张空的“数据表 1”。加上自己的表，同时把它删掉：

```json change_tables
{
  "projectId": "prj_…",
  "nodeId": "nd_…",
  "basis": 0,
  "reason": "书单 APP 要的数据表",
  "ops": [
    {
      "op": "add",
      "name": "书",
      "columns": [
        { "name": "名称", "type": "text" },
        { "name": "作者", "type": "text" },
        { "name": "状态", "type": "select", "options": ["想读", "在读", "读完"] },
        { "name": "读到第几章", "type": "number" },
        { "name": "读完日", "type": "date" }
      ]
    },
    { "op": "delete", "table": "数据表 1" }
  ]
}
```

- 一个 APP 一个数据库。自己还有其他数据的东西（人、店家、地点）另开一张表，用 `relation` 列连过去，不要用文字重复写。同一次添加的表可以直接互相关联。
- 第一列是那一行的名字，关联和搜索都显示它。放人看得懂的文字，不要放编号。
- 算得出来的数字（合计、余额）不要存成字段，在画面上算。
- 人也会直接看和改这些表，所以用中文命名。
- 不要放假数据，人要自己删。

## 3. 建 APP，拿到程序

```json create_node
{ "projectId": "prj_…", "basis": 0, "parentId": null, "kind": "app", "title": "我的书单", "reason": "用户要一个书单 APP" }
```

```json get_app
{ "projectId": "prj_…", "nodeId": "nd_…" }
```

记下 `folder`，下面写成 `apps/…`。`howTo` 叫你 `git clone` 时，这台 Aina 没有终端，改照最后一节做。否则项目的树上要有一个终端节点，没有才建：

```json create_node
{ "projectId": "prj_…", "basis": 0, "parentId": null, "kind": "terminal", "title": "终端", "reason": "写 APP 用" }
```

repo 会自动放进 `~/app`。写文件之前一定先读这个文件，它是这个 repo 的规则，读它也会让 `~/app` 更新到有你的新 APP：

```json read_file
{ "projectId": "prj_…", "path": "app/AGENTS.md" }
```

比较旧的 repo，`AGENTS.md` 和 `types/` 可能过期，以附件 [AGENTS.md](AGENTS.md) 和 `app-data`、`app-ui` 的类型为准。

## 4. 写程序

先读这两份，再看范例。第一份说什么情况用哪个组件，第二份是全部的组件，各附一行范例：

```json read_skill
{ "skill": "app-ui" }
```

```json read_skill
{ "skill": "app-ui", "file": "components.md" }
```

要合计、关联或好几张表，再读 `app-data`。

范例在附件，照它的写法改，再用 `write_file` 存到 `app/apps/…/` 下面：

| 文件 | 附件 |
|---|---|
| `aina.json` | [example/aina.json](example/aina.json) |
| `src/App.tsx` | [example/App.tsx](example/App.tsx) |

`src/main.tsx` 只负责把 `App` 放上画面。在第一行加上 `document.documentElement.lang = 'zh-CN'`，`@aina/ui` 自己的字、日期和数字才会是简体中文。其他不用改。

要用密钥连别的服务（例如相册）或登录别的网站，另外要写 `server/index.ts`，先读 `AGENTS.md` 的“后端”。数据在那个服务里就不用建数据库。推上去之后，请要用的人在项目首页按“连接”贴密钥，再用 `call_app` 打一次，见 `debug-app`。要登录的改看 `AGENTS.md` 的“登录网站”：先用 `list_secrets` 看那个网站的条目有哪些字段，把要用的写进 `connect` 的 `fields`，程序用 `field()` 放进正文，推上去后用 `suggest_login` 推荐那一项，告诉用户到项目首页按一下。

`aina.json` 的 `look` 决定画面的样子，一定要写，照 `app-ui` 的“选风格”选，颜色挑和题目有关的。`cover` 是封面，出现在项目首页和分享链接的预览。把那一句话换成你的题目，写 APP 能做什么，不要写数据里的内容。没写就用默认的。其他写法在 `AGENTS.md` 的“封面”。

范例只有一张表、一个列表。筛选、分批列出和直接改数字照它写，其他的照你的数据选组件。每个画面什么最大、怎么分组，照 `app-ui` 的“好扫视”决定。

## 5. 检查，推上去

推上去、构建成功就上线了，已经在用的人会换到新版。做完一个能用的样子才推，不要推写到一半的。正在用的 APP 要大改画面，先照 `debug-app` 的“上线前先看”给用户看过。

```json run_command
{ "projectId": "prj_…", "command": "cd ~/app && bun run typecheck && git add -A && git commit -m 书单第一版 && git push", "reason": "检查并推送" }
```

看输出：“第 N 版上线了”附网址，第 1 版是空的模板。“没有上线”后面是原因，照第 7 节请人按。失败会附文件、行号和改法，修好再推。“有 N 件事要注意”是建得起来、用起来会坏的地方（例如会被挡掉的样式），上线了也要照行号改完再推。自己写的组件和颜色也列在这里，怎么处理见 `AGENTS.md` 的“画面”。字段和数据表的名称打错，类型检查和构建都不会说，所以推之前再对一次 `list_tables`。

## 6. 看过画面

```json browser_open
{ "projectId": "prj_…", "app": { "nodeId": "nd_…", "version": "preview" }, "read": true }
```

树上要有浏览器节点（`kind` 是 `browser`），没有才建。工具表里没有 `browser_open`，就是主人关掉了你的浏览器：跳过，最后告诉用户画面你没看过。看到问题时读 `debug-app`。改坏了正在用的 APP，先用 `publish_app` 加上 `number` 换回上一版，再修。

封面也看一眼，响应会附上图。字太长被截掉或颜色不合就改 `aina.json`：

```json get_app
{ "projectId": "prj_…", "nodeId": "nd_…", "cover": "preview" }
```

用户想边看边改时，读 `debug-app` 的“边改边看”。

## 7. 告诉用户

给他 push 输出的网址，不要自己拼，也不用教他去侧边栏找。说清楚：

1. 画面有什么、会读写哪些数据、连到哪些外部网站。
2. 只有所有者和开发者打得开。要给别人用，请所有者改 APP 节点的“开放”。
3. 你没有亲自试过的部分。

push 说“没有上线”时，用 `publish_app` 留话，把响应的 `url` 交给所有者。他打开就看得到你的说明，可以预览再按“上线”。不用等：

```json publish_app
{
  "projectId": "prj_…",
  "nodeId": "nd_…",
  "note": "列出所有的书，可以添加、改状态、删除。会读写“书单数据”。",
  "reason": "第一版做好了"
}
```

`note` 写他看得到的改变和会动到哪些数据。

## 没有终端时

在你自己的电脑做第 4 和第 5 步，先建一个空的文件夹，在里面 clone。MCP 用的 token 放在环境变量 `AINA_TOKEN`，这样写不会把它存进 repo 或钥匙串。之后 `git push` 也用它，所以开新的 shell 要再设一次。`REPO` 是 `get_app` 的 `repo`：

```sh clone
git clone \
  -c credential.helper= \
  -c credential.helper='!f() { echo username=agent; echo "password=$AINA_TOKEN"; }; f' \
  "$REPO" aina-app
```

文件在 `aina-app/apps/…/`。要检查类型，先照 `AGENTS.md` 的“在自己的电脑上检查类型”，把软件包装在 repo 的上一层。你也没有电脑可用时，把这件事告诉用户。

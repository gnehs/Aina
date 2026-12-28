---
name: debug-app
description: APP 构建失败、打开是空白、后端出错、读不到或写不进数据时怎么查，怎么自己试画面、上线前先看，以及怎么让人边看边改。
---

# APP 出问题时

先调用 `get_app`，照顺序看：

| 看哪里 | 代表什么 |
|---|---|
| `latest` 的 `ok` 是 `false` | 构建失败。`issues` 有文件、行号和改法。上线的旧版不受影响 |
| `runtimeErrors` | 有人打开时丢出的错误，`stack` 已经换回你的文件和行号。`number` 是第几版，修好之后旧版的错误还会留着 |
| `live` 是 `null` | 还没上线，或所有者下线了 |
| `access` | 上线版开放给谁。别人说打不开时先看这里，只有所有者能改 |

`runtimeErrors` 只有没被接住的错误。空的 `catch` 会让你什么都看不到，所以一定要显示出来。

## 症状

| 症状 | 原因 | 改法 |
|---|---|---|
| 构建失败，说 `aina.json` 没有 `look` | 这是旧 APP，画面要先换成现在的组件，才能上线新版。后面行的是自己写的组件和颜色在哪里 | 照 `app-ui` 的“把旧 APP 换成新风格”做。不要只补 `look` 就推：建得起来，但上线的画面会新旧混在一起 |
| 某一列永远空白 | 字段名称和数据表不同。读的时候不会报错 | 用 `list_tables` 对名称 |
| 关联那一列空白 | 连到另一个数据库，但没有声明 | 加进 `aina.json` 的 `read` |
| 文件那一列空白 | 文件不在这个 APP 自己的文件夹 | 用 `files.upload()` 存进来。要读文件库其他地方才把 `aina.json` 的 `files` 设成 `true` |
| `not_found` | 节点没写进 `aina.json`、已经删除，或这个人看不到 | 补上声明，重新推送 |
| 外部的图片或 `fetch` 被挡，控制台说违反 Content Security Policy | 主机名称没写进 `sites`，这一版还没上线，或所有者关掉了 | 对 `get_app` 的 `reach.open`。在 `reach.closed` 的，请所有者在 APP 的“详细信息 → 连接”打开，再重新打开画面 |
| 只有你的浏览器里外部图片或 `fetch` 失败，但 `reach.open` 有那个主机 | 你的浏览器不替画面送 `Authorization`，预览只送 `GET` 和 `HEAD`，也不收 16 MB 以上的文件和 `EventSource` | 是这几种就不是坏了，请用户打开 `preview` 确认，不要为此改程序 |
| 按外部链接没出现“要打开外部网站吗？” | 控制台“Aina 没有打开链接”那一行写了原因。你的浏览器一律如此 | 照那一行改。你自己试到这行就够了，打开请用户确认 |
| 按外部链接后画面变空白，控制台也没有“Aina 没有打开链接” | 这是旧版本，构建时还没有外部链接的功能 | 改一下那个 APP 的任何文件再推送 |
| `fetch` 外部网站说 CORS | 对方不接受 `Origin: null` | 换一个服务，或改由你抓回来写进数据库 |
| `not_allowed`，在预览时写入 | 预览只能读 | 用 `canWrite` 藏起按钮 |
| `invalid` | 值不符合字段 | `issues` 写了哪一格和怎么改 |
| 合计比实际少 | 只合计了拿到的行 | 改用 `sql()`，见 `app-data` |
| 一直重新读取 | effect 的依赖每次都是新对象 | 查询条件放在组件外面 |
| 样式没有出现 | 用了 `<style>`、CSS-in-JS、HTML 字符串里的 `style="…"` 或 `setAttribute('style', …)` | 改成 CSS 文件的 class，或设 `el.style`。`get_app` 的 `issues` 指出 APP 自己哪一行 |
| 类型检查找不到某个软件包，那段程序是 `git pull` 拿到的 | 别人加了软件包 | 在 `~/app` 运行 `pnpm install` |
| `aina-dev` 或构建说 lockfile 对不上 | 只提交了 `package.json` | 运行 `pnpm install`，再把 `pnpm-lock.yaml` 一起提交 |
| 刷新后设置不见了 | 存在浏览器里 | 写进数据库 |
| 改好了但别人看到旧的 | 新版本没有上线，push 的输出写了原因 | 用 `publish_app` 再试一次。还是不行，它会留话，把 `url` 交给所有者 |
| 刚上线的版本坏了 | | 先用 `publish_app` 加上 `number` 换回上一版，再修。只能换回所有者最后选的，或之后上线过的 |

## 自己试画面

推送成功后，用 `browser_open` 打开 `preview`。主人可以关掉你的浏览器。关掉时就说明你没看过画面，不要在自己的电脑另外拼一个来看。

1. `browser_read` 看文字和按钮，版面才用 `browser_screenshot`。电脑尺寸看完，用 `browser_act` 的 `resize` 把 `size` 填 `phone`，再读一次、截一次图，确认字没有挤在一起、没有东西超出画面，按钮也按得到。看完填 `desktop` 换回来。
2. `browser_devtools` 的 `show` 填 `console` 看错误，填 `network` 看请求。
3. `preview` 只能读，写入的按钮和表单都不会出现。写入的格式用 MCP 的 `write_rows` 加 `dry_run` 试，它会检查但不留下数据。告诉用户表单你没试过。外部网站的地图、图片和数据看得到，但要在 `get_app` 的 `reach.open` 里；新写进 `sites` 的，那一版上线后才连得到。
4. 要看有数据的样子，就自己建一个数据库放假数据，在试排的 APP（见“上线前先看”）指过去看。照片先传到文件库，`files` 设成 `true`。看完删掉假数据。
5. `version` 填 `live` 会真的写入用户的数据。没有得到同意就只看不按，也不要在他的数据库写测试行。

算钱、分账、日期这类计算放在不 import SDK 的文件，用 `bun test` 测，测试文件放在 `~/app` 外面。

## 上线前先看

推到 main 就上线，开发中的画面你的浏览器又打不开。正在用的 APP 要大改画面时，另外建一个试排的 APP，推它不会动到原本的：

1. 用 `create_node` 建 `kind` 是 `app` 的节点，名称加“（试排）”，`get_app` 拿到 `folder`，再 `git pull`。
2. 把原本文件夹的文件复制过去，`package.json` 的 `name` 留试排的。装过别的软件包就再跑 `pnpm install`。试排的 `aina.json` 把 `write` 的节点都移到 `read`，才不会改到真的数据；有自己上传的文件时，`files` 设成 `true`。
3. 改试排的，推送。你打开两边的 `preview` 比，再把 push 输出的网址给用户，告诉他这一份不能保存。只有所有者和开发者打得开。
4. 他同意后，用 `delete_node` 删掉试排的节点，把画面的文件搬回原本的文件夹，删掉试排的文件夹，再推送。`aina.json` 的 `write` 和 `files` 照原本的，不要一起搬。

试排期间不要改 `packages/`，那会连原本的 APP 一起换。有 `connect` 的，试排要请人再连接一次，而且写到那个服务是真的，先拿掉会写入的调用。

## 边改边看

用户想看着画面跟你一起改时用：

```json run_command
{ "projectId": "prj_…", "command": "cd ~/app/apps/… && aina-dev", "timeout": 3600, "waitSeconds": 2, "reason": "让用户边看边改" }
```

输出说“开发服务器在运行”后，把 `get_app` 的 `devUrl` 给他。还没说就用 `check_command` 接着看。之后每次保存他的画面就会更新。

- 只有“开发”以上的人打得开，你的浏览器也打不开。你自己要看画面就推送，再看 `preview`；后端用 `call_app` 就能试。
- 数据只能读，范围是最近一次构建成功的 `aina.json`。改了它要先推送，只有 `look` 保存就算数。
- 一个项目一次只能开发一个 APP，最多 60 分钟，到了再启动一次。看输出和停止都用 `check_command`。
- 说没有这个文件夹，或“请在 APP 的文件夹里运行”时，`~/app` 还没有这个 APP。先用 `run_command` 跑 `git pull`。
- 改完还是要推送。上线的是推送的程序，不是这个画面。

## 后端出问题时

1. 用 `call_app` 打那个路径，看状态和响应。预览和开发中出错时，响应就写了文件和行号。不用开浏览器。
2. 用 `get_app_logs` 看那一次印了什么。要找别人遇到的错误，设 `failedOnly`：上线版别人的请求只给状态和出错的位置，照位置用自己的请求重现。
3. 改完推送，用 `call_app` 再打一次。还没推送的程序用 `version` 填 `dev`，先在终端启动 `aina-dev`（见“边改边看”）。

```json call_app
{ "projectId": "prj_…", "nodeId": "nd_…", "path": "/api/albums", "version": "dev" }
```

```json get_app_logs
{ "projectId": "prj_…", "nodeId": "nd_…", "limit": 5 }
```

`call_app` 打的是预览，写入一定失败。响应是 `not_connected` 时，密钥请人在项目首页按“连接”粘贴；登录的连接用 `list_secrets` 找出条目，再用 `suggest_login` 推荐，告诉用户项目首页在等他按。是 `not_agreed` 时，看 `reach.closed`：在里面就是所有者关掉了，不在就是这一版还没上线。`console` 不要打印出个人资料。

`login` 的连接预览时送不出登录，怎么试见 `AGENTS.md` 的“登录网站”。上线后的错误：

| 看到 | 怎么做 |
|---|---|
| `not_connected` | 还没选条目、选的那个删掉了、缺了字段或改了能用的网站，或连接的设置改过。用 `suggest_login` 推荐，请人到项目首页按一下 |
| `field_not_declared` | 正文里用了 `fields` 没写的字段。加进去，上线后请人重选 |
| `bad_request` | 多半是替身放错地方，看 `Connection` 的类型说明 |
| 登录后又被回调登录页 | 通常是下一个请求没带 cookie，或登录回 3xx 时没处理 |

## 推送被退回

| 看到 | 怎么做 |
|---|---|
| `non-fast-forward` 或 `fetch first` | `git pull --rebase` 再推。只收 main，不收强制推送 |
| 响应的 `repo` 说 `~/app` 落后 | 照它写的做，通常是先 commit 再 pull |
| 403 或 404 | 那个命令已经结束，或你的权限变了。重新跑一个 `run_command` |

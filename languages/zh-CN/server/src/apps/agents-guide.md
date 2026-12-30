# 这个 repo 是什么

Aina 项目里的 APP。每个 `apps/<名称>/` 是一个 APP，对应树上一个“APP”节点。`git push` 到 main 之后，平台自动建成静态文件，构建成功就上线，正在用的人会换到新版。有几种版本要项目所有者自己按上线，push 的输出会写原因。

画面是静态文件。要用密钥连别的服务、登录别的网站等情况才写服务器端程序，见“后端”。数据放在 Aina 的数据库和电子表格，文件放在这个 APP 自己的文件夹，用 `@aina/sdk` 读写。文档只能读。

**动手前先用 MCP 的 `read_skill` 读 `build-app`。** 步骤、范例和调试在那里，跟着 Aina 的版本更新。这个文件和 `types/` 停在创建 repo 那天，Aina 更新后以 `read_skill` 的附件为准。

## 文件夹

| 位置 | 用途 |
|---|---|
| `apps/<名称>/src/App.tsx` | 画面从这里开始写 |
| `apps/<名称>/src/main.tsx` | 入口，把 `App` 放进 `<div id="root">`。第一行要有 `document.documentElement.lang = 'zh-CN'`，没有就加上，其他不用改 |
| `apps/<名称>/aina.json` | 这个 APP 要用哪些节点 |
| `packages/<名称>/` | 几个 APP 共用的程序。用它 package.json 的 name 引用，入口是 `src/index.ts` |
| `types/aina-sdk.d.ts` | SDK 的类型和说明，写之前先看 |
| `types/aina-ui.d.ts` | 界面组件的类型、用途和范例，写之前先看 |

不要改 `apps/<名称>/` 的文件夹名称，平台靠它找到 APP。

## aina.json

```json
{
  "read": ["nd_只读的节点"],
  "write": ["nd_要写入的数据库或电子表格"],
  "files": false,
  "sites": [],
  "connect": {},
  "maps": {},
  "look": { "style": "tool" },
  "cover": {}
}
```

- 没写的节点，APP 读不到，也写不进去。`write` 只能放数据库和电子表格，写了就能读。
- 节点编号用 MCP 的 `get_project` 查，数据库有哪些表和字段用 `list_tables` 查。声明一个数据库，里面的表就都能用。
- 这个 APP 自己上传的文件不用声明。要读文件库其他地方才把 `files` 设成 true，那些只能读。
- `sites` 是画面要连的外部网站，见下一节。不用连外就留空。
- `maps` 是画面要显示的地图范围，例如 `{ "area": { "bbox": [135.72, 34.95, 135.79, 35.02] } }`（西、南、东、北，经度在前）。Aina 自己下载，不用写 `sites`。写法在 skill `app-ui` 的附件 `maps.md`。
- `connect` 是后端要连的服务，见“后端”。没有后端就留空。
- `look` 是画面的风格、疏密和颜色，一定要写，见“画面”。
- `cover` 是封面和颜色，选填，见“封面”。

## 连外部网站

APP 默认只连得到 Aina。地图用上面的 `maps`，不用连外部网站。要加载外部图片、调用公开 API，或要 `maps` 没有的瓦片（例如卫星图像），把网站写在 `sites`，例如 `["tiles.example.com", "api.example.com"]`。

封面来自固定的图片主机时，把那个主机写进 `sites`，例如 `["covers.example.com"]`。写图片网址里的主机，不是那个服务的首页。数据库存图片的网址，画面用 `<Image src={网址} alt="书名" />`，之后添加的数据也会有封面。主机不固定的图片，先存进文件库再用。

- 写确切的主机名称，小写，最多 {{sites}} 个。不含 `https://`、路径和端口，不收 `*`、IP、`localhost` 和 Aina 自己。每个子域名都要列。
- 这一版上线后就连得到新写的网站，不用问人，所有者会看到添加了哪些。上线之前，预览和 `aina-dev` 都连不到。
- 所有者可以关掉任何一个，`get_app` 的 `reach.closed` 是关掉的。关掉的改写在 `connect`、换名称或推新版都不会再打开，要用就跟他说为什么。
- 只走 https 的 443 端口，只能用在图片、影音和 `fetch`。程序、样式和字体仍然要放进 repo。不能用 WebSocket。
- 网址不能重定向，Chrome 会挡掉。用转完之后的那个网址。
- 对方看到的请求没有 `Referer`、`Origin` 是 `null`。`fetch` 要对方回 `Access-Control-Allow-Origin: *`。靠 `Referer` 或域名白名单放行的服务会拒绝。
- 图片、影音和 `credentials: 'include'` 的请求，可能带上打开的人在那个网站的登录。不要靠它拿数据，也不要用他的身份做事。
- 你自己的浏览器也连得到开着的，但不带登录和 `Authorization`，预览只送 `GET` 和 `HEAD`，要整个收完才给画面，所以 `EventSource` 和 16 MB 以上的文件不行。
- 画面里没有地方藏密钥：写进程序的密钥，打开的人都看得到。要密钥或登录的服务用下面的后端连。
- 有链接的访客默认连不出去。请求失败时画面要说得出“连不到地图”，其他功能照常。
- APP 读得到的数据都能送到这些网站，只写真的要用的。

## 外部链接

一般的 `<a href="https://…">` 就能用，不用 `target`，也不用做“复制链接”的按钮。人按下去，Aina 显示完整网址问他，他按“打开”才在新标签页打开。不用写 `sites`。

- `window.open` 也会这样问，但只在人刚按过画面时有用，返回一律是 `null`。APP 不知道人按了打开还是取消。
- 只收 `https` 和 `http`。带账号密码的、超过 2000 个字的、Aina 和本机的网址不会问，控制台以“Aina 没有打开链接”开头说原因。
- 表单和 `location` 带不到别的网站。按下时自己调用 `preventDefault()` 的链接，Aina 不处理。
- 你自己的浏览器里没有这个确认，按了只会在控制台看到消息。推送后请用户打开预览确认。

## 后端

要用密钥连别的服务（例如 Immich）、登录别的网站，或计算不适合放在画面时才写。写在 `apps/<名称>/server/index.ts`，形状和 Cloudflare Workers 一样，类型是 `types/aina-sdk.d.ts` 的 `Backend`。画面用 `api('/api/…')` 调用，图片和视频的网址用 `apiUrl('/api/…')`。

要连的服务写在 `connect`，后端用 `env.<名称>.fetch` 连，只给路径，密钥由 Aina 加上（要账号密码的网站见“登录网站”）：

```json
{
  "read": [],
  "write": [],
  "files": false,
  "sites": [],
  "connect": {
    "immich": { "url": "http://192.168.1.20:2283", "key": "each", "header": "x-api-key" }
  }
}
```

- `url` 只写到主机和端口，不含路径。最多 {{connections}} 个。
- `key`：`each` 是每个人贴自己的密钥，`project` 是所有者放一把给大家用，不写就是不用密钥。有 `key` 就要写 `header`；`Authorization` 这类标头用 `"prefix": "Bearer "`。
- 默认只能 GET 和 HEAD，要送其他方法才写 `"write": true`。
- 不用密钥的服务和 `sites` 一样，上线后就连得到。要密钥的，请人到项目首页按“连接”粘贴，APP 节点的“详细信息 → 连接”也可以。贴的人会选“只能读取”或“也能修改”。`url`、`header`、`prefix` 或 `write` 改了任何一项，都要重贴，所以第一次就写对。
- 不要请人把密钥贴给你、贴进 APP 的画面或写进程序。后端也看不到密钥，它出现在响应里时会换成 `*`。
- 地址还不能连时，`fetch` 丢出 `not_agreed`；没贴密钥、没选条目或选的不能用了是 `not_connected`；贴的人只让 APP 读取，却送了写入，是 `read_only_key`。画面要说得出要去哪里处理。
- 你的标签页由主人接手或暂停时，后端的 `fetch` 一律丢出 `held`，GET 也一样。GET 的请求照常读得到 Aina 的数据。标签页关掉时，它还没做完的请求就停了，`waitUntil` 也是。
- 内网地址要管理员先开放给“平台代发”。没开放时 `fetch` 丢出 `address_not_opened`，请用户找管理员到“设置”的“内网和 DNS”开放。同一台主机上的服务，用主机的局域网 IP 和对外的端口。
- `each` 的连接，你的请求（`call_app`、你的标签页）用你主人贴的密钥或选的条目，只能 GET 和 HEAD。
- `env.<名称>.fetch` 的响应已经解压缩，可以直接 `return` 给画面。只有 `login` 的连接收得到 cookie。
- 后端跟着预览和上线一起换。预览版不能写入，往外只能 GET 和 HEAD。你自己的浏览器在上线版也只能往外 GET 和 HEAD。`aina-dev` 的画面也叫得到后端：跑的是终端里现在的 `server/` 和 `packages/`，保存后下一个请求就是新的，权限和预览一样。`connect`、`read` 和 `write` 看最近一次构建成功的版本，改了要先推送。
- 后端在终端服务里运行。`get_app` 的 `backendOff` 有字时，这台 Aina 跑不了后端，有后端的版本也不能上线。

后端要用、repo 放不下的数据文件（例如模型、大字典）放文件库，用 `env.readFile` 读。

会写 Cloudflare Workers 的话，差在这里：

| Workers | 这里 |
|---|---|
| `export default { fetch, scheduled }`、`ctx.waitUntil` | 一样。`waitUntil` 最多 30 秒 |
| KV、D1 | 没有。用 `env.database()` 和 `env.sql` |
| R2 | 没有。用文件库，后端用 `env.listFiles` 和 `env.readFile` 读，不能写入 |
| `env` 里的 Secrets | 没有。用 `connect`，密钥和密码管理器的内容由 Aina 加上 |
| 全局的 `fetch` | 没有网络。用 `env.<名称>.fetch` |
| `wrangler.toml` 的 cron | 不写在设置文件。定时任务和 webhook 在 Aina 的自动化设置 |
| `wrangler dev`、`wrangler tail` | `aina-dev`，以及 MCP 的 `call_app` 和 `get_app_logs` |
| WebSocket、Durable Objects | 没有 |

### 登录网站

要账号密码、身份证字号这类数据才能用的网站，连接写 `login`，用人存在密码管理器的一个条目。程序拿不到内容。

```json
{
  "connect": {
    "bank": {
      "url": "https://www.example.com",
      "login": "project",
      "write": true,
      "fields": ["身份证字号", "username", "password"]
    }
  }
}
```

```ts
import type { Env } from '@aina/sdk'

async function fetchStatement(env: Env) {
  const { bank } = env
  const signedIn = await bank.fetch('/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: bank.field('身份证字号'), user: bank.username, password: bank.password }),
  })
  // cookie 要自己带
  const cookie = signedIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  return bank.fetch('/statement', { headers: { cookie } })
}
```

- `login`：`project` 是所有者选一个条目给大家用，`each` 是每个人选自己的。不能和 `key` 一起写，而且一定要 `"write": true`，不然构建失败。
- `fields` 写程序要用的字段，1 到 10 个，不写就是 `["username", "password"]`。只要密码的网站写 `["password"]`。没写在里面的字段放进正文是 `field_not_declared`，什么都不会送出。
- 字段用名称找，要和条目里的一模一样，可以先用 `list_secrets` 看人怎么命名。`username` 和 `password` 例外：账号密码类型的条目改过字段名称也找得到。
- 推上去后，用 `list_secrets` 找出那个网站的条目，再用 `suggest_login` 推荐给这个连接，不要请人自己去找。它只是推荐，不会绑定：告诉用户“项目首页有一张卡片，按一下就能用”。遇到 `not_connected` 也一样。

```json suggest_login
{ "projectId": "prj_…", "nodeId": "nd_…", "name": "bank", "secretId": "sec_…", "note": "你平常登录网银用的那一组", "reason": "让 APP 能查账" }
```

- 回 `ready: false` 是那一项的网站没行这个网址，或缺 `fields` 里的字段，`lacks` 写了是哪个。推荐会留着，请用户到密码管理器补好。没有合适的条目，就请他在项目首页的卡片按“连接”，在那里添加。不要请他把密码或证号贴给你、贴进 APP 的画面或数据库。改了 `url`、`login` 或 `fields` 的内容要重选，也要重新推荐。
- `username`、`password` 和 `field()` 是替身，能放哪里看 `Connection` 的类型说明，放错是 `bad_request`。不要在 JSON 里再包一层 JSON 字符串放它们，跳脱只做一次，网站收到的内容会是错的。
- 这种连接不自动跟着重定向。3xx 要自己看 `location`，再用它的路径打一次。网站常在重定向的那个响应给 cookie。
- 预览、`call_app` 和你的浏览器往外只能 GET 和 HEAD，登录要上线后由人打开，或由定时任务运行才试得到。写好后请人试。画面要写出失败在哪一步和错误的 `code`：`get_app_logs` 对别人的请求只给状态和出错的位置，看不到 `console`。

### 定时任务和 webhook

没有人打开 APP 时，由 Aina 的自动化运行上线版的后端。时间和网址用 `save_trigger` 设置（`"kind": "app"`），不写在 `aina.json`。

- 定时任务调用 `scheduled(controller, env, ctx)`，`controller.cron` 是五个字段的 cron。错过很多次也只补一次，所以算“上次之后的”，不要假设每次都有跑到。
- webhook 是 `POST /api/hooks/<hook>` 的请求，`fetch` 自己分辨路径。人在 Aina 要求签名时，这里收到的都验过；没要求时，知道网址的人都能送。标头只剩 `content-type` 和 `idempotency-key`，其他标头要用到的信息得在内容里。重放时编号相同，用它判断处理过没有。回 2xx 才算成功，其他记成失败。
- 上线版的 `/api/hooks/` 只收自动化送来的，你的画面调用不到。在预览版可以用 `api('/api/hooks/<hook>', { method: 'POST' })` 试，但不能写入。
- 权限是最后保存那个自动化的人，不超过“使用”和 `aina.json`。`env.me()` 是他，不是送数据来的人。`key` 或 `login` 是 `each` 的连接一律丢出 `not_connected`，要用 `project`。
- 做到一半失败不会自动再试。写成重做一次也不会重复的样子。`list_runs` 看结果，`get_run` 看错误消息。

## 读写数据库

一个数据库有一张或很多张数据表，用 `table('表名')` 指定。

```tsx
import { database, newRowId, useRows } from '@aina/sdk'
import { List, ListItem, Loading, Notice } from '@aina/ui'

const trip = 'nd_…'

function Expenses() {
  const from = { database: trip, table: '开销' }
  const { data, error } = useRows(from, { sort: [{ column: '日期', direction: 'desc' }] })
  if (error) return <Notice tone="danger">{error.message}</Notice>
  if (!data) return <Loading />
  return (
    <List label="花费">
      {data.rows.map((r) => <ListItem key={r.rowId} title={r.cells['名称']} meta={r.cells['日期']} />)}
    </List>
  )
}

const expenses = database(trip).table('开销')
const rowId = await expenses.insert({ 名称: '午餐', 金额: 320 })
await expenses.update(rowId, { 金额: 350 })
// 新的值要看旧的值时用 change：有人同时在改，会重读再算一次
await expenses.change(rowId, (cells) => ({ 金额: Number(cells['金额'] ?? 0) + 30 }))

// 好几张表一起写，全部成功或全部不写。明细要关联到新的订单，所以先取好订单的编号
const order = newRowId()
await database(trip).writeTables([
  { table: '订单', rows: [{ rowId: order, create: true, cells: { 编号: 'A001' } }] },
  { table: '明细', rows: [{ cells: { 品项: '抹茶', 订单: [order] } }] },
])
```

- 字段用名称，不是编号。`useRows` 会在数据改变后自动更新。好几个组件问同样的问题只查一次，不用把数据一层层传下去。
- 这个页面自己的写入马上出现在 `useRows` 和 `watch` 里，不用等响应，也不用调用 `refresh()`。被拒绝时退回原本的值并丢出错误，所以错误还是要显示。关联和文件字段要等写完才会变。
- 关联和文件字段读到的是“名称 (编号)”的数组。显示时用 `links(r.cells['地点']).map((l) => l.name)`，写入时给编号最准。
- `database(id).tables()` 列出有哪些表和字段。APP 不能添加、修改或删除数据表和字段，要改就用 MCP 的 `change_tables` 和 `change_schema`。
- 有人在这个 APP 读取之后改过同一行，写入会丢出 `code: 'conflict'`，什么都不写。`useRows` 和 `query` 重新读到之后就能再试；提醒用户内容变了，不要默默盖掉。
- 不指定表的 `database(id).query()` 和 `useRows(id)` 用的是创建数据库时的第一张表。
- 统计和跨表的查询用 `sql()`，表名用 `tables()` 的 `sql`。
- 关联连到别的数据库时，那个数据库也要写进 `read`，不然那一列是空的。别的表连过来的字段（`readOnly`）不能写，要改 `writeTo` 说的那一列。
- 文件字段只看得到这个 APP 自己的文件，有 `files: true` 才看得到全部。看不到的不会出现在格子里，写入时也会原封不动留着。
- 读写都用打开 APP 的那个人的权限，修改记录写“谁，通过这个 APP”。所以写入可能被拒绝，错误的 `message` 可以直接显示。
- 预览还没上线的版本时只能读。用 `me()` 的 `canWrite` 决定要不要显示写入和上传的按钮。
- 所有者可以把 APP 开放给有链接的人，不用登录。他们只能读所有者同意过的数据，其他的回 `not_found`，也不能上传；`me()` 的 `id` 和 `name` 是 null。给人看的说明不要假设一定有名字。

## 数据行的正文

数据库的一行可以有自己的一份文档，例如一本书的心得。看板就是这样做：行是卡片，按下去打开它的文档。

```ts
import { database, openDoc, readDoc } from '@aina/sdk'

const trip = 'nd_…'
const places = database(trip)
const { rows } = await places.query()
// 没有正文的行没有 docId。一行只能开一份，APP 要在 aina.json 的 write 写了这个数据库才能开
const docId = rows[0].docId ?? (await places.addDoc(rows[0].rowId, '## 笔记'))
const { markdown } = await readDoc(docId) // 在卡片上显示开头
openDoc(docId) // 打开给人读和写，上一页回到 APP
```

APP 不能改正文，要改就 `openDoc`。文档的标题是那一行第一列的值。用公开链接打开的访客没有 `docId`。

## 文件

每个 APP 在文件库里有一个自己的文件夹，第一次上传时自动创建。人在文件库里看得到，也会改名、移动和删除里面的文件。

| 要做什么 | 怎么写 |
|---|---|
| 上传 | `await files.upload(file, { folder: '照片', onProgress })`，返回的 `id` 写进文件列 |
| 列出，并自动更新 | `useFiles({ folder: '照片' })` |
| 改名、删除 | `files.rename(id, name)`、`files.remove(id)` |
| 显示一张 | `<Image src={fileUrl(photo)} alt={photo.name} />`，从 `@aina/ui` 引用。很多张用 `Gallery` |
| 自己写 `<img>` 放照片 | `fileUrl(photo, { size: 'small' })`，看大图用 `large`。`Image` 和 `Gallery` 自己会挑 |
| 下载 | `<ButtonLink href={fileUrl(photo, { download: true })}>下载</ButtonLink>` |

选照片、上传、写进一行，再列出来：

```tsx
import { database, fileUrl, files, links, type Me, me, useRows } from '@aina/sdk'
import { FileDrop, Gallery, Loading, Notice, Page, Progress, Stack } from '@aina/ui'
import { useEffect, useState } from 'react'

// 写在 aina.json 的 write。“照片”是文件列。
const trips = 'nd_…'

export function App() {
  const { data, error } = useRows(trips)
  const [person, setPerson] = useState<Me | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    void me().then(setPerson)
  }, [])

  const add = async ([photo]: File[]) => {
    if (!photo) return
    setProblem('')
    setProgress(0)
    try {
      const saved = await files.upload(photo, {
        folder: '照片',
        onProgress: (sent, total) => setProgress(total ? (sent / total) * 100 : 100),
      })
      await database(trips).insert({ 名称: photo.name, 照片: [saved.id] })
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    }
    setProgress(null)
  }

  const photos = data?.rows.flatMap((row) =>
    links(row.cells['照片']).map((photo) => ({ src: fileUrl(photo), alt: String(row.cells['名称'] ?? photo.name) })),
  )
  return (
    <Page title="相片墙">
      <Stack>
        {person?.canWrite ? (
          <FileDrop accept="image/*" disabled={progress !== null} onFiles={add}>
            把照片拖到这里
          </FileDrop>
        ) : null}
        {progress === null ? null : <Progress label="上传进度" value={progress} />}
        {problem || error ? <Notice tone="danger">{problem || error?.message}</Notice> : null}
        {photos ? <Gallery label="照片" images={photos} /> : error ? null : <Loading of="cards" />}
      </Stack>
    </Page>
  )
}
```

- 一次选很多个就 `await Promise.all(photos.map((f) => files.upload(f)))`，`FileDrop` 加 `multiple`，SDK 会排队。
- 同名的文件两个都留着，后来的叫“名称 (2)”。要换掉原本的内容就加 `replace: true`，旧版本人还看得到。
- 取消用 `AbortController`，把 `signal` 传给 `upload`。
- 文件夹的名称和位置会被人改，程序里只用子文件夹，不要写死外层的名称。
- SVG 和 HTML 只能下载，不能显示。
- 用公开链接打开的访客，要所有者同意过才读得到这个 APP 的文件。APP 存了第一个文件之后才列得出来给他同意，所以他要回 APP 的“开放”再看一次。在那之前 `useFiles` 的 `error.code` 是 `not_found`，文件列是空的。画面写“文件还没有开放”，不要当成坏掉。

## 电子表格

```tsx
import { readSheet, sheetTabs, writeSheet } from '@aina/sdk'

const budget = 'nd_…'
const [tab] = await sheetTabs(budget)
const { values } = await readSheet(budget, tab.name, 'A1:B10')
await writeSheet(budget, tab.name, 'B2:B3', [[12000], ['=B2*2']])
```

- `values` 的行数和列数要和范围一样。`=` 开头的是公式，`null` 是清空。
- 写入前先读。读取之后有人改过那些格子或插入了行，会丢出 `code` 是 `conflict` 的错误，什么都没写。重新读取，再决定写到哪里。
- 要一行一行添加的数据放数据库，不要放电子表格。

## 画面

用 `@aina/ui` 的组件，不要自己写按钮、表单、对话框、表格和图表。它和 Aina 的界面是同一套，深色、手机、键盘和读屏都处理好了。组件目录和一个仪表盘的完整范例是 `read_skill` 的 `app-ui` 的附件，每个 props 的说明在 `types/aina-ui.d.ts`。

- 最外层用 `Page`。样式会自己加载，不用引用 CSS。
- 样子写在 `aina.json` 的 `look`，例如 `{ "style": "tool", "color": "teal" }`。没有就构建失败，不能上线。怎么选在 skill `app-ui`。
  - `style` 一定要写：`tool`、`story` 或 `poster`。`density` 可以写 `compact` 或 `roomy`，平常不写。
  - `color` 的名称和“封面”的一样，不能填色码。不写就用 `cover.color`，两个都没写由 Aina 挑一个固定的。
  - 组件做得到的，不要自己写颜色、字级和间距。换 `look`，整个 APP 会一起变。
  - 旧 APP 没有 `look`。先照 `app-ui` 的“把旧 APP 换成新风格”重写每个画面，才能上线新版。在线的版本照常可用。
  - 自己写的按钮、字段、表格、对话框和颜色，推送后会列出来提醒，不挡上线。换成组件和变量。这个 APP 的主角没有合适的组件时可以自己画，不用理那几条。
  - `aina-dev` 看的是工作文件夹里的 `look`，不用先推送。读不到或写错时先用 `tool`。
- 图标：按钮和动作用 `import { Plus } from 'lucide-react'`；代表一个东西（分类、地点、列表的一行）用 `<AinaIcon name="map-point" />`，从 `@aina/ui` 引用，名称和项目图标相同。直接放进组件，不用给大小。图标和里面的线不要用 `opacity` 变淡，改用 `var(--aina-icon)`。
- 自己的 CSS 用 `--aina-` 变量：`--aina-ink`、`--aina-ink-muted`、`--aina-paper`、`--aina-line`、`--aina-accent`、`--aina-danger`、`--aina-space-1` 到 `5`、`--aina-radius-s`、`m`、`l`。深色会自己换。class 不要用 `aina-` 开头。
- 深浅色跟着 Aina，不要自己做切换。
- 不要用 `alert()` 和 `confirm()`，用 `toast()` 和 `ConfirmDialog`。
- 行内样式有一半会被挡掉：HTML 字符串里的 `style="…"`、`<style>` 和 `setAttribute('style', …)` 没有作用，React 的 `style={{ }}` 和 `el.style` 可以。交给函数库的 HTML 字符串（地图标记、提示框）也一样，给它 class 或自己建的元素。

## 封面

每个 APP 都有一张 1200×630 的封面，出现在项目首页和分享链接的预览。不写也有：Aina 用名称、图标和 `look` 的颜色画。加到手机主屏幕的图标也用同一个颜色。

在 `aina.json` 加 `cover` 可以改，每一项都选填：

```json
{ "read": [], "write": [], "cover": { "template": "points", "color": "teal", "line": "每天去哪里、花多少，一起排好", "points": ["每日行程", "分账", "行李清单"] } }
```

- `template`：`bold`（深色底、大图标，默认）、`plain`（浅色底）、`points`（右边列出重点）。写了 `points` 就自动用第三种。
- `color` 只能选：{{coverColors}}。挑和主题有关的，不能填色码。封面要和画面不同色时才写。
- `line` 是一句介绍，最多 {{coverLine}} 个中文字。`points` 最多 {{coverPoints}} 个短句，每个 {{coverPoint}} 个中文字。英文字母算半个。
- **封面会公开**：拿到分享链接的人和通信软件都看得到。写 APP 能做什么，不要写数据里的内容、人名和金额。
- 封面跟着版本走，上线后才换。推上去之后用 `get_app` 加上 `"cover": "preview"` 看成品。

模板不够用时，在 APP 的文件夹放 `cover.html` 自己画。模板已经够好看，没有特别的想法就不要自己画。

```html
<div style="position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:16px;width:1200px;height:630px;box-sizing:border-box;padding:72px 84px;background:#0b5257;color:#ffffff">
  <img src="icon:map-point#0f8088" style="position:absolute;right:-60px;top:-60px;width:460px;height:460px">
  <div style="position:relative;font-size:112px;font-weight:800;line-height:1.15">京都旅行</div>
  <div style="position:relative;font-size:38px;color:#e6f5f5">每天去哪里、花多少，一起排好</div>
</div>
```

- 最外层一定要宽 1200px、高 630px。用 flex 或 grid 排版，样式写在 `style` 或 `<style>`。
- 图片用这个文件夹里的 PNG、JPEG、WebP 或 SVG，写相对路径，最多 {{coverPictures}} 张、共 {{coverPicturesMB}} MB。图标写 `icon:名称#颜色`，名称和项目图标相同。不能用外部网址和文件库的文件。
- 不运行 JavaScript。直排文字（`writing-mode`）和多列（`columns`）没有作用。字体只有内置的一种，有繁中、简中、日文、英文和表情符号，没有韩文。
- 叠在图上面的文字要加 `position:relative`，不然会被盖住。
- 画不出来时版本照常上线，封面改用模板，push 的输出和 `get_app` 会说原因。
- 名称是画进图里的，APP 改名后要自己改 `cover.html`。

## 网址

APP 开在 `<Aina 的网址>/app/<名称>/`，预览多一段 `preview/<第几版>/`。

- 换页用 `#/设置` 这种网址最省事，每个浏览器都能用，刷新也回到同一页。
- 用 `history.pushState` 时，路径要接在 `document.baseURI` 后面，不要写成 `/设置`。Safari 的网址不会跟着变。
- 自己的图片和字体用 import 引用，不要自己拼网址。

## 可以用什么

- 现成的：`react`、`react-dom`、`@aina/sdk`、`@aina/ui`、`lucide-react`。版本由平台决定（React {{react}}），不看 package.json 和 lockfile，自己装别的版本也不会用到。它们的类型和 `typescript` 也是现成的，都不用写进 `package.json`。旧的 repo 还行着时可以拿掉：运行 `pnpm remove react react-dom @types/react @types/react-dom lucide-react typescript`，跑一次 `bun run typecheck`，再提交 `package.json` 和 `pnpm-lock.yaml`。
- 其他 npm 软件包：在 repo 根目录运行 `pnpm add <软件包名称>`，把 `package.json` 和 `pnpm-lock.yaml` 一起提交。平台只照 lockfile 下载并打包，`aina-dev` 用的也是同一份，两边版本不会不同。
  - Aina 的终端里可以直接装，不用开放网站，也不用登录。只能下载软件包，不能发布或搜索。没装成功时，输出里 `[Aina]` 开头的那一行会说原因。
  - 平台不运行任何 script。pnpm 也默认略过软件包的安装脚本，给浏览器用的软件包几乎都不需要。
  - 只能用 npm 上公开的、给浏览器用的软件包。要 Node 内置模块的、原生模块、git 或本机路径的都不行，构建错误会说是哪一个。
  - 软件包的 CSS 自己引用：`import 'leaflet/dist/leaflet.css'`。字体和图片会一起打包。
  - 图表、表格、对话框和日期先看 `@aina/ui` 有没有。软件包越少，APP 开得越快。
- TypeScript、JSX、CSS（含 `*.module.css`）、JSON、图片、字体、音频、视频。用相对路径引用，不支持 tsconfig 的 paths。只有后端能引用 `.wasm`（repo 和软件包里的），得到 `WebAssembly.Module`，和 Workers 一样。自己编译的软件包要的是字节：写 `import bytes from '….wasm' with { type: 'bytes' }`，得到 `Uint8Array`。类型检查不认得 `.wasm`，在那行 import 上面写 `// @ts-expect-error`。
- 不能从外部加载程序、样式和字体，放进 repo。图片和数据要从外部来时看“连外部网站”。
- 不能用 worker、service worker、iframe、`eval` 和 HTML 里的行内 script，也不能自己开新窗口或把整页带到别的网址。连到别的网站看“外部链接”。
- `localStorage` 和 `sessionStorage` 刷新就清空，cookie 和 IndexedDB 不能用。要留下来的东西写进数据库。
- 复制到剪贴板、下载和选文件都要由人按按钮触发。
- 要把图片画进 canvas 再读出来时，`<img>` 加上 `crossOrigin="anonymous"`。

## 上限

npm 软件包最多 {{packages}} 个（含它们用到的）、压缩后共 {{packagesMB}} MB。一次推送 {{pushMB}} MB；整个 repo {{files}} 个文件、{{repoMB}} MB；单个文件 {{fileMB}} MB；构建 {{buildSeconds}} 秒。不能有符号链接、submodule 和 Git LFS。只收 main，不收强制推送。

## 流程

1. 有 `run_command` 可以用时，直接在 Aina 里改：这个 repo 就在 `~/app`，`git pull`、`git push` 和 `pnpm add` 都不用登录。没有时，从 `get_app` 的 `repo` clone 到自己的电脑。以 `get_app` 的 `howTo` 为准。
2. 改程序，`bun run typecheck`，`git commit`，`git push`。推上去就会上线，写到一半的不要推。要先看过再换掉正在用的画面，做法在 skill `debug-app` 的“上线前先看”。push 的输出会写构建结果和上线了没，错误附文件和行号。构建失败时旧版照常。上线前会自动建还原点；建不起来就不上线，旧版照常，请主人看存储空间。
   要让人边看边改时，在 `~/app/apps/<名称>` 跑 `aina-dev`，再请他打开 `get_app` 的 `devUrl`。保存后他的画面马上更新，数据只能读。改了 `aina.json` 要先 push 才算数，只有 `look` 不用。设置都是平台的，不要另外写 `vite.config`。
3. 用 MCP 的 `get_app` 看版本、构建错误，和 APP 运行时的错误。
4. 马上自己试一次。主人允许你用浏览器时，`browser_open` 的 `app` 填 `{ "nodeId": "这个 APP 的编号", "version": "preview" }`，用 `browser_read` 看画面，用 `browser_devtools` 看控制台和请求。错误的位置是 repo 里的文件和行号。
5. 上线的版本坏了，先用 `publish_app` 加上 `number` 换回上一版，再回到第 2 步。
6. push 说这一版没有上线时，用 `publish_app` 留话，把响应的 `url` 交给项目所有者。

平台构建时不检查类型，所以推送前先跑 `bun run typecheck`。在 `~/app` 只用现成的软件包时，不用先装任何东西；`git pull` 之后多了别人加的软件包，才要 `pnpm install`。

### 在自己的电脑上检查类型

那里没有现成的软件包。装在 repo 的上一层，不要加进 repo：

```sh
cd ..
pnpm add typescript@7 @types/react@19 @types/react-dom@19 lucide-react@{{lucide}}
```

- 上一层要是专门放这个 repo 的文件夹，因为里面会多出 `package.json` 和 `node_modules`。用 `npm install` 或 `bun add` 装也可以。
- 之后在 repo 里跑 `bun run typecheck` 或 `npm run typecheck`。`pnpm run` 找不到上一层的 `tsc`。
- repo 有用其他 npm 软件包时，在 repo 里再跑一次 `pnpm install`。

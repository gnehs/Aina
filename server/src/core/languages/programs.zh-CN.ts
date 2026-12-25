import { megabytes } from '../megabytes'
import type { ProgramWords } from '../text-programs'

const browser = {
  /** Said in the middle of a page's text, so never in words a page would use. */
  page: {
    hidden: '〔用户填的内容，不提供〕',
    captcha: '〔真人验证，请用 request_help 请主人处理〕',
  },
  notReady: {
    off: '还没启用浏览器。管理员可以在“设置”的“浏览器”启用',
    absent: '这台服务器没有浏览器',
    no_chromium: '服务器上找不到 Chromium，所以浏览器不能用。请管理员安装，或用 AINA_CHROMIUM 指定位置',
    no_program: '浏览器服务没有响应，所以浏览器现在不能用。请管理员照使用说明“浏览器”一节检查 browser 服务有没有启动',
    no_address:
      '浏览器服务不知道 Aina 自己的网址，或有一个读不懂，挡不住网页连到 Aina，所以不提供。Aina 连上时会把网址告诉它。一直是这样的话，请管理员检查 AINA_ORIGIN：每个网址都要以 http:// 或 https:// 开头，改完要重新启动',
  },
} as const

const terminal = {
  notReady: {
    off: '还没启用终端。管理员可以在“设置”的“终端”启用',
    absent: '这台服务器没有终端服务。请管理员照使用说明“终端”一节加上；只用单一容器的装法隔不开项目，所以不提供',
    no_program: '终端服务没有响应，所以现在不能用。请管理员照使用说明“终端”一节检查 terminal 服务有没有启动',
    closed: '服务器正在关闭，请稍后再试',
    system: '终端没有通过启动时的隔离检查，所以不提供。请管理员看 terminal 服务的记录',
    no_users:
      '终端服务换不了用户，隔不开项目，所以不提供。请管理员照使用说明“终端”一节设置容器的 cap_add，不要用普通用户运行它',
    no_network: '终端服务不能替项目创建自己的网络，所以不提供。请管理员照使用说明“终端”一节设置容器的 seccomp',
    not_apart: '终端有一项隔离检查没有通过，所以不提供。请管理员看 terminal 服务的记录，里面写了是哪一项',
    missing_tools: '终端服务缺少必要的工具，所以不提供。请管理员改用使用说明里的镜像',
    no_address:
      '终端服务不知道 Aina 自己的网址，或有一个读不懂，挡不住命令连到 Aina，所以不提供。Aina 连上时会把网址告诉它。一直是这样的话，请管理员检查 AINA_ORIGIN：每个网址都要以 http:// 或 https:// 开头，改完要重新启动',
  },
  /** What a command's git reads once its command has ended. git shows it after `remote: `. */
  gitExpired: '这个命令已经结束，不能再用它的身份连到 repo\n',
  /** Before a command whose packages went while nobody used them (docs/decisions/74-terminal-space.md). */
  packages: {
    installing: '软件包为了省空间清掉了。正在装回来，装好就运行命令',
    notInstalled: '~/app 的软件包没有装回来，原因看上面。要用到软件包的话，运行 cd ~/app && pnpm install',
  },
  npmOnlyPackages:
    '在这里只能从 npm 下载公开的软件包，不能发布、登录、搜索或审核。安装用 pnpm add <软件包名称>，查版本用 pnpm view <软件包名称> versions',
  /** What a refused connection reads, so the agent knows whom to ask for what. */
  refused: {
    not_listed: (host: string) =>
      `这个项目的命令不能连到 ${host}。需要的话，请项目所有者在终端节点的“允许的网站”加上 ${host}\n`,
    not_opened: (host: string) =>
      `不能连到 ${host}：这是内网的地址。要先由管理员在“设置”开放给终端，项目所有者再在终端节点允许\n`,
    aina: () => '不能从终端连到 Aina。请用 Aina 的工具读写数据\n',
    never: (host: string) => `不能连到 ${host}：这是服务器自己、它的容器网络或不开放的地址\n`,
    stand_in: (host: string) =>
      `不能连到 ${host}：服务器的网络把网站换成了假地址。请管理员在“设置 → 内网和 DNS”填 DNS，例如 1.1.1.1\n`,
  },
} as const

/** Why the server side of apps does not run here (docs/decisions/28). */
const backend = {
  off: '管理员在“设置”关掉了 APP 的后端',
  absent: '这台 Aina 没有开终端服务，后端不会运行',
  no_program: '终端服务没有响应，APP 的后端现在不能运行。请管理员照使用说明“终端”一节检查 terminal 服务有没有启动',
  mac: 'Mac 上的隔离比较弱，要用 AINA_TERMINAL=macos 启动 Aina 才运行 APP 的后端',
  system: 'APP 的后端没有通过启动时的隔离检查，所以不运行。请管理员看 terminal 服务的记录',
  no_users:
    '终端服务换不了用户，隔不开后端，所以不运行。请管理员照使用说明“终端”一节设置容器的 cap_add，不要用普通用户运行它',
  no_network: '终端服务不能替后端创建没有网络的环境，所以不运行。请管理员照使用说明“终端”一节设置容器的 seccomp',
  no_landlock:
    '在这台机器的 Linux 内核上，后端之间的文件和进程隔不开，所以不运行。请管理员照使用说明“APP 的后端要的内核”一节检查',
  old_compose:
    '启动 terminal 服务的 compose.yaml 是旧的，少了给后端用的 /usr/aina 那 18 行，所以不运行。请管理员照使用说明“更新 compose.yaml”一节加上再启动。里面有 /run/aina-backend 开头的旧行时，用那 18 行换掉',
  not_apart: 'APP 后端有一项隔离检查没有通过，所以不运行。请管理员看 terminal 服务的记录，里面写了是哪一项',
  missing_tools: '终端服务缺少必要的工具，APP 的后端不运行。请管理员改用使用说明里的镜像',
  cannot_start:
    '用现在的上限开不起一个后端进程，所以不运行。请管理员在“设置”调整“APP 后端一个进程的内存”，改回默认 512 MB 再试',
  /** What a program is told of a call of its `env`, or an answer, that is not sent. */
  callTooLarge: (mb: number) => `一次送给 Aina 的数据最多 ${mb} MB，请分成几次`,
  badCall: (path: number, kb: number, depth: number) =>
    `这个调用的格式不对，或有一项太长。路径最多 ${path.toLocaleString('en')} 个字符，标头最多 200 个、合计 ${kb} KB，数据最多包 ${depth.toLocaleString('en')} 层`,
  badResponse: (kb: number) => `后端的响应不能用。状态要在 200 到 599 之间，标头最多 200 个、合计 ${kb} KB`,
  answerTooLarge: (mb: number) => `结果超过 ${mb} MB，一次拿不回来。请缩小范围，分成几次读`,
  tooManyCalls: '同时进行的调用太多，请等前面的完成再送',
  answersUnread: '前面拿到的数据还没有读完，请读完再送',
} as const

/** What is wrong with the name of a file, a folder or a tag. */
const fileName = {
  nameBlank: '名称不能是空白',
  nameShape: '名称的前后不能有空白，也不能是 . 或 ..',
  nameChars: '名称里不能有 /、\\ 或控制字符',
  nameLong: '名称太长了，最多 255 个字节（大约 85 个中文字）',
  folderShape: '文件夹用 / 分隔，中间不能有空的一层',
  folderLong: '文件夹太深或太长了',
  tagShape: '标签不能是空白，也不能有换行或控制字符',
  tagLong: '标签太长了，最多 50 个字',
} as const

/** What is wrong with the value of a setting, on its own or beside another. */
const settingValue = {
  onOff: '要填 on 或 off',
  number: (min: number, max: number) => `要填 ${min} 到 ${max} 的整数`,
  tooLong: (max: number) => `最多 ${max} 个字`,
  oddCharacters: '有看不见的字符，请重新输入',
  empty: '不能空白',
  issuer: '要填 https:// 开头的网址，不含账号、密码和 ? 后面的部分',
  origin: (given: string) =>
    `“${given}”不是网址。要有 http:// 或 https://，后面不接路径，例如 https://aina.example.com`,
  tooMany: (max: number) => `最多 ${max} 个`,
  proxies: '要填代理的层数（1 到 10），或用逗号分隔的地址和网段，例如 172.18.0.0/16',
  server: (given: string) => `“${given}”不是 IP 地址，例如 1.1.1.1`,
  timezone: '不认得这个时区，例如 Asia/Taipei',
  choice: (options: readonly string[]) => `要填其中一个：${options.join('、')}`,
  secret: '太长，或有看不见的字符',
  longerThanMost: (max: number) => `不能超过“命令最多能跑多久”（${max} 分钟）`,
  largerThanProject: (max: number) => `不能超过每个项目的文件总量（${megabytes(max)}）`,
  clientId: '有身份服务的网址，就要有 Client ID',
} as const

export const programs: ProgramWords = {
  browserWords: browser,
  terminalWords: terminal,
  backendWords: backend,
  fileNameWords: fileName,
  settingValueWords: settingValue,
}

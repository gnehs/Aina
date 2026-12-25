[English](../terminal.md) · [繁體中文](../zh-TW/terminal.md) · [日本語](../ja/terminal.md) · 简体中文

# 终端

AI 伙伴用 MCP 跑命令、读写文件，你在“终端”节点上看输出、停止命令、开自己的 shell。看和用都要“开发”权限。镜像里有 Bun、Python、git、ffmpeg、qpdf、poppler-utils 和中文字体，以及写 APP 要用的 React、类型、`tsc` 和 Vite。

APP 要用其他 npm 软件包时，在 `~/app` 运行 `pnpm add <软件包名称>`。软件包由 Aina 代为下载，不用开放任何网站，而且只能下载，不能发布。`pip install` 和 `bun add` 要先由项目所有者在“详细信息”允许软件包的网站，那里有“加入 npm”和“加入 Python”，见[可以连到哪里](#可以连到哪里)。

一个项目的终端 24 小时没有人用，Aina 会清掉 `~/app` 里装好的软件包（`node_modules`）和 pnpm 的 store。下一个命令或 shell 会先照 `pnpm-lock.yaml` 装回来。工作文件夹里其他的东西都留着，不能这样装回来的软件包也留着，例如用 `npm install` 装的、没有 lockfile 的，或装好后改过内容的。

> 容器已在 arm64 的 Ubuntu 24.04（Docker 29）上实际跑过，下面“检查”的每一项都通过。amd64 只在模拟的虚拟机里试过，真的 amd64 主机和 Unraid 还没有。

项目有 APP 时，它的 git repo 会自动放在 `~/app`，`git pull` 和 `git push` 直接能用，所以 AI 伙伴自己的电脑上什么都不用有。构建成功就上线，你会收到通知。

要边改边看，在 `~/app/apps/<名称>` 运行 `aina-dev`，再从 APP 的“详细信息 → 开发”打开“开发中的画面”。保存后画面马上更新。这个画面只有“开发”以上的人看得到，数据只能读。

## 启动

要 Docker 26 以上。终端是另一个容器，看得到的只有 `/data/workspaces` 和一个 socket，看不到数据库、文件库和还原点。没有挂 Docker socket。

在 `.env` 加一行 `COMPOSE_PROFILES=terminal`，再启动：

```sh
docker compose pull && docker compose up -d   # 用发布好的镜像
docker compose up -d --build                  # 从源代码构建
```

- 和浏览器一起用时写 `COMPOSE_PROFILES=browser,terminal`。
- `/data` 挂的是主机路径（例如 Unraid）时，在 [`compose.override.yaml`](install.md#自己的修改放在-composeoverrideyaml) 把 `terminal` 的 `/workspaces` 指到它的 `workspaces` 文件夹。
- 不知道 Aina 的网址，或有一个读不懂时，不提供终端，和[浏览器](browser.md#用-compose-启动)一样。
- 容器用 root 启动，因为它要替每个项目换成不同的系统用户。`cap_add` 那七项和 seccomp 列表就是它需要的全部，不要改成 `privileged`，也不要加 `SYS_ADMIN`。隔离有一项不成立时，它不会提供终端，节点上会写原因。
- 只有一个容器的跑法（`--target single` 或 `aina`）没有终端。
- 镜像里工具的安全更新：发布好的镜像每周一更新一次，跑[升级](install.md#升级)的命令就拿得到。自己构建时见同一节的 `--build-arg`。

## 可以连到哪里

默认哪里都连不到。

- **网站**由项目所有者在终端节点的“详细信息”允许。命令被挡下时，那里会列出域名，按一下就能允许。
- **内网地址**先由管理员在“设置”的“内网和 DNS”开放，项目所有者再勾选。`localhost`、`169.254.x.x`、终端自己那个容器的网络和 Aina 的网址永远不能开。这台服务器的局域网 IP 和其他 Docker 网络认不出来，所以请开放单一地址和端口，例如 `192.168.1.20:8123`。开放整个网段时，命令也连得到服务器上的其他服务。
- **Aina 的其他公开网址认不出来。** 有另一个域名或公开 IP 也通到 Aina 时，所有者允许了那个网址，命令就连得到 Aina 的登录页。没有登录读不到数据。把那个网址也列进“设置 → 网址和代理”就会挡。
- 所有连接都经过一个 HTTP 代理，它只检查域名和端口，不看加密连接的内容。所以允许一个放在 CDN 上的网站时，同一个 CDN 上的其他网站也可能连得到。
- 默认只有 80 和 443 端口。所有者允许 `github.com:22` 这种写法时，能用代理的程序就能走 SSH，但镜像里没有 `ssh`。git 请用 `https://`。

**要知道的事：**

- 允许一个能上传的网站（例如 GitHub），就等于允许把工作文件夹的内容送过去。
- 不要把密码放在程序的参数里，例如 `curl -u 账号:密码`。别的项目的命令看得到正在跑的程序和它的参数。命令全文、文件内容和环境变量看不到，所以密码放在文件或环境变量。`/dev/shm` 也是所有项目共用的，里面的文件名别人看得到，内容看不到。
- 同项目的命令也能在别人的命令运行期间，用那个人的名义 pull 和 push 这个项目的 repo，修改记录就会写错人。`~/app` 也是大家共用的，别人放进去的文件可能跟着一起推。所有者的 AI 伙伴推的版本会自动上线，所以有不完全信任的成员能运行命令时，把项目改成每次都由你按上线。它碰不到 Aina 的其他数据。shell 不用时请关掉。
- 不要在 shell 里输入密码。其他成员看不到你的 shell，但同项目的程序（包括 AI 伙伴写的）和它用同一个系统账号，看得到。

## APP 的后端

AI 伙伴写的 APP 可以有自己的后端（`server/index.ts`），例如用你的密钥去读 Immich 的相册。后端在这个容器里运行，不用另外启动。没有终端服务时 APP 照常能构建，但有后端的版本不能上线，节点上会写原因。

- **和终端的命令分开。** 每个“APP 的版本加一个人”是一个进程，有自己的系统用户（40000 起）和暂存空间，命令改不了它，也读不到它的数据。任何项目的命令都看得到后端启动了哪些程序和参数，所以不要把个人资料放在参数里。
- **没有任何网络。** 后端要连的网站由 AI 伙伴写在 `aina.json`，上线后就连得到，项目所有者可以在 APP 的“详细信息 → 连接”关掉。请求由 Aina 代发，要密钥的在同一个地方粘贴，要登录的在那里选[密码管理器](agents.md#密码管理器)的账号密码。内网地址另外要管理员在“设置 → 内网和 DNS”开放并勾选“平台代发”。服务和 Aina 在同一台主机时，用主机的局域网 IP 和对外的端口，例如 `192.168.1.20:2283`。Aina 不会连到自己那个 Docker 网络里的容器。
- **密钥只贴在“连接”那一栏。** Aina 加密保存，送出时才加上，不会交给 APP 的画面、后端或 AI 伙伴。但能改这个 APP 的人，可以让它把用密钥读到的内容存进项目。
- **替每个 APP 另外建一把权限最小的密钥**，只要读取就建只能读取的。有问题就到那个服务撤销，不会影响其他 APP。对方的响应里如果出现密钥，Aina 会尽量遮掉，但不保证认得出每一种写法。这段也没有做过独立的攻击测试。
- **没人用就关掉。** 最后一个请求结束 2 秒后，进程和它的临时文件都会清掉。
- 上限和开关也在“设置 → 终端”。开了这个服务就有后端。关掉“终端”只会停掉命令，不会关掉后端，要另外关“运行 APP 的后端”。

后端要的比终端多。少一件就不运行后端，终端照常：

| 画面写的原因 | 怎么修 |
|---|---|
| 在这台机器的 Linux 内核上隔不开后端 | 照[安装说明](install.md#app-的后端要的内核)检查主机的内核 |
| `compose.yaml` 是旧的 | 照[更新 compose.yaml](install.md#更新-composeyaml)加上那 18 行，再运行 `docker compose up -d`。有 `/run/aina-backend` 开头的旧行就换掉 |
| 有一项隔离检查没有通过 | 看记录 `docker compose logs terminal \| grep 'backend program'` 写的是哪一项。先确认 `cap_add`、`security_opt` 和镜像都和这一版的 `compose.yaml` 相同。都相同还是一样，请反馈 |

后端不能运行时：

- **看得到这个 APP 的人**，在 APP 的节点上方看到原因和“请管理员……”。没有后端的 APP 不会出现。
- **已经上线的 APP** 画面照常打开。画面向后端要数据时会失败，得到同一句原因，怎么显示由 APP 决定。
- **要上线有后端的版本**会被退回，写同一句原因。AI 伙伴用 `get_app` 也看得到。
- **管理员**在“设置 → 终端”的“APP 的后端”看到它能不能运行，不能时写同一句原因。更细的原因在 `docker compose logs terminal | grep 'backend program'`：`backend program: not offered` 后面。

## 设置

在“设置 → 终端”改，范围和默认见[全部的设置](install.md#全部的设置)。上限都是每个项目各自计算。

- 关掉终端会停止所有正在跑的命令。工作文件夹留着。
- 调低内存、工作文件夹或进程数的上限时，正在用的项目先照旧，等它闲置停掉、下次再用才算。
- 内存每秒看一次，超过就停止用最多的命令。一秒内冲过头的，由容器的 `mem_limit` 挡下，那个只能改 `compose.yaml`。
- 工作文件夹放不下的文件不会写入；命令写到超过还继续变大，就停止这个项目的所有程序。
- 同一台主机跑两套 Aina 时，两边系统用户编号相同的项目会共用进程数的额度，加起来超过就启动不了新的命令。遇到时把“每个项目的进程数”调高。

## 在 Mac 上试用

开发机不用容器：在“设置 → 终端”打开，或用 `AINA_TERMINAL=macos bun run --cwd server start` 启动。它用系统的 `sandbox-exec` 隔离，**比容器弱**：命令以你的账号运行，没有进程数上限，只适合自己试用。默认是关的。

## 检查

在主机上照顺序做，每一步都附上应该看到的结果。

1. `docker compose --profile terminal ps`：`aina` 是 healthy，`terminal` 是 running。
2. `docker compose logs terminal`：有 `terminal program ready`。是 `not offered` 就代表隔离不成立，后面会写是哪一项。`backend program ready` 是 APP 后端的同一件事。
3. `docker compose exec terminal ls /data /var/run/docker.sock`：两个都应该说找不到。
4. 在 Aina 创建“终端”节点，开一个 shell，输入 `id`：`uid` 是 20000 以上，不是 0。
5. 在 shell 里运行 `ls /workspaces`、`echo x > /etc/x`、`curl --noproxy '*' -m 3 https://1.1.1.1`：三个都要失败。
6. `curl -sS https://example.com`：回 403，“详细信息”的“被挡下的连接”出现 `example.com`。按允许后再跑一次就会成功。
7. `curl -x $http_proxy --noproxy '' http://169.254.169.254/`：说不能连到，就算把它加进允许的网站也一样。
8. 创建第二个项目和它的终端。在第一个项目跑 `python3 -m http.server 8000`，在第二个跑 `curl --noproxy '*' http://127.0.0.1:8000`：连不到。
9. `docker compose stop terminal`，再到主机 `ps -eo uid,args | awk '$1 >= 20000 && $1 < 60000'`：没有东西。

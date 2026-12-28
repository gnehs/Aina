[English](../install.md) · [繁體中文](../zh-TW/install.md) · [日本語](../ja/install.md) · 简体中文

# 安装和设置

## 用 Docker 启动

需要 Docker 和 Docker Compose，用浏览器或终端容器时要 Docker 26 以上。要运行 AI 伙伴写的 APP 后端时，主机的内核也有条件，[先检查](#app-的后端要的内核)。有两种装法：用发布好的镜像（下面这节，amd64 的 NAS 用这个），或[从源代码构建](#从源代码构建)。

### 用发布好的镜像

推到 `main` 和打 `v*` 标签时，GitHub Actions 把镜像推到 `ghcr.io/gnehs/`。目前只有 amd64。机器上不用放源代码。

**ARM 的机器直接看[从源代码构建](#从源代码构建)。** `uname -m` 打印出 `aarch64` 或 `arm64` 的就是，例如 Apple 芯片的 Mac 和 Raspberry Pi。在这些机器上第 2 步也会成功，到第 4 步的 `docker compose pull` 才失败。那时 Compose 会建议运行 `docker compose build aina`，但这个文件夹没有源代码，建不起来。

1. 开一个文件夹：

   ```sh
   mkdir aina
   cd aina
   ```

2. 在那个文件夹，从镜像里取出 `compose.yaml` 和它要的文件：

   ```sh
   docker create --pull always --name aina-deploy ghcr.io/gnehs/aina-deploy:main -
   docker cp aina-deploy:/aina/. .
   docker rm aina-deploy
   ```

   不用登录。第一行回 `denied` 或 `unauthorized` 时，代表那个镜像不是公开的，要先登录：到 GitHub 的“Settings → Developer settings → Personal access tokens → Tokens (classic)”建一个只勾 `read:packages` 的 token（fine-grained token 不能用在 ghcr.io），运行下面这行，在提示输入密码时粘贴 token。Docker 会把它记在 `~/.docker/config.json`。

   ```sh
   docker login ghcr.io -u 你的GitHub账号
   ```

3. 在同一个文件夹建 `.env`：

   ```sh
   AINA_REGISTRY=ghcr.io/gnehs/
   AINA_TAG=main
   AINA_ORIGIN=http://192.168.1.10:3000
   AINA_LANGUAGE=zh-CN
   # AINA_PORT=3000
   PUID=1000
   PGID=1000
   # COMPOSE_PROFILES=browser,terminal
   ```

   `192.168.1.10:3000` 换成你在浏览器打开 Aina 的地址，`PUID` 和 `PGID` 见[文件的所有者](#文件的所有者)。`AINA_TAG` 可以是 `main`、版本号（例如 `1.2.3`）或 `sha-` 开头的某一次构建，第 2 步的标签用同一个。`AINA_LANGUAGE` 是记录、服务器命令和默认的语言，要在第一次启动前写好，见[语言](#语言)。

   要用别的端口，例如 8080，把 `# AINA_PORT=3000` 改成 `AINA_PORT=8080`，`AINA_ORIGIN` 里的端口也改成 8080（前面有反向代理时不用相同）。只改 `AINA_ORIGIN` 的话，容器仍然开在 3000，那个网址打不开。
4. 启动：

   ```sh
   docker compose pull && docker compose up -d
   ```

5. 用 `docker compose logs aina` 看记录，里面有创建第一个管理员的链接。接着照[从源代码构建](#从源代码构建)的第 3 步和第 4 步，创建账号并设好登录方式。

### 自己的修改放在 compose.override.yaml

重新取出文件时 `compose.yaml` 会被盖掉，所以不要改它。自己的修改写在同一个文件夹的 `compose.override.yaml`，Compose 会自动合并。例如把数据放在主机的路径：

```yaml
services:
  aina:
    volumes:
      - /mnt/cache/appdata/aina:/data
  browser:
    volumes:
      - /mnt/cache/appdata/aina/users:/profiles
  terminal:
    volumes:
      - /mnt/cache/appdata/aina/workspaces:/workspaces
```

`.env` 里设了 `COMPOSE_FILE`（显卡加速要用）时，Compose **只读它列出的文件**，不再自动读 `compose.override.yaml`。要把它写在最后面：

```sh
COMPOSE_FILE=compose.yaml:compose.gpu-intel.yaml:compose.override.yaml
```

漏掉的话，上面例子里的 Aina 会改用一个空的具名卷启动，看起来像数据全部不见了。停下来、补上再 `docker compose up -d` 就回来了。

### 从源代码构建

1. 获取源代码，在 repo 根目录（`compose.yaml` 旁边）创建 `.env`，再启动。已经有 `.env` 时，下面的命令不会动它，要改就直接编辑那个文件：

   ```sh
   git clone https://github.com/gnehs/Aina.git aina
   cd aina
   [ -e .env ] || cat > .env <<END
   AINA_ORIGIN=http://192.168.1.10:3000
   AINA_LANGUAGE=zh-CN
   # AINA_PORT=3000
   PUID=$(id -u)
   PGID=$(id -g)
   END
   docker compose up -d --build
   ```

   把 `192.168.1.10:3000` 换成你在浏览器打开 Aina 的地址。`PUID` 和 `PGID` 是 `/data` 里文件的所有者，上面填的是你自己；你是 root 的话要改成别的账号，见下面的“文件的所有者”。`AINA_LANGUAGE` 是记录、服务器命令和默认的语言，要在第一次启动前写好，见[语言](#语言)。第一次构建要几分钟。

   要用别的端口，例如 8080，把 `# AINA_PORT=3000` 改成 `AINA_PORT=8080`，`AINA_ORIGIN` 里的端口也改成 8080（前面有反向代理时不用相同）。只改 `AINA_ORIGIN` 的话，容器仍然开在 3000，那个网址打不开。

   `AINA_ORIGIN`、`AINA_PORT`、`AINA_LANGUAGE`、`PUID`、`PGID`、`UMASK` 和 `COMPOSE_PROFILES` 一律写在 `.env`，不要改 `compose.yaml` 里的某一个服务：这些值有好几个容器要用，只改一个，浏览器和终端就可能不提供服务或打不开文件。其他设置装好之后在画面改，见下面的“设置”。
2. 等容器变成 healthy，再看记录：

   ```sh
   docker compose ps
   docker compose logs aina
   ```

3. 记录里有一行“还没有任何账号”，下面是创建第一个管理员的链接。在浏览器打开它，填账号名称和显示名称，送出就登录了。时区照浏览器的，之后可以在“设置 → 个人资料”改。链接 15 分钟内有效，只能用一次。过期就重新启动容器（`docker compose restart aina`），记录会打印出新的链接。创建管理员之后，记录不再印这个链接。
4. 到“设置 → 登录方式”设置密码或添加 passkey。新账号两个都没有，没设就退出登录的话，只能用下一步的登录链接回来。passkey 只能在 HTTPS 或 `localhost` 的网址用，用局域网 IP 的 HTTP 网址打开时请设置密码。
5. 没有密码和 passkey 可用时，在主机上生成一次性登录链接：

   ```sh
   docker compose exec aina bun server/src/cli.ts login-link <账号名称>
   ```

   命令打印出链接，15 分钟内有效，只能用一次。登录后浏览器保持登录，闲置 30 天或登录满 180 天才会结束。

不用 Compose 的话，用 `docker run`：

```sh
docker build -t aina .
docker run -d --name aina --restart unless-stopped --stop-timeout 20 \
  -p 3000:3000 -e AINA_ORIGIN=http://192.168.1.10:3000 -e AINA_LANGUAGE=zh-CN \
  -e PUID=1000 -e PGID=1000 -v aina-data:/data \
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID \
  --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777 \
  aina
```

`--read-only` 到 `--tmpfs` 这两行是容器的限制，和 `compose.yaml` 的 `aina` 服务一样，请不要省略：容器只能写 `/data` 和内存里的 `/tmp`，服务器也拿不到任何系统权限。少了其中一项 `--cap-add`，容器可能换不了文件的所有者或用户，启动就会结束，记录里会写原因。

### 从别的设备连接要列出网址

Aina 只响应“设置 → 网址和代理”列出的网址。第一次启动还没有画面可以用，所以先用 `AINA_ORIGIN` 给一个，之后在画面上加。都没有时，只响应这台机器自己的名称：`http://localhost:<端口>`、`http://127.0.0.1:<端口>`、`http://[::1]:<端口>`，端口是服务器实际监听的端口。用局域网 IP、主机名称或域名打开的请求，包括只是读取的请求，一律回 403，响应内容说明要设什么。启动记录也会打印出一行说明目前只能从哪里连接。

这是为了挡 DNS rebinding：别人的网站可以让自己的域名解析到你的机器，浏览器就会带着 Aina 的登录 cookie 去读写。Aina 只认得你设置的网址，所以这种请求一定被拒绝。

用局域网 IP 开的话，第一次启动这样给：

```sh
# .env
AINA_ORIGIN=http://192.168.1.10:3000
```

改完运行 `docker compose up -d`。

用好几个网址开的话，在画面上一行填一个。第一个网址会出现在分享链接和提示里，连没登录的人也看得到，所以要填对外的那一个，不要填内网地址。改的时候一定要包含你现在用的网址，不然存不了。

用 Docker 而且对外的端口不是 3000 时（例如 `-p 8080:3000`），容器内的服务器不知道对外的端口，即使只在本机用 `http://localhost:8080` 开，也要设 `AINA_ORIGIN=http://localhost:8080`。Compose 没设 `AINA_ORIGIN` 时默认是 `http://localhost:<AINA_PORT>`。

`/healthz` 不检查网址，Docker 的健康检查和监控程序可以用任何地址连。

## 设置

管理员在“设置”的“服务器”那一组改，一个主题一页。改了立刻生效，不用重新启动；不是立刻的，那一项下面会说。谁改了哪一项，写在“设置 → 记录和其他”。

**画面上存的值优先，环境变量只是还没改过时的值。** 所以现有的环境变量照样有效，在画面改过之后就不再看它，按“改回”又会回到它。密钥加密后存放，画面只说“已设置”，可以更换，不能读回来。

### 改坏了怎么救

画面打不开或登不进去时，在服务器上运行命令。服务器运行中也能用，一秒内生效：

```sh
bun run --cwd server settings                      # 列出每一项、目前的值、从哪里来
bun run --cwd server settings reset origins        # 一项改回环境变量或默认
bun run --cwd server settings reset sso            # 整套 SSO 都改回
bun run --cwd server settings reset all            # 全部改回
bun run --cwd server settings set origins http://192.168.1.10:3000
```

用 Docker 时写成 `docker compose exec aina bun server/src/cli.ts settings reset origins`。密钥不能用 `set` 填，因为命令会留在 shell 的记录里，请到画面上填。

存着的值坏掉时服务器照常启动，改用上一个能用的值，并在记录和画面说明。

### 语言

界面有繁體中文、English、日本語和简体中文。

- **每个人选自己的：** 在“设置 → 个人资料”的“语言”。没选时跟着浏览器。
- **服务器的默认语言：** 管理员在“设置 → 一般”的“默认语言”改。没选过语言、浏览器的语言 Aina 又没有的人用它。主人没选过语言的 AI 伙伴读到的说明，还有记录和服务器命令，也用它。
- **第一次启动前**，在 `.env` 用 `AINA_LANGUAGE` 指定（`zh-TW`、`en`、`ja` 或 `zh-CN`），记录和创建管理员的链接才会是那个语言。没设时看 `LC_ALL` 和 `LANG`，再没有就是繁體中文。用 Compose 时，只有 `AINA_LANGUAGE` 会传进容器。
- 容器刚启动时检查 `PUID` 和所有者的那几行记录，一直照环境变量，不看画面上改的。
- 语言不影响 APP 的内容，也不会改掉已经写好的东西。

### 全部的设置

这张表是服务器认得的全部环境变量。不只一个容器要用的（`AINA_ORIGIN`、`AINA_PORT`、`AINA_LANGUAGE`、`PUID`、`PGID`、`UMASK`）写在 `.env`，其他的写在 `compose.yaml` 对应的服务下面；在画面改过的由 Aina 送过去，不用再改 compose。

<!-- settings:doc -->

**一般**

| 设置项 | 默认 | 范围 | 什么时候算数 | 环境变量 |
| --- | --- | --- | --- | --- |
| 默认语言 | 繁體中文 | 繁體中文、English、日本語、简体中文 | 立刻 | `AINA_LANGUAGE`、`LC_ALL`、`LANG` |

**登录和 SSO**

| 设置项 | 默认 | 范围 | 什么时候算数 | 环境变量 |
| --- | --- | --- | --- | --- |
| 身份服务的网址 | 空白 | — | 立刻 | `AINA_OIDC_ISSUER` |
| Client ID | 空白 | — | 立刻 | `AINA_OIDC_CLIENT_ID` |
| Client secret | 空白 | — | 立刻 | `AINA_OIDC_CLIENT_SECRET`、`AINA_OIDC_CLIENT_SECRET_FILE` |
| 按钮上的名称 | SSO | — | 立刻 | `AINA_OIDC_NAME` |
| 可以自己加入的群组 | 空白 | — | 立刻 | `AINA_OIDC_GROUP` |
| 管理员群组 | 空白 | — | 立刻 | `AINA_OIDC_ADMIN_GROUP` |

**网址和代理**

| 设置项 | 默认 | 范围 | 什么时候算数 | 环境变量 |
| --- | --- | --- | --- | --- |
| 网址 | 空白 | — | 立刻 | `AINA_ORIGIN` |
| 反向代理 | 空白 | — | 立刻 | `AINA_TRUSTED_PROXIES` |

**文件**

| 设置项 | 默认 | 范围 | 什么时候算数 | 环境变量 |
| --- | --- | --- | --- | --- |
| 单个文件 | 2048 | 1–1048576 MB | 立刻 | `AINA_MAX_FILE_MB` |
| 每个项目的文件总量 | 51200 | 1–104857600 MB | 立刻 | `AINA_MAX_PROJECT_FILES_MB` |
| 图片缩略图缓存的上限 | 2048 | 1–104857600 MB | 立刻 | `AINA_PICTURES_CACHE_MB` |
| 内置地图 | 开 | 开、关 | 立刻 | `AINA_MAPS` |
| 地图缓存的上限 | 5120 | 1–104857600 MB | 立刻 | `AINA_MAPS_CACHE_MB` |

**浏览器**

| 设置项 | 默认 | 范围 | 什么时候算数 | 环境变量 |
| --- | --- | --- | --- | --- |
| 提供浏览器 | 开 | 开、关 | 立刻 | `AINA_BROWSER` |
| 同时开着的浏览器 | 4 | 1–50 个 | 只影响之后新开的 | `AINA_BROWSER_MAX` |
| 每个人同时开着的 | 2 | 1–50 个 | 只影响之后新开的 | `AINA_BROWSER_MAX_PER_PERSON` |
| 一个浏览器的内存 | 4096 | 512–65536 MB | 调低时，正在用的先照旧 | `AINA_BROWSER_MEMORY_MB` |
| 闲置多久关闭 | 10 | 1–1440 分钟 | 立刻 | `AINA_BROWSER_IDLE_MINUTES` |
| 用显卡画网页 | 不用 | 不用、自动选、Intel、NVIDIA | 下次启动才用新的 | `AINA_BROWSER_GPU` |

**终端**

| 设置项 | 默认 | 范围 | 什么时候算数 | 环境变量 |
| --- | --- | --- | --- | --- |
| 提供终端 | 开 | 开、关 | 立刻 | `AINA_TERMINAL` |
| 同时运行的命令 | 4 | 1–50 个 | 只影响之后新开的 | `AINA_TERMINAL_COMMANDS` |
| 命令平常能跑多久 | 10 | 1–1440 分钟 | 只影响之后新开的 | `AINA_TERMINAL_MINUTES` |
| 命令最多能跑多久 | 60 | 1–1440 分钟 | 只影响之后新开的 | `AINA_TERMINAL_MAX_MINUTES` |
| 每个项目的内存 | 2048 | 128–262144 MB | 调低时，正在用的先照旧 | `AINA_TERMINAL_MEMORY_MB` |
| 每个项目的工作文件夹 | 10240 | 100–10485760 MB | 调低时，正在用的先照旧 | `AINA_TERMINAL_DISK_MB` |
| 闲置多久停止 | 30 | 1–1440 分钟 | 立刻 | `AINA_TERMINAL_IDLE_MINUTES` |
| 每个项目的进程数 | 200 | 20–10000 个 | 调低时，正在用的先照旧 | `AINA_TERMINAL_PROCESSES` |
| 磁盘至少要留多少 | 1024 | 100–1048576 MB | 立刻 | `AINA_TERMINAL_MIN_FREE_MB` |
| 运行 APP 的后端 | 开 | 开、关 | 立刻 | `AINA_APP_BACKEND` |
| APP 后端一个进程的内存 | 512 | 320–4096 MB | 只影响之后新开的 | `AINA_APP_BACKEND_MEMORY_MB` |
| APP 后端同时开几个进程 | 16 | 1–16 个 | 立刻 | `AINA_APP_BACKEND_TOTAL` |
| 一个 APP 最多几个进程 | 8 | 1–16 个 | 立刻 | `AINA_APP_BACKEND_PER_APP` |
| 一个后端进程同时处理几个请求 | 20 | 1–200 个 | 立刻 | `AINA_APP_BACKEND_REQUESTS` |
| APP 后端排队最多等多久 | 10 | 1–30 秒 | 立刻 | `AINA_APP_BACKEND_QUEUE_SECONDS` |
| APP 后端多久内要开始响应 | 30 | 1–300 秒 | 只影响之后新开的 | `AINA_APP_BACKEND_ANSWER_SECONDS` |
| APP 后端一个响应最长传多久 | 5 | 1–60 分钟 | 只影响之后新开的 | `AINA_APP_BACKEND_STREAM_MINUTES` |
| 响应后的收尾（waitUntil）最多多久 | 30 | 1–300 秒 | 只影响之后新开的 | `AINA_APP_BACKEND_AFTER_SECONDS` |
| APP 定时任务一次最长多久 | 5 | 1–60 分钟 | 只影响之后新开的 | `AINA_APP_BACKEND_SCHEDULED_MINUTES` |
| 一个后端进程累计能用的 CPU 时间 | 60 | 2–3600 秒 | 只影响之后新开的 | `AINA_APP_BACKEND_CPU_SECONDS` |
| 一个后端进程的进程和线程 | 64 | 32–1000 个 | 只影响之后新开的 | `AINA_APP_BACKEND_THREADS` |

**内网和 DNS**

| 设置项 | 默认 | 范围 | 什么时候算数 | 环境变量 |
| --- | --- | --- | --- | --- |
| DNS | 空白 | — | 立刻 | `AINA_DNS`、`AINA_BROWSER_DNS` |
| 时区 | 空白 | — | 下次启动才用新的 | `TZ` |

**只能在启动前决定**

| 环境变量 | 说明 | 为什么不能在画面改 |
| --- | --- | --- |
| `AINA_DATA` | 文件夹位置 | 设置就存在这个文件夹里，要先知道它在哪里 |
| `PORT`、`AINA_PORT` | 端口 | 容器对外的端口由 Docker 决定，程序改不到 |
| `PUID`、`PGID`、`UMASK` | 文件的所有者和权限 | 程序启动前就要换好，Aina、浏览器和终端要用一样的 |
| `AINA_MASTER_KEY_FILE`、`AINA_MASTER_KEY` | 主密钥 | 用来解开存起来的密码、密钥和其他机密，不能和它们放在一起 |
| `AINA_BROWSER_SOCKET`、`AINA_BROWSER_USERS`、`AINA_TERMINAL_SOCKET`、`AINA_TERMINAL_WORKSPACES`、`AINA_TERMINAL_RUNTIME`、`AINA_BACKEND_SOCKET`、`AINA_BACKEND_RUNTIME` | 服务之间的位置 | 容器之间共用，要在 compose 两边一起改 |
| `AINA_CHROMIUM` | Chromium 的位置 | 指定要运行哪个程序，能在画面改就等于能运行任何文件 |
| `AINA_BROWSER_ALLOW_PRIVATE`、`AINA_TERMINAL_ALLOW_PRIVATE`、`AINA_AUTOMATION_ALLOW_PRIVATE` | 测试用的例外地址 | 能连到服务器自己，只给测试。一般的内网地址在“内网和 DNS”开放 |

<!-- /settings:doc -->

Compose 另外用到三个：`COMPOSE_PROFILES` 选要启动哪些服务，`RENDER_NODE` 和 `RENDER_GID` 给显卡用，见[显卡加速](browser.md#显卡加速)。

要换对外的端口，Compose 改 `.env` 的 `AINA_PORT`，`docker run` 改 `-p` 左边的数字，不要改 `PORT`。直接用这个端口连接时，[网址](#从别的设备连接要列出网址)里的端口也要一起改。

### 文件的所有者

`PUID` 和 `PGID` 只要设一次。用 Compose 时写在 `.env`，Aina、浏览器、终端和它们之间的 socket 都照这个值；用 `docker run` 时加 `-e PUID=… -e PGID=…`，只有一个容器的 `aina-single` 也一样。

**查自己的编号：** 在主机上运行 `id 用户名`，`uid=` 后面是 `PUID`，`gid=` 后面是 `PGID`。

**换编号：** 改 `.env`，再运行 `docker compose up -d`。Aina 启动时会把 `/data` 改给新的所有者，不用自己改，也不用删除任何 volume。文件多时要几分钟，做到一半被中断的话，下次启动会接着做完。

**不能用的编号：** `0`（root），还有 19998 到 59999。后面这一段留给终端里的项目，每个项目是一个系统用户。Aina 用了其中一个，那个项目就能读到不属于它的东西，所以 Aina 会说明原因，然后不启动。

启动记录的前几行会写用哪个编号运行、`/data` 目前属于谁，以及有没有在改所有者：

```
aina：以用户 99、群组 100 运行（PUID、PGID），UMASK 是 022。
aina：/data 目前属于 1000:1000，里面有 1234 个文件或文件夹要改成 99:100，正在处理。文件多时要几分钟，请不要中断。
aina：所有者改好了。
```

改不了所有者时 Aina 不会启动，记录会写原因。通常是 `/data` 在网络磁盘（NFS、SMB）上，请改放本机磁盘。

**`UMASK` 不影响这些：** 数据库（`.db`，包括还原点）和 `master.key` 一律只有所有者读得到，终端里的命令一律用 `077`。

容器启动时是 root，只做一件事：让 `/data` 和 socket 属于 `PUID:PGID`，然后切换成那个用户运行服务器。服务器本身不用 root 运行，也没有任何系统权限，除了 `/data` 和内存里的 `/tmp` 都不能写。

`docker run --user 99:100`（或 Compose 的 `user:`）也能用，但那时 `PUID` 和 `PGID` 没有作用，容器不会改所有者，`/data` 必须已经能被这个用户写入。同时用浏览器或终端容器时请用 `PUID` 和 `PGID`，不要用 `user:`，不然 Aina 连不到它们。

### 放在反向代理后面

在“设置 → 网址和代理”加上用户实际输入的 HTTPS 网址，例如 `https://aina.example.com`，放第一个。反向代理要原样转送 `Host` 标头：Aina 用它判断请求是不是打到你设置的网址，不在列表里就回 403。Aina 不读 `X-Forwarded-Host`。Caddy 和 Traefik 默认就原样转送；nginx 要加 `proxy_set_header Host $http_host;`。登录 cookie 是否标成只走加密连接，看的是浏览器自己用的网址，不用另外送 `X-Forwarded-Proto`。

再填同一页的“反向代理”告诉 Aina 前面有谁，它才会从 `X-Forwarded-For` 获取用户的地址。填的时候，画面会显示这样设 Aina 看到你的地址是什么，和你设备的地址一样才是对的：

- 只有一层代理（Caddy、nginx、Traefik 直接接到 Aina）：填 `1`。
- 代理的地址固定：列出来，例如 `172.18.0.0/16` 或 `10.0.0.2,10.0.0.3`。Aina 从右往左跳过这些地址，取第一个不在列表里的。

代理必须自己覆写或附加 `X-Forwarded-For`，不能原样转送用户送来的值，否则用户可以假造地址。

**层数不要多填。** 多填一层，用户自己送的地址就会被当真，他可以一直换地址，躲过登录次数的限制。

没填却收到代理标头时，Aina 在记录印一次警告，并把地址当作不知道：设备列表不显示地址，登录次数只以账号和浏览器计，不以地址计。这时“一个地址对很多账号猜密码”的限制不会生效，其他保护照常。AI 伙伴的连接申请也分不出来源，全部共用一个额度，有人大量申请时别人会被挡住。用只读链接或 APP 公开链接进来的访客也共用一个额度，一个人就能让其他访客都要等。

### Cloudflare

网址经过 Cloudflare（代理或 Tunnel）时，AI 伙伴和其他程序的请求可能在到达 Aina 之前就被挡下。两种常见的样子：

- 403，写着 [error 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/)：[Browser Integrity Check](https://developers.cloudflare.com/waf/tools/browser-integrity-check/) 按请求的标头挡下的，例如 Python 默认的 User-Agent。
- 响应标头有 [`cf-mitigated: challenge`](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/)：Cloudflare 要对方做验证，程序做不到。

**1010：只对给程序用的路径关掉 Browser Integrity Check。** 在 Cloudflare 的 Rules [建一条 Configuration Rule](https://developers.cloudflare.com/rules/configuration-rules/create-dashboard/)（[免费方案可以建 10 条](https://developers.cloudflare.com/rules/configuration-rules/)），设置选 [Browser Integrity Check](https://developers.cloudflare.com/rules/configuration-rules/settings/) 关闭，条件填：

```text
http.host eq "aina.example.com" and (
  http.request.uri.path eq "/mcp"
  or http.request.uri.path eq "/connect.md"
  or starts_with(http.request.uri.path, "/.well-known/")
  or starts_with(http.request.uri.path, "/oauth/")
  or http.request.uri.path eq "/api/connect"
  or http.request.uri.path eq "/api/connect/token"
  or starts_with(http.request.uri.path, "/api/files/get/")
  or starts_with(http.request.uri.path, "/api/files/put/")
  or starts_with(http.request.uri.path, "/api/exports/get/")
  or starts_with(http.request.uri.path, "/api/avatars/put/")
  or starts_with(http.request.uri.path, "/git/")
  or starts_with(http.request.uri.path, "/hooks/")
)
```

`aina.example.com` 要换成你自己网址的主机名称。有好几个就都列，第一行改成 `http.host in {"aina.example.com" "aina.example.org"} and (`。

`/connect.md` 到 `/api/connect/token` 是连接用的。`/api/files/`、`/api/exports/` 和 `/api/avatars/put/` 的四个是 AI 伙伴用命令上传下载的网址，`/git/` 给 `git`，`/hooks/` 给别的服务调用，它们一样不是浏览器。用 SCIM 同步账号的，再加 `/scim/`。其他路径照旧。

放宽后少了什么：Cloudflare 不再因为标头可疑或没有 User-Agent 而挡下这些路径的请求，它们会直接到 Aina。Aina 自己的检查不变：`/mcp` 和 `/git/` 要 token，上传下载和 webhook 靠网址里的密钥，登记和申请连接本来就不用登录，其中登记不让服务器存任何东西，申请连接有次数限制（记得照上面填“反向代理”，不然所有来源共用一个额度）。这条规则只改这一个设置，你的 WAF 和速率限制照常。

**被要求验证（challenge）时**，看是哪一项挡的（Cloudflare 的 Security Events 查得到）：

- Browser Integrity Check 对没有或不标准的 User-Agent [也会要求验证](https://developers.cloudflare.com/waf/tools/browser-integrity-check/)。用上面同一条规则。
- [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/)（免费方案）[不能只对部分路径略过](https://developers.cloudflare.com/waf/feature-interoperability/)：Skip 规则没有用，Configuration Rule 的设置里也没有它。只能整个域名关掉（整个域名少了对简单自动程序的验证），或者 AI 伙伴的来源地址固定时，用 [IP Access 规则](https://developers.cloudflare.com/waf/tools/ip-access-rules/)放行那个地址。代价是那个地址的请求不限路径，都会略过你的自定义规则、速率限制和 WAF 受管规则，所以和别人共用的出口地址不要这样放。
- [Super Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/super-bot-fight-mode/)（Pro 以上）可以用自定义规则对上面那些路径略过，动作选 Skip，勾[“All Super Bot Fight Mode rules”](https://developers.cloudflare.com/waf/custom-rules/skip/options/)。走 Tunnel 的话，“Definitely Automated”要维持 Allow，不然 Tunnel 的连接可能被挡。
- [AI 爬虫和 Agent 的访问政策](https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/)设成挡下 Agent 时，文档只写了整个域名生效，没有看到按路径排除的方法。AI 伙伴被它挡住的话，把 Agent 改成允许。用 AI Crawl Control 挡爬虫的，那是一条 WAF 自定义规则，[可以加路径例外](https://developers.cloudflare.com/ai-crawl-control/configuration/ai-crawl-control-with-waf/)。
- Under Attack 模式可以用同样的 Configuration Rule [只对这些路径关掉](https://developers.cloudflare.com/waf/tools/security-level/)。

上面是照 2026-12 的官方文档写的，没有在实际的 Cloudflare 上试过。没有确认：`git` 和各家 webhook 送出的请求会不会被挡（列进来是因为它们本来就由程序调用）。

### APP 的网址

AI 伙伴写的 APP 就在 Aina 的网址下面的 `/app/<名称>/`，不用另外设置域名、DNS 或证书。反向代理要把 `/app/` 原样转送，也不要改掉 `Content-Security-Policy` 和 `Connection-Allowlist` 这两个响应标头：APP 靠它们和你的登录隔开。

反向代理也要能转送 WebSocket。Aina 的终端和浏览器实时画面、APP 开发中的实时更新都用它。Caddy 和 Traefik 默认就可以，nginx 要加 `proxy_http_version 1.1;`、`proxy_set_header Upgrade $http_upgrade;` 和 `proxy_set_header Connection "upgrade";`。没有转送时，开发中的 APP 打得开，但保存后要自己刷新。

请用新版的浏览器：Chrome、Edge，或 Safari 16.4 以上。其他浏览器没有测试过。

上线的 APP 一开始只有所有者和开发者打得开。要给项目成员或有链接的人看，由所有者在那个 APP 的“开放”打开。链接的随机码在网址里，会出现在反向代理的访问记录，记录不要给别人看。

### APP 连到外部网站

APP 默认只连得到 Aina。它声明要连的网站（例如地图瓦片），上线后就连得到，APP 读得到的数据和文件都能送到那些网站。项目所有者会在通知里看到添加了哪些，在 APP 的“详细信息 → 连接”可以关掉任何一个，之后的新版也不会再打开。

- 连接是打开 APP 的那台电脑或手机直接发出的，不经过服务器。对方看得到它的 IP 地址。
- 打开的人登录过那个网站时，APP 也可能用他的身份向它送出请求。
- AI 伙伴在它的浏览器里试 APP 时，也连得到同一批网站。那时连接由服务器发出，不带任何登录。
- 关掉后，新打开的画面马上连不到。已经开着的画面下一次读写数据时会重新加载；在那之前仍然连得到，要立刻停掉就关掉它。
- 有链接的访客默认连不到外部网站，开放链接时可以一个一个勾选。
- 反向代理如果自己加 `Content-Security-Policy`，APP 会连不出去。

### Unraid 和 NAS

- 把 `/data` 挂到 cache 或 pool 的直接路径，例如 `/mnt/cache/appdata/aina`，不要放在 `/mnt/user`。SQLite 在 `/mnt/user` 的 FUSE 文件系统上可能遇到文件锁定问题。
- 用 Compose 时，挂载路径写在 [`compose.override.yaml`](#自己的修改放在-composeoverrideyaml)。
- 在 Unraid 把 `PUID` 设 `99`，`PGID` 设 `100`（`nobody` 和 `users`）。其他 NAS 用 `id 用户名` 查，例如 Synology 的第一个用户通常是 `1026` 和 `100`。
- 文件夹要放在本机磁盘。网络磁盘（NFS、SMB）上的 SQLite 不可靠。
- 用 Unraid 的界面（Docker → Add Container）安装时，打开右上角的“Advanced View”，把下面这行贴到“Extra Parameters”。Privileged 维持关闭。

  ```
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777
  ```

  用含 Chromium 的 `aina-single` 时改贴这行。先把 repo 的 `deploy/browser-seccomp.json` 放到 `/mnt/user/appdata/aina-deploy/`，`seccomp=` 后面一定要是完整路径：

  ```
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777 --init --shm-size 1g --security-opt seccomp=/mnt/user/appdata/aina-deploy/browser-seccomp.json
  ```

  端口和 `/data` 的路径填在同一页的其他字段。`AINA_ORIGIN`、`AINA_LANGUAGE`、`PUID`、`PGID` 和 `UMASK` 用“Add another Path, Port, Variable, Label or Device”各加一个 Variable。

### 子进程的隔离

导入、导出、APP 构建、SQL 查询、公式计算、文档的 Markdown、换头像，以及图片缩略图和 HEIC，都要处理别人给的内容。Aina 在另外的进程里做这些事，那些进程在收到内容之前就先把自己锁起来，不能开文件、连网络或启动程序。

Aina 每次启动都会实际试一次。锁不住时，**这六项功能会停用，其他功能照常**，记录里有一行“已停用导入、导出……”和原因。用 `docker compose logs aina | grep -E '已停用导入|检查子进程'` 查看，没有东西就是正常。

| 记录写的原因 | 怎么修 |
|---|---|
| 主机的内核没有 seccomp | 内核要 3.17 以上，而且编入 `CONFIG_SECCOMP_FILTER`。用 `zgrep CONFIG_SECCOMP_FILTER /proc/config.gz` 查看。有些 Synology 机型没有，这种主机请把 Aina 装在虚拟机里 |
| 容器不准子进程加上自己的 seccomp 限制 | 拿掉 `compose.yaml` 里 `aina` 自定义的 `seccomp=` 设置，用 Docker 内置的 |
| 子进程关上之后还是做得到这些事，或做不出限制的列表 | 这是 Aina 的错误，请反馈，并附上那一行 |
| 检查子进程有没有关住时，子进程没有响应 | 多半是机器太忙或内存不够。下次有人用到时会再检查一次，一直出现就看主机的内存 |

不需要 `privileged`，也不需要多给任何权限。做法和限制在[决定 33](../../decisions/33-confined-children.md)。

### APP 的后端要的内核

APP 的后端在终端容器里运行，每个人的进程要互相隔开。Aina 启动时问内核有没有 Landlock，再选做法，不用设置。两种都要 `compose.yaml` 里给后端的那 18 行，从 0.1 升级的人要[自己加](#更新-composeyaml)：

- **有 Landlock**（Linux 5.13 以上而且有开）：用它列出后端可以碰的文件。
- **没有 Landlock**：把后端关在镜像里只有系统程序的文件夹。需要 Linux 5.9 以上。APP 的程序少几样功能，AI 伙伴的说明里有写。

两种挡的东西一样，差别在[决定 28](../../decisions/28-app-backend.md#核心沒有-landlock-時)。两种都不行时**只有后端不运行，其他功能照常**。在主机上运行：

```sh
perl -e '$r=syscall(444,0,0,1); print $r>0 ? "landlock OK, ABI $r\n" : "landlock NO: $!\n"'
```

它只问内核支持到哪一版，不改任何设置，amd64 和 arm64 都能用。

| 看到什么 | 怎么修 |
|---|---|
| `landlock OK, ABI` 加一个数字 | 不用做什么 |
| `landlock NO: Function not implemented` | 内核没有编进 Landlock。用 `uname -r` 看版本，5.9 以上就不用做什么。更旧的话更新主机的系统，或把 Aina 装在虚拟机里，里面用新的 Linux |
| `landlock NO: Operation not supported` | 内核有 Landlock，但开机时没有开。后端照样能运行，不用做什么。想改用 Landlock 的话，把 `landlock` 加进开机参数 `lsm=` 的列表，原本的条目都要留着，再重新开机。原本的条目用 `cat /sys/kernel/security/lsm` 看 |

看到别的错误时，后端不会运行：Aina 只在得到上面这两种回答时才用另一种做法。NAS 的内核常常比较旧，安装前先查。启动之后，管理员在“设置 → 终端”的“APP 的后端”看得到能不能运行和原因。其他人会看到什么，见[终端](terminal.md#app-的后端)。

后端和项目的终端命令共用终端容器的内存（`compose.yaml` 的 `mem_limit`，6 GB）。Aina 平均每 0.1 秒看一次用量，超过上限就结束，但挡不住一瞬间吃满。吃满时内核先砍后端，再砍命令，所以没做错事的 APP 也可能有一次请求失败，下一次就会重开。常常发生时，调高 `mem_limit`，或调低“APP 后端同时开几个进程”和“每个项目的内存”。

<a id="notifications"></a>

## 手机和电脑通知

所有项目里等你处理的事，侧边栏的“通知”页都列得出来，错误和最近的修改也在那里。

你不在电脑前时，有事等你，Aina 可以跳通知：有事等你批准、AI 伙伴需要帮忙、你的 AI 伙伴让 APP 上线了，或自动化失败了。点通知就到那个画面。通知只写是这四种的哪一种。

在“设置 → 通知”打开，每台要收通知的设备各开一次。“传一条试试看”可以确认送不送得到。

- **要有 HTTPS 的网址。** “设置 → 网址和代理”的列表里要有一个 HTTPS 网址，Aina 用它向推送服务说明是谁送的。也要从那个网址打开 Aina：用 HTTP 打开时，浏览器不给通知。
- **iPhone 和 iPad：**先用 Safari 的分享按钮把 Aina 加到主屏幕，再从主屏幕打开的 Aina 里打开通知。
- **服务器要能连到互联网。** 每一条通知由 Aina 用 HTTPS 直接送到浏览器厂商的推送服务（Apple、Google、Mozilla 或 Microsoft），不走 `HTTP_PROXY`。只服务局域网路的 NAS 要允许它对外连接。网络上的代理工具用自己的地址回答 DNS 时，在“设置 → 内网和 DNS”填真正的 DNS 服务器。
- **那些服务看得到什么：**通知内容有加密。他们看得到的是什么时候送、送到哪台设备，和你的 Aina 网址。

在某台设备退出登录后，它就不再收到通知。重新登录后要再开一次。别人用同一个浏览器登录时，你在那里的通知也会停掉。

## 升级

用发布好的镜像时，在放 `compose.yaml` 的文件夹：

```sh
docker compose pull && docker compose up -d
```

只会下载有变的层。只改程序的版本通常是几 MB，各种情况的数字在[决定 39](../../decisions/39-images.md)。用 `main` 时，`aina` 每个新版本都会重新创建容器，`browser` 和 `terminal` 只有自己的内容变了才会，没变的话里面开着的网页和正在跑的命令不受影响。改 `AINA_TAG`（换版本号或退回旧版）会让三个都重新创建。

`main` 每周一会用当周的 Debian 和 Alpine 软件包（包括 Chromium）重新发布，所以没有新版本时，每周跑一次上面那行就拿得到安全修补。版本号的标签（例如 `1.2.3`）发布后不再更新。

现在跑的是哪一版，看“设置 → 关于”：有版本和 commit。

[版本说明](https://github.com/gnehs/Aina/releases)提到 `compose.yaml` 有改时，要[更新 compose.yaml](#更新-composeyaml)，再跑上面那行。

### 更新 compose.yaml

没有改过这个文件的话，照安装的第 2 步重新取出来。自己维护一份时，只改版本说明提到的地方。

**从 0.1 升级到 0.2：给 APP 的后端 18 行暂存空间。** 没有这几行，APP 的后端不会运行，管理员在“设置 → 终端”的“APP 的后端”看得到原因，其他照常。不用终端服务的话不用加。

1. 找到 `terminal` 服务的 `tmpfs:`。原本的 `/tmp` 和 `/run` 两行留着。
2. 在同一个列表后面粘贴这 18 行，缩进和那两行对齐：

   ```yaml
   - /usr/aina:size=256m,mode=0711
   - /usr/aina/tmp/1/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/2/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/3/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/4/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/5/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/6/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/7/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/8/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/9/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/10/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/11/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/12/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/13/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/14/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/15/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/16/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/17/own:size=64m,nr_inodes=10k,mode=0700
   ```

3. 重新创建容器：

   ```sh
   docker compose up -d
   ```

4. 等一分钟，运行 `docker compose logs terminal | grep 'backend program'`。最后一行是 `backend program ready` 就好了。是 `not offered` 的话，后面写了原因。

这 18 行都是放在内存的暂存空间：1 个 256 MB，17 个 64 MB，用到才占，算在容器的 `mem_limit` 里。它们没有挂进主机的文件夹，也不用多给容器权限。改回 0.1 时可以留着。

**装的是 0.2 发布前的 `main`，而且加过 18 行 `/run/aina-backend` 开头的：** 那是旧的位置，只有它们的话后端不会运行。把那 18 行删掉，换成上面的 18 行，再做第 3 步和第 4 步。从 0.1 升级的人没有这些行，不用找。

### 从源代码升级

```sh
git pull
docker compose up -d --build
```

自己构建的镜像，系统软件包固定在 `Dockerfile` 开头的 `DEBIAN_SNAPSHOT` 和 `ALPINE_REFRESH` 两个日期。要拿比那更新的安全修补，构建时给今天的日期：

```sh
docker compose build --build-arg DEBIAN_SNAPSHOT=$(date -u +%Y%m%dT000000Z) --build-arg ALPINE_REFRESH=$(date -u +%F)
docker compose up -d
```

这样做之后，每次升级都用这两行。改回 `up -d --build` 会用回 `Dockerfile` 写的日期。

### 升级前记下目前的版本

用发布好的镜像时，升级前运行这行，它打印出可以退回来的标签，例如 `sha-0123456789ab-20261221`：

```sh
docker inspect -f 'sha-{{printf "%.12s" (index .Config.Labels "org.opencontainers.image.revision")}}-{{index .Config.Labels "io.github.aina.packages-date"}}' "$(docker compose ps -q aina)"
```

### 升级时数据库的变化和退回旧版

启动时，如果有还没应用的数据库升级（migration），服务器先用 `VACUUM INTO` 把要改的数据库复制一份，再应用。副本放在 `/data/pre-migration/<时间>-<名称>/`，名称是 `aina`，或 `<项目编号>-data`、`<项目编号>-log`。每个数据库保留最近 3 份。复制失败时不升级，服务器直接停下来报错。数据库里有这个版本不认得的升级，或已应用的升级文件被改过时，服务器会说明原因并拒绝启动，不会改动文件夹。

要退回旧版，把 `.env` 的 `AINA_TAG` 改成升级前记下的标签（从源代码构建时 `git checkout` 旧版），停止容器。新版本没有升级过数据库的话，直接启动旧版就好：`docker compose pull && docker compose up -d`。旧版拒绝启动、说有不认得的升级时，再把 `pre-migration/` 里对应的 `.db` 复制回原位置（先删掉原位置的 `-wal` 和 `-shm`），然后启动。**这样会失去升级之后写进那些数据库的所有数据。**

## 用 HTTP 的风险

Aina 本身不提供 HTTPS。只用 HTTP 连接时，内容、登录链接和登录 cookie 在网络上都是明文，同一个网络上的人看得到。HTTP 下 cookie 也不能标成只走加密连接。所以 HTTP 只适合你信任的局域网，或前面有 VPN、Tailscale 这类加密通道。

passkey 需要 HTTPS（`localhost` 例外），所以用 HTTP 连接时登录页只提供账号密码。密码在 HTTP 下同样以明文经过网络，这是 HTTP 本身的限制，不是密码登录造成的。

HTTP 下浏览器也不让网页读剪贴板，所以在电子表格和浏览器的右键菜单按“粘贴”，可能贴不到别的程序复制的内容。请改用 Ctrl+V 或 ⌘V，复制不受影响。AI 伙伴写的 APP 也用不到剪贴板和 `crypto.randomUUID` 这类只给 HTTPS 的功能。

账号菜单的“安装 Aina…”可以把 Aina 加到主屏幕，有自己的窗口。iPhone 和 iPad 用 HTTP 也可以；Android 用 HTTP 只能加成快捷方式，电脑上的 Chrome 和 Edge 用 HTTP 不会提供安装。

APP 上线后，“详细信息”标题“⋯”里的“加到主屏幕…”可以把那个 APP 单独加到主屏幕，有自己的图标和名称。用 HTTPS（或 `localhost`）开 Aina、浏览器是 Chrome 或 Edge 158 起时，里面有“安装到这个设备”，按了打开 APP，再按一次就装好，已经装了 Aina 也可以。没有这个按钮时，已经装了 Aina 的 Chrome 和 Edge 不会让你再装 APP，先移除 Aina，装好 APP，再把 Aina 装回来。

对外开放时，请放在有 HTTPS 的反向代理或隧道后面。

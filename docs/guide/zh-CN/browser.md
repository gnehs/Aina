[English](../browser.md) · [繁體中文](../zh-TW/browser.md) · [日本語](../ja/browser.md) · 简体中文

# 浏览器

AI 伙伴通过 MCP 操作真的 Chromium，你在项目的浏览器页面实时看、暂停、接手和批准。每个人在每个项目有自己的浏览器和登录状态，别人看不到画面，管理员也一样。AI 伙伴在它能写入的项目里就能用，也用得到你登录过的网站。不想给的话，在“设置 → AI 伙伴”关掉它的“用浏览器”。项目所有者也可以在“项目设置 → 成员与 AI 伙伴”让所有 AI 伙伴都不能用这个项目的浏览器。每个项目都有浏览器，从项目页打开。从浏览器还是树上一页的旧版升级时，AI 伙伴只能在原本看得到浏览器节点的项目用。它也能用你[密码管理器](agents.md#密码管理器)里的条目填表单。

> 容器已在 arm64 的 Ubuntu 24.04（Docker 29）上实际跑过，下面“检查”的 1–6 和 10 都通过。**显卡（7–9）只试过两张**：RTX 5060 Ti 能用，UHD 730 进不了沙箱，会改用 CPU。用显卡编码画面（8）在 5060 Ti 上编得出来，但第一版在 Mac 的 Chrome 上播不出来，修正后还没有在这张卡上重试。第一次启动请照“检查”做一遍。

## 常用网站和浏览记录

新标签页的搜索框下面有最多 8 个网站：自己加的排前面，其余是最近常去的。每个网站的菜单可以固定和移除。“浏览记录”按日期栏出你打开过的网页，可以搜索、删一条或全部清除。从新标签页、“⋮”或 ⌘Y（其他系统是 Ctrl+H）打开。打网址时，会从浏览记录和自己加的网站列出最多 6 个网页：按 Enter 还是去你打的字，要去建议的网页就用方向键选或直接按。

只记你在自己标签页打开的网页，AI 伙伴做的不记，最多 2,000 条、90 天。每个项目各有一份，只有你看得到。“清除浏览数据”会一起删掉。

<a id="pdf"></a>

## 把文档存成 PDF

PDF 也是浏览器服务做的。开着时，文档的“导出…”有 PDF 可选，AI 伙伴用 `export_node` 和 `save_export` 也拿得到。没开时不行这个选项，窗口里会说原因。每份 PDF 由另一个 Chromium 印，它的设置文件是空的，没有你登录过的网站，连不到任何网络，做完就关掉删除。“用浏览器”的开关不影响这件事，因为它不打开任何网站。

## 用 compose 启动

要 Docker 26 以上。浏览器是另一个容器，看得到的只有 `/data/users` 和一个 socket，看不到数据库和项目。

在 `.env` 加一行 `COMPOSE_PROFILES=browser`，再启动：

```sh
docker compose pull && docker compose up -d   # 用发布好的镜像
docker compose up -d --build                  # 从源代码构建
```

- `/data` 挂的是主机路径（例如 Unraid）时，在 [`compose.override.yaml`](install.md#自己的修改放在-composeoverrideyaml) 把 `browser` 的 `/profiles` 指到它的 `users` 文件夹，旧版 Docker 也适用。
- `deploy/browser-seccomp.json` 是 Docker 默认的列表，加上 Chromium 自己的沙箱要用的四个系统调用（`clone`、`unshare`、`setns`、`chroot`）。少了它 Chromium 不会启动，画面会说是沙箱的问题。不要改用 `seccomp=unconfined`、`privileged` 或 `--no-sandbox`，网页里的恶意程序就靠沙箱挡。
- 浏览器服务要知道哪些网址是 Aina 的，才挡得住。Aina 连上时会把现在的网址告诉它，在画面改过也会。在那之前没有 `AINA_ORIGIN`，或有一个网址读不懂时，不提供浏览器，启动记录会写 `not offered, no_address`。每个网址都要以 `http://` 或 `https://` 开头。
- 从 Aina 拿掉的网址，在浏览器服务重新启动之前还是连不到，因为它可能仍然通到 Aina。终端、自动化和密钥也一样，自动化和密钥看的是 `aina` 服务。
- 主机关掉了 user namespace 也会有同样的消息。Debian 系看 `sysctl kernel.unprivileged_userns_clone`，Ubuntu 看 `sysctl kernel.apparmor_restrict_unprivileged_userns`。
- Chromium 的安全更新：发布好的镜像每周一更新一次，跑[升级](install.md#升级)的命令就拿得到。自己构建时见同一节的 `--build-arg`。

## 从 aina-single 换过来

`aina-single` 是把 Aina 和 Chromium 装在一起的镜像，已经不再发布。旧的版本还在，但不会再更新，包括 Chromium 的安全修补。请改用 compose。数据会留着，还会多出 `aina-single` 没有的终端和 APP 后端：

1. 用 `docker stop aina && docker rm aina` 停掉并移除旧的容器。数据在挂到 `/data` 的 volume 或文件夹里，不在容器里。
2. 照[用发布好的镜像](install.md#用发布好的镜像)准备文件夹和 `.env`，先不要启动。`AINA_ORIGIN`、`PUID` 和 `PGID` 照旧，再加上 `COMPOSE_PROFILES=browser,terminal`。
3. 在同一个文件夹的 `compose.override.yaml` 告诉 compose 数据在哪里。原本用 `-v aina-data:/data` 的话：

   ```yaml
   volumes:
     aina-data:
       external: true
       name: aina-data
   ```

   原本挂的是主机上的文件夹时，照[自己的修改放在 compose.override.yaml](install.md#自己的修改放在-composeoverrideyaml) 写路径。
4. 运行 `docker compose pull && docker compose up -d`。

不需要浏览器的话，可以继续用 `docker run` 跑 `aina` 镜像，见[从源代码构建](install.md#从源代码构建)。

在开发机直接运行时，Aina 会找系统上的 Chromium 或 Playwright 装的那一份。这种跑法隔离比较弱：浏览器程序和 Aina 是同一个系统用户，只靠 Chromium 的沙箱隔开。找不到 Chromium 时 Aina 照常运作，浏览器页面和管理员设置会说明原因。

## 设置

在“设置 → 浏览器”改，范围和默认见[全部的设置](install.md#全部的设置)。

- 关掉浏览器会关闭正在开的，标签页留着，再打开时恢复。
- 调低内存上限不会关掉正在用的浏览器，等它下次启动才算。
- 一个浏览器的内存是所有标签页加起来的，一个 YouTube 标签页约 1 GB。全部浏览器加起来另外受 `browser` 服务的 `mem_limit`（8 GB）限制，那个只能改 `compose.yaml`。内存小的主机两个都调低。
- **DNS**（“设置 → 内网和 DNS”）：主机或路由器用 Surge、Clash 这类代理工具、把网站解析成 `198.18.x.x` 假地址时才需要，例如 `1.1.1.1`。Aina 会向它查真的地址，确认是公开网站才连。浏览器打开的网站名称会送到这个 DNS 服务器。没有设置时，这种网络上的网站一律打不开。终端用同一个。
- `AINA_BROWSER_ALLOW_PRIVATE`（`主机:端口`，用逗号分隔）不受内网地址列表的限制，连服务器自己和 Aina 都能开。只给测试用，所以不在画面上。

## 显卡加速

加速的是网页本身的绘制（Intel 另外包括视频解码）。传到你画面上的图像仍然由 Chromium 用 CPU 压成 JPEG，但显卡省下了绘制的 CPU。有没有显卡，Aina 每秒都最多传 60 张。CPU、网络或设备跟不上时会跳过一些画面，不会越来越慢，画面也会自动变轻。

在高分辨率屏幕上，滚动时传的是一般分辨率，画面才跟得上手。停下来就会变回清晰。

用 NVIDIA 而且用 HTTPS（或 `localhost`）打开 Aina 时，画面会再由显卡编成 H.264，流量少很多。用 HTTP 打开时浏览器不提供需要的解码功能，所以仍然传 JPEG。容器的 `NVIDIA_DRIVER_CAPABILITIES` 要有 `compute` 和 `video`，`compose.gpu-nvidia.yaml` 已经写好，自己写设置的要加上。编码或播放做不到时会自动改回 JPEG，记录里会有 `film:` 开头的一行：编不出来记在 `browser`，观看的设备播不出来记在 `aina`。

普通网页差别不大，滚动、动画或视频时才有感。**没有显卡加速时，网页没有 WebGL**（3D 和部分地图）：Linux 的 Chromium 用 CPU 画 WebGL 时，绘图进程进不了沙箱，所以关掉。NVIDIA 没有视频解码，因为 Linux 的 Chromium 解视频走 VA-API。

显卡找不到、没有用上或一直崩溃时，会自动改用 CPU，浏览器照常能用。不需要也不要加 `privileged`、`--disable-gpu-sandbox` 或整个 `/dev/dri`。

用发布好的镜像时（只有 amd64），不用下面启动的命令，把设置写进 `.env`，之后照常用 `docker compose pull && docker compose up -d`：

```sh
COMPOSE_PROFILES=browser
COMPOSE_FILE=compose.yaml:compose.gpu-intel.yaml
RENDER_GID=109
```

- `COMPOSE_PROFILES` 在 `.env` 只能有一行，终端也要时写 `browser,terminal`。
- `RENDER_GID` 换成 `stat -c %g /dev/dri/renderD128` 打印出的数字。NVIDIA 改用 `compose.gpu-nvidia.yaml`，不用这一行。
- 有 `compose.override.yaml` 时，一定要加在 `COMPOSE_FILE` 的最后面，见[这里](install.md#自己的修改放在-composeoverrideyaml)。

**Intel**

试过的 UHD 730 目前用不了：绘图进程进不了沙箱，Aina 会改用 CPU。原因看起来是 Intel 的 Mesa 驱动一加载就开后台线程。试过的设置都避不开。其他 Intel 显卡还没试过，但用的是同一套驱动。以后 Mesa 或 Chromium 更新了可以再试，照“检查”的 7 看结果。

1. 主机上要有 `/dev/dri/renderD128`。Unraid 没有的话，在 `/boot/config/modprobe.d/` 确认没有停用 `i915`，再重开。
2. 有两张卡时，确认哪一个是 Intel：`cat /sys/class/drm/renderD128/device/vendor`，`0x8086` 是 Intel，`0x10de` 是 NVIDIA。不是 128 就设 `RENDER_NODE=/dev/dri/renderD129`。
3. 启动：

   ```sh
   COMPOSE_PROFILES=browser RENDER_GID=$(stat -c %g /dev/dri/renderD128) \
     docker compose -f compose.yaml -f compose.gpu-intel.yaml up -d --build
   ```

**NVIDIA（例如 RTX 5060 Ti）**

1. 主机先装驱动和 NVIDIA Container Toolkit。Unraid 在 Apps 装“Nvidia-Driver”插件，两样都有。主机上 `nvidia-smi` 要看得到卡。
2. 启动：

   ```sh
   COMPOSE_PROFILES=browser \
     docker compose -f compose.yaml -f compose.gpu-nvidia.yaml up -d --build
   ```

两张都有时用 NVIDIA，“自动选”也会先选它。

## 检查

在主机上照顺序做，每一步都附上应该看到的结果。

1. `docker compose --profile browser ps`：`aina` 是 healthy，`browser` 是 running。
2. `docker compose logs browser`：有 `browser program ready: /usr/lib/chromium/chromium`。
3. `docker compose exec browser ls /data`：应该失败，因为这个容器里没有 `/data`。
4. 在 Aina 打开一个项目的浏览器，自己开 `https://example.com`，看得到画面。每个网站都说打不开时，先看容器有没有 DNS：`docker compose exec browser getent hosts example.com`。看到沙箱的消息就回头检查 seccomp 和 user namespace。
5. 开 `http://<NAS 的 IP>` 和 `http://169.254.169.254`：两个都要被拒绝。
6. 沙箱：开着一个网页时，在主机上运行下面两行。第一行要是 `0`。第二行的 `gpu-process` 和 `renderer` 都要是 `2`（Docker 一层，Chromium 自己一层），是 `1` 就代表那个进程没有进沙箱。

   ```sh
   docker compose top browser | grep -c -- '--no-sandbox\|--disable-gpu-sandbox'
   docker compose exec browser sh -c 'for p in /proc/[0-9]*; do t=$(tr "\0" " " <$p/cmdline | grep -oE "type=(gpu-process|rendere[r])"); [ -n "$t" ] && echo "$t $(grep Seccomp_filters $p/status)"; done'
   ```
7. 显卡（有设才做）：开一个网页，等 10 秒，`docker compose logs browser | grep graphics`。用上了会是 `using gpu`、`gpu_compositing enabled` 和卡的名称，这是 Chromium 自己报告的。是 `using cpu` 就看 `note`：`no_device` 是设备没挂进来，`not_used` 是驱动不通，`not_sandboxed` 是驱动能用但绘图进程进不了沙箱，`gpu_crashed` 是崩溃后退回 CPU。管理员设置里也看得到。
8. NVIDIA 编码画面：用 HTTPS 看着一个一直在动的网页，看满两分钟再到主机上运行 `nvidia-smi`，进程列表里要还有 `/opt/aina/h264`。刚打开就看不算数：改传 JPEG 以后，它闲置一分钟才会结束。`docker compose logs aina browser | grep film:` 也要没有东西。
9. Intel 视频解码：`docker compose exec browser vainfo --display drm --device /dev/dri/renderD128` 要列出 `VAEntrypointVLD`，而且第 7 步的 `video_decode` 是 `enabled`。
10. `docker compose stop browser`，再到主机 `ps aux | grep -c '[c]hromium'`：要是 `0`。

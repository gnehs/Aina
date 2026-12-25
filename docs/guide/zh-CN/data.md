[English](../data.md) · [繁體中文](../zh-TW/data.md) · [日本語](../ja/data.md) · 简体中文

# 数据和备份

## 数据在哪里

整个 `/data` 是唯一的数据卷。

要看自己的每个项目占了多少磁盘、占在哪里，打开“设置”的“存储空间”。管理员另外看得到其他人项目的大小（看不到内容）和磁盘剩余空间。那里不能删东西。

| 路径 | 内容 |
|---|---|
| `aina.db` | 账号、头像、登录、token、项目列表和权限，还有自动化（包括 webhook 收到的内容和对方的响应，最多留 30 天）和加密过的密码管理器字段 |
| `master.key` | 主密钥，见下面的“主密钥”。不要删 |
| `projects/<项目编号>/data.db` | 项目的树和内容 |
| `projects/<项目编号>/log.db` | 项目的修改记录 |
| `projects/<项目编号>/snapshots/` | 数据时光机的还原点 |
| `projects/<项目编号>/blobs/` | 文件库的文件本体，文件名是内容的哈希。还原点和旧版本会用到，不要自己删。删除文件目前不会空出空间 |
| `projects/<项目编号>/app.git/` | 项目里所有 APP 的代码，一个 git repo |
| `projects/<项目编号>/app-builds/` | 建好的 APP，每一版一个文件夹 |
| `projects/<项目编号>/uploads/` | 上传到一半的文件。24 小时没有动静就自动删除 |
| `packages/` | APP 用到的 npm 软件包，原样存着的压缩文件。所有项目共用，最多 2 GB，最久没用的先删。删掉只是下次重新下载，不用备份 |
| `users/<账号编号>/browser/<项目编号>/` | 那个人在那个项目的浏览器：登录状态、标签页列表、网站图标、各网站的缩放和下载中的文件。拿到它就等于拿到那些网站的登录，备份要收好。不在还原点里。删掉只会让浏览器变回全新的 |
| `workspaces/<项目编号>/` | 项目在终端里的工作文件夹。所有者是那个项目自己的系统用户（编号 20000 到 39999），不要改。不在还原点里。封存项目后会留着，删除项目时才一起删。终端没开时先留着，开了会补删 |
| `pre-migration/` | 升级前自动复制的数据库，见[升级](install.md#升级) |
| `*.db-wal`、`*.db-shm` | SQLite 的临时文件，只在服务器运行中出现。正常关闭时服务器把内容写回 `.db` 并删掉它们。它们和 `.db` 是一组，不要单独删除 |

所有者可以在项目设置的“一般”按“删除项目…”删除已封存的项目。上面每个文件夹里属于它的东西都会删掉，连同它的自动化、密码管理器和还原点，救不回来。升级前复制的 `aina.db`（最近 3 份）和你自己做的备份不会动。

### 主密钥

Aina 替你保管的账号密码、密钥和其他机密会先用主密钥加密，再存进 `aina.db`。主密钥在 `/data/master.key`，第一次启动自动生成，只有运行服务器的用户能读。

- **弄丢就解不开。** 账号和项目内容不受影响，但存起来的密码、密钥和其他机密都要重新填。服务器会照常启动，并在记录列出要重填的设置。
- **不小心删掉时，先停止服务器，把备份的 `master.key` 放回去再启动。** 找不到文件时服务器会生成一把新的，之后填的内容就用新的加密。
- **拿到整份 `/data` 备份的人也拿到主密钥。** 不要这样的话，用 `AINA_MASTER_KEY_FILE` 或 `AINA_MASTER_KEY` 从别处提供，并自己留一份。请在第一次启动前设好；已经在用的话，把 `master.key` 的内容原样搬过去。
- 主密钥挡的是只拿到 `aina.db` 的人。能读整个 `/data` 的人，它挡不住。

## 备份

Aina 不做备份功能，没有 `aina backup` 命令。备份靠你自己，或靠 RAID 之类的底层做法。有三件事要知道：

- **要先停止容器再复制。** 服务器运行时，数据库的一部分内容还在 `-wal` 临时文件里，其他程序复制出来的 `.db` 和 `-wal` 可能不是同一个时间点，还原后数据库会坏掉。停止容器时服务器会等进行中的请求结束（最多 6 秒），把每个 `-wal` 的内容写回 `.db`，再关闭数据库，所以正常关闭后文件夹里没有 `-wal` 和 `-shm`，只复制 `.db` 就完整。如果停止后还看到 `-wal`，表示服务器不是正常关闭（被强制结束、断电、死机），这时 `-wal` 里可能有还没写回的数据，要和同名的 `.db` 一起复制，不要删掉。
- **还原点和原始数据在同一块硬盘。** 硬盘坏了，两者一起没有。还原点不是备份，要把 `/data` 复制到别块硬盘或别台机器。
- **主密钥要一起备份。** 复制整个 `/data` 就包含了。用环境变量给的话，要另外留一份。

备份，数据卷是 Docker 的具名卷时：

```sh
docker compose stop aina
docker run --rm -v aina_aina-data:/data:ro -v "$(pwd)":/backup alpine \
  tar czf /backup/aina-backup.tar.gz -C /data .
docker compose start aina
```

具名卷的实际名称用 `docker volume ls` 查，Compose 默认是 `<文件夹名称>_aina-data`。如果 `/data` 挂的是主机路径，停止容器后直接 `tar czf aina-backup.tar.gz -C /mnt/cache/appdata/aina .` 就行。

还原：

1. 停止并移除旧容器：`docker compose down`。不要加 `-v`。
2. 准备一个空的文件夹或新的卷。旧文件夹先改名留着。
3. 把备份解开到那里：

   ```sh
   docker volume create aina-restored
   docker run --rm -v aina-restored:/data -v "$(pwd)":/backup:ro alpine \
     tar xzf /backup/aina-backup.tar.gz -C /data
   ```

4. 在 [`compose.override.yaml`](install.md#自己的修改放在-composeoverrideyaml) 让 `aina` 的 `/data`（和 `browser`、`terminal` 的两个文件夹）指向这个卷或文件夹，再 `docker compose up -d`。所有者不对时，容器启动会按 `PUID` 和 `PGID` 自动修正，项目的工作文件夹由终端修正。
5. 用 `login-link` 登录，确认项目都在。

English · [繁體中文](zh-TW/install.md) · [日本語](ja/install.md) · [简体中文](zh-CN/install.md)

<a id="安裝和設定"></a>

# Installation and settings

<a id="用-docker-啟動"></a>

## Start with Docker

You need Docker and Docker Compose. The browser and terminal containers need Docker 26 or later. To run the backends of apps that agents write, the host’s kernel has to meet some conditions too, so [check it first](#the-kernel-app-backends-need). There are two ways to install: use the published images (the next section, and the way to go for an amd64 NAS), or [build from source](#build-from-source).

<a id="用發佈好的映像"></a>

### Use the published images

On every push to `main` and every `v*` tag, GitHub Actions pushes images to `ghcr.io/gnehs/`. They’re amd64 only for now. You don’t need the source code on your machine.

**On an ARM machine, go straight to [Build from source](#build-from-source).** That’s your machine if `uname -m` prints `aarch64` or `arm64`, as on Macs with Apple silicon and on a Raspberry Pi. Step 2 succeeds on these machines too, and only `docker compose pull` in step 4 fails. Compose then suggests running `docker compose build aina`, but there’s no source code in this folder, so that can’t work.

1. Create a folder:

   ```sh
   mkdir aina
   cd aina
   ```

2. In that folder, take `compose.yaml` and the files it needs out of an image:

   ```sh
   docker create --pull always --name aina-deploy ghcr.io/gnehs/aina-deploy:main -
   docker cp aina-deploy:/aina/. .
   docker rm aina-deploy
   ```

   You don’t have to sign in. If the first line answers `denied` or `unauthorized`, that image isn’t public and you do. On GitHub, go to “Settings → Developer settings → Personal access tokens → Tokens (classic)” and create a token with only `read:packages` checked (fine-grained tokens don’t work with ghcr.io). Then run the line below, and paste the token when it asks for a password. Docker remembers it in `~/.docker/config.json`.

   ```sh
   docker login ghcr.io -u YOUR_GITHUB_USERNAME
   ```

3. In the same folder, create `.env`:

   ```sh
   AINA_REGISTRY=ghcr.io/gnehs/
   AINA_TAG=main
   AINA_ORIGIN=http://192.168.1.10:3000
   AINA_LANGUAGE=en
   # AINA_PORT=3000
   PUID=1000
   PGID=1000
   # COMPOSE_PROFILES=browser,terminal
   ```

   Replace `192.168.1.10:3000` with the address you’ll open Aina at in your browser. For `PUID` and `PGID`, see [Who owns the files](#who-owns-the-files). `AINA_TAG` can be `main`, a version number (such as `1.2.3`) or a single build that starts with `sha-`. Use the same tag in step 2. `AINA_LANGUAGE` is the language of the logs and server commands, and the default for everyone. Write it down before the first start. See [Languages](#languages).

   To use another port, such as 8080, change `# AINA_PORT=3000` to `AINA_PORT=8080`, and change the port in `AINA_ORIGIN` to 8080 too (behind a reverse proxy, they don’t have to match). If you change only `AINA_ORIGIN`, the container still listens on 3000 and that address doesn’t open.
4. Start it:

   ```sh
   docker compose pull && docker compose up -d
   ```

5. Read the logs with `docker compose logs aina`. They have a link for creating the first admin. Continue with steps 3 and 4 of [Build from source](#build-from-source) to create your account and set up a way to sign in.

<a id="自己的修改放在-composeoverrideyaml"></a>

### Keep your changes in compose.override.yaml

`compose.yaml` is overwritten when you take the files out again, so don’t edit it. Put your own changes in `compose.override.yaml` in the same folder, and Compose merges them automatically. For example, to keep the data at a path on the host:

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

If `COMPOSE_FILE` is set in `.env` (graphics acceleration needs it), Compose **reads only the files listed there**, and no longer picks up `compose.override.yaml` by itself. Add it at the very end:

```sh
COMPOSE_FILE=compose.yaml:compose.gpu-intel.yaml:compose.override.yaml
```

If you leave it out, the Aina in the example above starts with an empty named volume, and it looks as if all your data is gone. Stop it, add the file and run `docker compose up -d`, and everything is back.

<a id="從原始碼建置"></a>

### Build from source

1. Get the source code, create `.env` in the root of the repo (next to `compose.yaml`), then start it. If you already have a `.env`, the commands below don’t touch it. To change it, edit the file directly:

   ```sh
   git clone https://github.com/gnehs/Aina.git aina
   cd aina
   [ -e .env ] || cat > .env <<END
   AINA_ORIGIN=http://192.168.1.10:3000
   AINA_LANGUAGE=en
   # AINA_PORT=3000
   PUID=$(id -u)
   PGID=$(id -g)
   END
   docker compose up -d --build
   ```

   Replace `192.168.1.10:3000` with the address you’ll open Aina at in your browser. `PUID` and `PGID` own the files in `/data`, and the commands above fill in your own. If you’re root, change them to another account. See “Who owns the files” below. `AINA_LANGUAGE` is the language of the logs and server commands, and the default for everyone. Write it down before the first start. See [Languages](#languages). The first build takes a few minutes.

   To use another port, such as 8080, change `# AINA_PORT=3000` to `AINA_PORT=8080`, and change the port in `AINA_ORIGIN` to 8080 too (behind a reverse proxy, they don’t have to match). If you change only `AINA_ORIGIN`, the container still listens on 3000 and that address doesn’t open.

   Always put `AINA_ORIGIN`, `AINA_PORT`, `AINA_LANGUAGE`, `PUID`, `PGID`, `UMASK` and `COMPOSE_PROFILES` in `.env`, and don’t change them for a single service in `compose.yaml`. Several containers need these values. If you change only one, the browser and the terminal may not be offered or may not be able to open files. All other settings can be changed on screen once Aina is installed. See “Settings” below.
2. Wait until the container is healthy, then read the logs:

   ```sh
   docker compose ps
   docker compose logs aina
   ```

3. There’s a line in the logs that says “There are no accounts yet”, with a link below it for creating the first admin. Open it in your browser, enter a username and a display name, and submit. You’re signed in. The time zone is taken from your browser, and you can change it later under “Settings → Profile”. The link works once, within 15 minutes. If it has expired, restart the container (`docker compose restart aina`) and the logs show a new one. Once there’s an admin, the logs no longer show this link.
4. Go to “Settings → Sign-in methods” and set a password or add a passkey. A new account has neither, and if you sign out without one, the only way back is the sign-in link in the next step. Passkeys work only at HTTPS addresses and on `localhost`. If you open Aina over HTTP at an IP on your local network, set a password.
5. If you have no password or passkey to use, create a one-time sign-in link on the host:

   ```sh
   docker compose exec aina bun server/src/cli.ts login-link <username>
   ```

   The command prints a link that works once, within 15 minutes. After that, your browser stays signed in until it’s been unused for 30 days, or until 180 days after sign-in.

Without Compose, use `docker run`:

```sh
docker build -t aina .
docker run -d --name aina --restart unless-stopped --stop-timeout 20 \
  -p 3000:3000 -e AINA_ORIGIN=http://192.168.1.10:3000 -e AINA_LANGUAGE=en \
  -e PUID=1000 -e PGID=1000 -v aina-data:/data \
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID \
  --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777 \
  aina
```

The two lines from `--read-only` to `--tmpfs` restrict the container in the same way as the `aina` service in `compose.yaml`. Don’t leave them out: the container can then write only to `/data` and to `/tmp`, which is in memory, and the server can’t get any system privileges. If one of the `--cap-add` options is missing, the container may not be able to change the owner of files or switch users. It then exits right at the start, and the log says why.

<a id="從別的裝置連線要列出網址"></a>

### Connecting from other devices

Aina responds only to the addresses listed under “Settings → Address and proxy”. Before the first start there’s no screen to list them on, so give it one with `AINA_ORIGIN` and add others on screen later. Without any, Aina responds only to this machine’s own names: `http://localhost:<port>`, `http://127.0.0.1:<port>` and `http://[::1]:<port>`, where the port is the one the server actually listens on. Every request to an IP on your local network, a hostname or a domain that isn’t listed gets a 403, even if it only reads, and the response says what to set. The startup log also has a line that says where you can connect from.

This is to block DNS rebinding: someone else’s website can make its own domain resolve to your machine, and your browser would then read and write with your Aina sign-in cookie. Aina recognizes only the addresses you set, so such requests are always refused.

If you open Aina at an IP on your local network, set this for the first start:

```sh
# .env
AINA_ORIGIN=http://192.168.1.10:3000
```

Then run `docker compose up -d`.

If you use several addresses, enter one per line on screen. The first one appears in shared links and messages, where people who aren’t signed in can see it too, so make it the public one and not an internal address. When you change the list, it has to include the address you’re using right now, or it can’t be saved.

If you use Docker with a published port other than 3000 (such as `-p 8080:3000`), the server in the container doesn’t know the published port. Set `AINA_ORIGIN=http://localhost:8080` even if you only open `http://localhost:8080` on the same machine. With Compose, `AINA_ORIGIN` is `http://localhost:<AINA_PORT>` if you don’t set it.

`/healthz` doesn’t check the address, so Docker’s health check and monitoring tools can use any address.

<a id="設定"></a>

## Settings

Admins change these in the “Server” group of “Settings”, one page per topic. Changes apply right away, without a restart. Where they don’t, the setting says so. “Settings → Logs and other” shows who changed what.

**What’s saved on screen comes first. Environment variables only count until a setting is changed there.** So the environment variables you already have still work. Once you change a setting on screen, its variable is ignored, and when you reset the setting, the variable counts again. Secrets are stored encrypted. The screen only says “Set”. You can replace them, but not read them.

<a id="改壞了怎麼救"></a>

### When a setting locks you out

If the page doesn’t open or you can’t sign in, run a command on the server. This also works while the server is running, and takes effect within a second:

```sh
bun run --cwd server settings                      # list every setting, its value and where it comes from
bun run --cwd server settings reset origins        # reset one to the environment variable or default
bun run --cwd server settings reset sso            # reset all of SSO
bun run --cwd server settings reset all            # reset everything
bun run --cwd server settings set origins http://192.168.1.10:3000
```

With Docker, write `docker compose exec aina bun server/src/cli.ts settings reset origins`. You can’t enter secrets with `set`, because the command would stay in the shell’s history. Enter them on screen.

If a saved value is broken, the server still starts, uses the last value that worked, and says so in the log and on screen.

### Languages

The interface comes in 繁體中文, English, 日本語 and 简体中文.

- **Everyone picks their own**, under “Language” in “Settings → Profile”. Until they do, Aina follows their browser.
- **The server’s default language** is set by an admin, under “Default language” in “Settings → General”. It’s for people who haven’t picked a language and whose browser asks for one Aina doesn’t have. It’s also the language of the logs and server commands, and of the instructions agents read when their user hasn’t picked one.
- **Before the first start**, set it with `AINA_LANGUAGE` in `.env` (`zh-TW`, `en`, `ja` or `zh-CN`), so that the logs and the link for creating the admin are in that language. If it isn’t set, Aina looks at `LC_ALL` and `LANG`, and without those uses Traditional Chinese. With Compose, only `AINA_LANGUAGE` is passed on to the containers.
- The first few lines a container logs, about `PUID` and who owns the files, always follow the environment variables, not what’s set on screen.
- The language doesn’t affect what’s in apps, and it doesn’t change anything already written.

<a id="全部的設定"></a>

### All settings

This table has every environment variable the server knows. Those that more than one container needs (`AINA_ORIGIN`, `AINA_PORT`, `AINA_LANGUAGE`, `PUID`, `PGID`, `UMASK`) go in `.env`, and the others go under the matching service in `compose.yaml`. Aina passes on what you change on screen, so you don’t have to change Compose as well.

<!-- settings:doc -->

**General**

| Setting | Default | Range | When it applies | Environment variable |
| --- | --- | --- | --- | --- |
| Default language | 繁體中文 | 繁體中文, English, 日本語, 简体中文 | Right away | `AINA_LANGUAGE`, `LC_ALL`, `LANG` |

**Sign-in and SSO**

| Setting | Default | Range | When it applies | Environment variable |
| --- | --- | --- | --- | --- |
| Identity provider URL | Empty | — | Right away | `AINA_OIDC_ISSUER` |
| Client ID | Empty | — | Right away | `AINA_OIDC_CLIENT_ID` |
| Client secret | Empty | — | Right away | `AINA_OIDC_CLIENT_SECRET`, `AINA_OIDC_CLIENT_SECRET_FILE` |
| Name on the button | SSO | — | Right away | `AINA_OIDC_NAME` |
| Group that can join on its own | Empty | — | Right away | `AINA_OIDC_GROUP` |
| Admin group | Empty | — | Right away | `AINA_OIDC_ADMIN_GROUP` |

**Address and proxy**

| Setting | Default | Range | When it applies | Environment variable |
| --- | --- | --- | --- | --- |
| Addresses | Empty | — | Right away | `AINA_ORIGIN` |
| Reverse proxy | Empty | — | Right away | `AINA_TRUSTED_PROXIES` |

**Files**

| Setting | Default | Range | When it applies | Environment variable |
| --- | --- | --- | --- | --- |
| Size of one file | 2048 | 1–1048576 MB | Right away | `AINA_MAX_FILE_MB` |
| Total file size per project | 51200 | 1–104857600 MB | Right away | `AINA_MAX_PROJECT_FILES_MB` |
| Picture cache limit | 2048 | 1–104857600 MB | Right away | `AINA_PICTURES_CACHE_MB` |
| Built-in maps | On | On, Off | Right away | `AINA_MAPS` |
| Map cache limit | 5120 | 1–104857600 MB | Right away | `AINA_MAPS_CACHE_MB` |

**Browser**

| Setting | Default | Range | When it applies | Environment variable |
| --- | --- | --- | --- | --- |
| Offer the browser | On | On, Off | Right away | `AINA_BROWSER` |
| Browsers open at once | 4 | 1–50 browsers | Applies only to ones opened later | `AINA_BROWSER_MAX` |
| Browsers open at once per person | 2 | 1–50 browsers | Applies only to ones opened later | `AINA_BROWSER_MAX_PER_PERSON` |
| Memory of one browser | 4096 | 512–65536 MB | When lowered, ones in use stay as they are | `AINA_BROWSER_MEMORY_MB` |
| Close when idle for | 10 | 1–1440 minutes | Right away | `AINA_BROWSER_IDLE_MINUTES` |
| Render pages with the graphics card | Off | Off, Automatic, Intel, NVIDIA | Applies from the next start | `AINA_BROWSER_GPU` |

**Terminal**

| Setting | Default | Range | When it applies | Environment variable |
| --- | --- | --- | --- | --- |
| Offer the terminal | On | On, Off | Right away | `AINA_TERMINAL` |
| Commands at once | 4 | 1–50 commands | Applies only to ones opened later | `AINA_TERMINAL_COMMANDS` |
| Usual time for a command | 10 | 1–1440 minutes | Applies only to ones opened later | `AINA_TERMINAL_MINUTES` |
| Longest time for a command | 60 | 1–1440 minutes | Applies only to ones opened later | `AINA_TERMINAL_MAX_MINUTES` |
| Memory per project | 2048 | 128–262144 MB | When lowered, ones in use stay as they are | `AINA_TERMINAL_MEMORY_MB` |
| Working folder per project | 10240 | 100–10485760 MB | When lowered, ones in use stay as they are | `AINA_TERMINAL_DISK_MB` |
| Stop when idle for | 30 | 1–1440 minutes | Right away | `AINA_TERMINAL_IDLE_MINUTES` |
| Processes per project | 200 | 20–10000 processes | When lowered, ones in use stay as they are | `AINA_TERMINAL_PROCESSES` |
| Disk space to keep free | 1024 | 100–1048576 MB | Right away | `AINA_TERMINAL_MIN_FREE_MB` |
| Run app backends | On | On, Off | Right away | `AINA_APP_BACKEND` |
| Memory of one app backend process | 512 | 320–4096 MB | Applies only to ones opened later | `AINA_APP_BACKEND_MEMORY_MB` |
| App backend processes at once | 16 | 1–16 processes | Right away | `AINA_APP_BACKEND_TOTAL` |
| Processes per app | 8 | 1–16 processes | Right away | `AINA_APP_BACKEND_PER_APP` |
| Requests at once per backend process | 20 | 1–200 requests | Right away | `AINA_APP_BACKEND_REQUESTS` |
| Longest wait in line for an app backend | 10 | 1–30 seconds | Right away | `AINA_APP_BACKEND_QUEUE_SECONDS` |
| Time for an app backend to start responding | 30 | 1–300 seconds | Applies only to ones opened later | `AINA_APP_BACKEND_ANSWER_SECONDS` |
| Longest time for one app backend response | 5 | 1–60 minutes | Applies only to ones opened later | `AINA_APP_BACKEND_STREAM_MINUTES` |
| Longest time for work after a response (waitUntil) | 30 | 1–300 seconds | Applies only to ones opened later | `AINA_APP_BACKEND_AFTER_SECONDS` |
| Longest time for one scheduled app run | 5 | 1–60 minutes | Applies only to ones opened later | `AINA_APP_BACKEND_SCHEDULED_MINUTES` |
| Total CPU time of one backend process | 60 | 2–3600 seconds | Applies only to ones opened later | `AINA_APP_BACKEND_CPU_SECONDS` |
| Processes and threads in one backend process | 64 | 32–1000 processes | Applies only to ones opened later | `AINA_APP_BACKEND_THREADS` |

**Internal network and DNS**

| Setting | Default | Range | When it applies | Environment variable |
| --- | --- | --- | --- | --- |
| DNS | Empty | — | Right away | `AINA_DNS`, `AINA_BROWSER_DNS` |
| Time zone | Empty | — | Applies from the next start | `TZ` |

**Set only before startup**

| Environment variable | What it is | Why it can’t be changed on screen |
| --- | --- | --- |
| `AINA_DATA` | Location of the data folder | Settings are stored in this folder, so its location has to be known first |
| `PORT`, `AINA_PORT` | Ports | Docker decides which ports the container publishes, and the program can’t change that |
| `PUID`, `PGID`, `UMASK` | Owner and permissions of files | They have to be set before the program starts, and be the same for Aina, the browser and the terminal |
| `AINA_MASTER_KEY_FILE`, `AINA_MASTER_KEY` | Master key | It decrypts stored passwords, keys and secrets, so it can’t be kept with them |
| `AINA_BROWSER_SOCKET`, `AINA_BROWSER_USERS`, `AINA_TERMINAL_SOCKET`, `AINA_TERMINAL_WORKSPACES`, `AINA_TERMINAL_RUNTIME`, `AINA_BACKEND_SOCKET`, `AINA_BACKEND_RUNTIME` | Locations shared between services | Containers share them, so both sides have to be changed together in compose |
| `AINA_CHROMIUM` | Location of Chromium | It says which program to run. Being able to change it on screen would mean being able to run any file |
| `AINA_BROWSER_ALLOW_PRIVATE`, `AINA_TERMINAL_ALLOW_PRIVATE`, `AINA_AUTOMATION_ALLOW_PRIVATE` | Exception addresses for tests | They can reach the server itself, so they’re only for tests. Allow regular internal addresses under “Internal network and DNS” |

<!-- /settings:doc -->

Compose uses three more: `COMPOSE_PROFILES` chooses which services to start, and `RENDER_NODE` and `RENDER_GID` are for the graphics card. See [Graphics acceleration](browser.md#graphics-acceleration).

To change the published port, change `AINA_PORT` in `.env` with Compose, or the number to the left in `-p` with `docker run`. Don’t change `PORT`. If you connect to this port directly, change the port in [the address](#connecting-from-other-devices) too.

<a id="檔案的擁有者"></a>

### Who owns the files

You set `PUID` and `PGID` only once. With Compose, put them in `.env`, and Aina, the browser, the terminal and the sockets between them all follow. With `docker run`, add `-e PUID=… -e PGID=…`. The single-container `aina-single` works the same way.

**To find your own numbers**, run `id <username>` on the host. `PUID` is the number after `uid=`, and `PGID` is the one after `gid=`.

**To change them**, edit `.env` and run `docker compose up -d`. When Aina starts, it gives `/data` to the new owner. You don’t have to do that yourself or delete any volume. With many files this takes a few minutes. If it’s interrupted halfway, it continues at the next start.

**Numbers you can’t use:** `0` (root), and 19998 to 59999. The second range is for the projects in the terminal, where each project is a system user. If Aina used one of these numbers, that project could read things that don’t belong to it. So Aina explains why and doesn’t start.

The first lines of the startup log say which numbers Aina runs as, who owns `/data` now, and whether the owner is being changed:

```
aina: Running as user 99 and group 100 (PUID, PGID). UMASK is 022.
aina: /data belongs to 1000:1000 now, and 1234 files or folders in it have to go to 99:100. Changing them. With many files this takes a few minutes, so please don’t interrupt it.
aina: The owner is changed.
```

If Aina can’t change the owner, it doesn’t start, and the log says why. Usually `/data` is on a network drive (NFS, SMB). Move it to a local disk.

**`UMASK` doesn’t affect these:** databases (`.db`, including restore points) and `master.key` can only ever be read by their owner, and commands in the terminal always use `077`.

The container starts as root for one purpose: to give `/data` and the sockets to `PUID:PGID`. It then becomes that user and runs the server. The server itself doesn’t run as root, has no system privileges, and can write only to `/data` and to `/tmp`, which is in memory.

`docker run --user 99:100` (or `user:` in Compose) works too, but then `PUID` and `PGID` have no effect, the container doesn’t change the owner, and this user must already be able to write to `/data`. If you also use the browser or terminal container, use `PUID` and `PGID` instead of `user:`. Otherwise Aina can’t connect to them.

<a id="放在反向代理後面"></a>

### Behind a reverse proxy

Under “Settings → Address and proxy”, add the HTTPS address people actually type, such as `https://aina.example.com`, and put it first. The reverse proxy has to pass on the `Host` header unchanged. Aina uses it to tell whether a request is for one of your addresses, and answers with 403 if it isn’t on the list. Aina doesn’t read `X-Forwarded-Host`. Caddy and Traefik pass on `Host` by default. For nginx, add `proxy_set_header Host $http_host;`. Whether the sign-in cookie is marked for encrypted connections only depends on the address the browser itself uses, so you don’t have to send `X-Forwarded-Proto`.

Then fill in “Reverse proxy” on the same page to tell Aina what’s in front of it. Only then does it take people’s addresses from `X-Forwarded-For`. While you’re entering it, the page shows which address Aina would see for you. It’s right when that’s the address of your own device:

- If there’s one proxy (Caddy, nginx or Traefik directly in front of Aina), enter `1`.
- If your proxies have fixed addresses, list them, such as `172.18.0.0/16` or `10.0.0.2,10.0.0.3`. Aina skips these from right to left and takes the first address that isn’t on the list.

The proxy has to overwrite `X-Forwarded-For` or append to it. It can’t just pass on the value the client sent, or people could fake their address.

**Don’t enter too many proxies.** With one too many, Aina believes the address a client sends, and someone could keep changing it to get around the limit on sign-in attempts.

If proxy headers arrive while this isn’t filled in, Aina logs one warning and treats the address as unknown. The list of devices doesn’t show addresses, and sign-in attempts are counted by account and browser only, not by address. The limit on “one address guessing passwords for many accounts” then doesn’t work. All other protection does. Connection requests from agents can’t be told apart by origin either and share one allowance, so if someone sends a lot of them, others are blocked. Visitors who come in with a view link or a public app link also share one allowance, so a single person can make all other visitors wait.

### Cloudflare

If your address goes through Cloudflare (proxied or by Tunnel), requests from agents and other programs may be blocked before they reach Aina. This usually looks like one of these:

- A 403 that says [error 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/): [Browser Integrity Check](https://developers.cloudflare.com/waf/tools/browser-integrity-check/) blocked the request because of its headers, such as Python’s default User-Agent.
- A response with the header [`cf-mitigated: challenge`](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/): Cloudflare wants the client to pass a challenge, which a program can’t.

**For 1010, turn off Browser Integrity Check only for the paths that programs use.** In Cloudflare’s Rules, [create a Configuration Rule](https://developers.cloudflare.com/rules/configuration-rules/create-dashboard/) ([the free plan allows 10](https://developers.cloudflare.com/rules/configuration-rules/)). As the setting, turn off [Browser Integrity Check](https://developers.cloudflare.com/rules/configuration-rules/settings/), and as the condition, enter:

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

Replace `aina.example.com` with the hostname of your own address. If you have several, list them all and change the first line to `http.host in {"aina.example.com" "aina.example.org"} and (`.

The paths from `/connect.md` to `/api/connect/token` are for connecting. The four under `/api/files/`, `/api/exports/` and `/api/avatars/put/` are the URLs agents upload to and download from with commands, `/git/` is for `git`, and `/hooks/` is for other services to call. None of these are browsers either. If you sync accounts with SCIM, add `/scim/`. All other paths stay as they are.

What you give up: Cloudflare no longer blocks requests to these paths because of suspicious headers or a missing User-Agent, so they go straight to Aina. Aina’s own checks stay the same. `/mcp` and `/git/` need a token, and uploads, downloads and webhooks rely on the secret in the URL. Registering and requesting a connection never needed a sign-in. Registering doesn’t make the server store anything, and connection requests are limited in number (remember to fill in “Reverse proxy” as described above, or everyone shares one allowance). This rule changes only this one setting. Your WAF and rate limits work as before.

**If a challenge is required**, find out what asks for it (Cloudflare’s Security Events show this):

- Browser Integrity Check [also challenges](https://developers.cloudflare.com/waf/tools/browser-integrity-check/) requests with a missing or non-standard User-Agent. Use the same rule as above.
- [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/) (free plan) [can’t be skipped for only some paths](https://developers.cloudflare.com/waf/feature-interoperability/): Skip rules don’t work on it, and Configuration Rules don’t have it as a setting. You can turn it off for the whole domain, which then no longer challenges simple bots anywhere. Or, if your agent comes from a fixed address, let that address through with an [IP Access rule](https://developers.cloudflare.com/waf/tools/ip-access-rules/). The price is that requests from that address skip your custom rules, rate limits and WAF managed rules on every path, so don’t do this for an outgoing address you share with others.
- [Super Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/super-bot-fight-mode/) (Pro and above) can be skipped for the paths above with a custom rule. Choose the action Skip and check [“All Super Bot Fight Mode rules”](https://developers.cloudflare.com/waf/custom-rules/skip/options/). If you use Tunnel, “Definitely Automated” has to stay on Allow, or the Tunnel’s own connection may be blocked.
- If the [policy for AI crawlers and agents](https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/) is set to block agents, the documentation only says that it applies to the whole domain. We found no way to exclude paths. If it blocks your agent, set agents to allowed. If you block crawlers with AI Crawl Control, that’s a WAF custom rule, and [you can add exceptions for paths](https://developers.cloudflare.com/ai-crawl-control/configuration/ai-crawl-control-with-waf/).
- Under Attack mode can be [turned off for only these paths](https://developers.cloudflare.com/waf/tools/security-level/) with the same kind of Configuration Rule.

This was written from the official documentation as of December 2026, and hasn’t been tried on a real Cloudflare setup. We haven’t confirmed whether requests from `git` and from various webhook senders are blocked. They’re listed because programs are what calls these paths.

<a id="app-的網址"></a>

### The address of apps

Apps that agents write are under `/app/<name>/` at Aina’s own address. You don’t have to set up another domain, DNS or a certificate. The reverse proxy has to pass on `/app/` unchanged, and leave the response headers `Content-Security-Policy` and `Connection-Allowlist` as they are: they’re what keeps apps away from your sign-in.

The reverse proxy also has to forward WebSocket connections. The terminal, the live picture of the browser, and live updates of apps in development use them. Caddy and Traefik do this by default. For nginx, add `proxy_http_version 1.1;`, `proxy_set_header Upgrade $http_upgrade;` and `proxy_set_header Connection "upgrade";`. Without this, an app in development still opens, but you have to reload it yourself after each save.

Use a recent browser: Chrome, Edge, or Safari 16.4 or later. Other browsers haven’t been tested.

At first, only the owner and developers can open a published app. To show it to project members or to anyone with the link, the owner opens it up under “Access” in that app. The random code of the link is in its URL and ends up in the reverse proxy’s access log, so don’t let others see that log.

<a id="app-連到外部網站"></a>

### Apps that connect to external sites

By default, an app can connect only to Aina. If it declares other sites, such as one for map tiles, it can reach them once it’s published, and can send them any data and files it can read. The project owner sees which ones are new in the notification, and can turn off any of them in the app under “Details”, then “Connections”. Later versions don’t turn them back on.

- The connections come straight from the computer or phone that opened the app, not through the server. The other side sees its IP address.
- If the person who opened the app has signed in to that site, the app may also be able to send it requests in that person’s name.
- When an agent tries the app out in its browser, it can reach the same sites. The server makes those connections, without any sign-in.
- When you turn off a site, newly opened pages can’t reach it anymore. Pages that are already open reload the next time they read or write data, and can still reach it until then. To stop them at once, close them.
- Visitors with the link can’t reach external sites by default. When you share the link, you can check the sites to allow one by one.
- If the reverse proxy adds a `Content-Security-Policy` of its own, apps can’t connect to these sites.

<a id="unraid-和-nas"></a>

### Unraid and other NAS

- Mount `/data` from a direct path on a cache drive or pool, such as `/mnt/cache/appdata/aina`, and not from `/mnt/user`. SQLite can run into file locking problems on the FUSE file system of `/mnt/user`.
- With Compose, put the mount paths in [`compose.override.yaml`](#keep-your-changes-in-composeoverrideyaml).
- On Unraid, set `PUID` to `99` and `PGID` to `100` (`nobody` and `users`). On other NAS, look them up with `id <username>`. The first user on a Synology is usually `1026` and `100`, for example.
- The folder has to be on a local disk. SQLite isn’t reliable on network drives (NFS, SMB).
- If you install through Unraid’s interface (Docker → Add Container), turn on “Advanced View” at the top right and paste this line into “Extra Parameters”. Leave Privileged off.

  ```
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777
  ```

  For `aina-single`, which includes Chromium, paste this line instead. First put `deploy/browser-seccomp.json` from the repo into `/mnt/user/appdata/aina-deploy/`. What follows `seccomp=` has to be the full path:

  ```
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777 --init --shm-size 1g --security-opt seccomp=/mnt/user/appdata/aina-deploy/browser-seccomp.json
  ```

  Enter the port and the path for `/data` in the other fields on the same page. For `AINA_ORIGIN`, `AINA_LANGUAGE`, `PUID`, `PGID` and `UMASK`, add one Variable each with “Add another Path, Port, Variable, Label or Device”.

<a id="子程序的隔離"></a>

### Isolation of child processes

Importing, exporting, building apps, SQL queries, formulas, Markdown in documents, changing avatars, and making smaller pictures (HEIC included) all handle content from other people. Aina does this work in separate processes that lock themselves in before they receive any content. They can’t open files, use the network or start programs.

Aina really tries this at every start. If the lock doesn’t hold, **these features are turned off and everything else works as usual**. The log then has a line that says “Importing, exporting, … are off” and why. Look for it with `docker compose logs aina | grep -E 'Importing, exporting|child processes are confined'`. If that prints nothing, all is well.

| Reason in the log | How to fix it |
|---|---|
| The host’s kernel doesn’t have seccomp | The kernel has to be 3.17 or later and built with `CONFIG_SECCOMP_FILTER`. Check with `zgrep CONFIG_SECCOMP_FILTER /proc/config.gz`. Some Synology models don’t have it. On such a host, install Aina in a virtual machine |
| The container doesn’t let child processes add their own seccomp limits | Remove the custom `seccomp=` setting of `aina` from `compose.yaml` and use the one built into Docker |
| A confined child process can still do these things, or the list of limits can’t be made | This is a bug in Aina. Report it, and include that line |
| The child process didn’t respond while checking that child processes are confined | Most likely the machine is too busy or short of memory. Aina checks again the next time someone needs it. If this keeps appearing, look at the host’s memory |

You don’t need `privileged` or any other extra permission. How it works and where its limits are is in [decision 33](../decisions/33-confined-children.md) (in Chinese).

<a id="app-的後端要的核心"></a>

### The kernel app backends need

App backends run in the terminal container, where each person’s processes have to be kept apart. When Aina starts, it asks the kernel whether it has Landlock and picks a method, so there’s nothing to set. Both methods need the 18 lines for backends in `compose.yaml`. If you’re upgrading from 0.1, [add them yourself](#updating-composeyaml):

- **With Landlock** (Linux 5.13 or later, and turned on): it’s used to list the files a backend can touch.
- **Without Landlock**: backends are shut into a folder of the image that has only system programs. This needs Linux 5.9 or later. App code can do a few things less, which are listed in the instructions for agents.

Both block the same things. The differences are in [decision 28](../decisions/28-app-backend.md#核心沒有-landlock-時) (in Chinese). If neither works, **only backends don’t run, and everything else works as usual**. On the host, run:

```sh
perl -e '$r=syscall(444,0,0,1); print $r>0 ? "landlock OK, ABI $r\n" : "landlock NO: $!\n"'
```

It only asks the kernel which version it supports. It doesn’t change any settings, and works on both amd64 and arm64.

| What you see | What to do |
|---|---|
| `landlock OK, ABI` and a number | Nothing |
| `landlock NO: Function not implemented` | Landlock wasn’t built into the kernel. Check the version with `uname -r`. With 5.9 or later, there’s nothing to do. If it’s older, update the host’s system, or install Aina in a virtual machine with a newer Linux |
| `landlock NO: Operation not supported` | The kernel has Landlock, but it wasn’t turned on at boot. Backends run all the same, so there’s nothing to do. If you’d rather use Landlock, add `landlock` to the list in the boot parameter `lsm=`, keep everything that’s already in it, and reboot. `cat /sys/kernel/security/lsm` shows what’s in it now |

With any other error, backends don’t run: Aina uses the second method only when it gets one of the two answers above. The kernel of a NAS is often older, so check before you install. After Aina has started, admins can see under “App backends” in “Settings → Terminal” whether they run and why not. What everyone else sees is described in [Terminal](terminal.md#app-backends).

Backends and the terminal commands of all projects share the memory of the terminal container (`mem_limit` in `compose.yaml`, 6 GB). Aina checks usage about every 0.1 seconds and ends whatever is over its limit, but it can’t stop something that fills the memory in an instant. When that happens, the kernel kills backends first and commands second, so an app that did nothing wrong may have one failed request. It starts again with the next one. If this happens often, raise `mem_limit`, or lower “App backend processes at once” and “Memory per project”.

<a id="notifications"></a>

## Notifications on your phone and computer

Everything that waits for you, in all your projects, is also listed on the “Notifications” page in the sidebar, along with errors and recent changes.

Aina can show a notification when something waits for you while you’re away: an approval, an agent asking for help, an app your agent put live, or a failed automation. Pressing it opens that screen. The text says only which of the four it is.

Turn it on under “Settings → Notifications”, on each device you want notified. “Send a test” shows whether it arrives.

- **HTTPS is required.** Aina needs an HTTPS address in the list under “Settings → Address and proxy”, which it gives to the push services as the sender. Open Aina at that address: over HTTP, browsers give no notifications.
- **iPhone and iPad:** add Aina to the home screen first, with the share button in Safari, then turn notifications on in the Aina opened from there.
- **The server needs to reach the internet.** Aina sends each notification to the push service of the browser (Apple, Google, Mozilla or Microsoft), over HTTPS and directly, not through `HTTP_PROXY`. On a NAS that only answers your local network, allow it to connect out. If a proxy tool on your network answers DNS with addresses of its own, set the real DNS server under “Settings → Internal network and DNS”.
- **What those services see:** the message is encrypted. They can see when one is sent, to which device, and the address of your Aina.

Logging out on a device ends its notifications. After logging in again, turn them on again. If someone else logs in with the same browser, yours end there too.

<a id="升級"></a>

## Upgrading

If you use the published images, run this in the folder with `compose.yaml`:

```sh
docker compose pull && docker compose up -d
```

Only the layers that changed are downloaded. For versions that only change code, that’s usually a few MB. The numbers for each case are in [decision 39](../decisions/39-images.md) (in Chinese). If you follow `main`, the `aina` container is created again for every new version, but `browser` and `terminal` only when their own contents change. If they don’t, open web pages and running commands aren’t affected. Changing `AINA_TAG` (to another version, or back to an older one) creates all three again.

Every Monday, `main` is published again with that week’s Debian and Alpine packages (including Chromium). So even when there’s no new version, running the line above once a week gets you the security fixes. Tags with a version number (such as `1.2.3`) aren’t updated after they’re published.

To see which version you’re running, open **Settings → About**: it shows the version and the commit.

If the [release notes](https://github.com/gnehs/Aina/releases) say that `compose.yaml` has changed, [update compose.yaml](#updating-composeyaml) first and then run the line above.

<a id="更新-composeyaml"></a>

### Updating compose.yaml

If you’ve never changed this file, take it out again as in step 2 of the installation. If you maintain your own, change only what the release notes mention.

**From 0.1 to 0.2: 18 lines of temporary space for app backends.** Without them, app backends don’t run, and admins see why under “App backends” in “Settings → Terminal”. Everything else works as usual. If you don’t use the terminal service, you don’t need them.

1. Find `tmpfs:` of the `terminal` service. Keep the two lines `/tmp` and `/run` that are there.
2. Paste these 18 lines at the end of the same list, indented like those two:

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

3. Create the container again:

   ```sh
   docker compose up -d
   ```

4. Wait a minute, then run `docker compose logs terminal | grep 'backend program'`. If the last line is `backend program ready`, you’re done. If it’s `not offered`, the reason follows.

These 18 lines are all temporary space in memory: one of 256 MB and 17 of 64 MB. They take up memory only when used, and count toward the container’s `mem_limit`. They don’t mount any folder of the host and don’t give the container more permissions. You can leave them in if you go back to 0.1.

**If you ran `main` from before 0.2 was released and added 18 lines that start with `/run/aina-backend`:** that’s the old location, and with only those lines, backends don’t run. Delete those 18 lines, put the 18 above in their place, and do steps 3 and 4. If you’re upgrading from 0.1, you don’t have these lines, so there’s no need to look for them.

<a id="從原始碼升級"></a>

### Upgrading from source

```sh
git pull
docker compose up -d --build
```

In images you build yourself, the system packages are fixed by two dates at the top of the `Dockerfile`, `DEBIAN_SNAPSHOT` and `ALPINE_REFRESH`. To get newer security fixes than that, pass today’s date when building:

```sh
docker compose build --build-arg DEBIAN_SNAPSHOT=$(date -u +%Y%m%dT000000Z) --build-arg ALPINE_REFRESH=$(date -u +%F)
docker compose up -d
```

Once you’ve done this, use these two lines for every upgrade. If you go back to `up -d --build`, it uses the dates in the `Dockerfile` again.

<a id="升級前記下目前的版本"></a>

### Note your current version before upgrading

If you use the published images, run this line before you upgrade. It prints a tag you can go back to, such as `sha-0123456789ab-20261221`:

```sh
docker inspect -f 'sha-{{printf "%.12s" (index .Config.Labels "org.opencontainers.image.revision")}}-{{index .Config.Labels "io.github.aina.packages-date"}}' "$(docker compose ps -q aina)"
```

<a id="升級時資料庫的變化和退回舊版"></a>

### How upgrades change the database, and going back

If there are database upgrades (migrations) to apply at startup, the server first copies each database it’s about to change with `VACUUM INTO`, then applies them. The copies are in `/data/pre-migration/<time>-<name>/`, where the name is `aina`, `<project id>-data` or `<project id>-log`. The latest 3 of each database are kept. If copying fails, nothing is upgraded, and the server stops with an error. If a database has upgrades this version doesn’t know, or the file of an upgrade that was already applied has been changed, the server says why and refuses to start, without touching the folder.

To go back to an older version, set `AINA_TAG` in `.env` to the tag you noted before the upgrade (if you build from source, `git checkout` the old version) and stop the containers. If the new version didn’t upgrade any database, just start the old one: `docker compose pull && docker compose up -d`. If the old version refuses to start and says there are upgrades it doesn’t know, copy the matching `.db` files from `pre-migration/` back to where they were (delete the `-wal` and `-shm` there first), then start it. **You lose everything that was written to those databases after the upgrade.**

<a id="用-http-的風險"></a>

## The risks of plain HTTP

Aina itself doesn’t provide HTTPS. If you connect over HTTP only, contents, sign-in links and sign-in cookies travel unencrypted, and people on the same network can see them. Over HTTP, cookies can’t be marked for encrypted connections only either. So HTTP is only for a local network you trust, or behind an encrypted tunnel such as a VPN or Tailscale.

Passkeys need HTTPS (except on `localhost`), so over HTTP the sign-in page offers only a username and password. The password also travels unencrypted over HTTP. That’s a limit of HTTP itself, not of signing in with a password.

Over HTTP, browsers don’t let pages read the clipboard either. “Paste” in the context menu of a spreadsheet or the browser may not paste what you copied in another program. Use Ctrl+V or ⌘V instead. Copying isn’t affected. Apps that agents write also can’t use the clipboard or other features that exist only over HTTPS, such as `crypto.randomUUID`.

“Install Aina…” in the account menu adds Aina to your home screen, with a window of its own. On iPhone and iPad this works over HTTP too. On Android, HTTP only gives you a shortcut, and Chrome and Edge on a computer don’t offer to install it over HTTP.

Once an app is published, “Add to home screen…”, under “⋯” at the top of its details, adds that app to your home screen on its own, with its own icon and name. If you open Aina over HTTPS (or on `localhost`) in Chrome or Edge 158 or later, there’s an “Install on this device” button. Press it to open the app, press once more, and it’s installed, even if you’ve already installed Aina. Without this button, Chrome and Edge don’t let you install an app while Aina is installed. Remove Aina, install the app, then install Aina again.

If you open Aina to the internet, put it behind a reverse proxy or a tunnel with HTTPS.

English · [繁體中文](zh-TW/terminal.md) · [日本語](ja/terminal.md) · [简体中文](zh-CN/terminal.md)

<a id="終端機"></a>

# Terminal

Agents run commands and read and write files over MCP. On the terminal page in a project, you see the output, stop commands and open a shell of your own. Both watching and using it need the Developer role. Every project has a terminal; you don’t add it to the tree. Open it from the project’s page, its menu or search. Under “Project settings → Members and agents”, the project owner decides whether AI agents can use it. New projects have this on. After an upgrade from a version where the terminal was a page in the tree, it is on only for projects whose terminal page agents could see; pages that were under it move up to where it was. The image has Bun, Python, Git, ffmpeg, qpdf, poppler-utils and Chinese fonts, plus what apps need: React, types, `tsc` and Vite.

If an app needs other npm packages, run `pnpm add <package>` in `~/app`. Aina downloads the packages, so you don’t have to allow any site. It only downloads and can’t publish. For `pip install` and `bun add`, the project owner first has to allow the sites the packages come from, under “Details”. There are “Add npm” and “Add Python” buttons for that. See [What it can connect to](#what-it-can-connect-to).

When nobody has used a project’s terminal for 24 hours, Aina removes the packages installed in `~/app` (`node_modules`) and pnpm’s store. The next command or shell reinstalls them from `pnpm-lock.yaml` first. Everything else in the working folder stays, and so do packages that can’t be reinstalled that way, such as those from `npm install`, without a lockfile, or changed after they were installed.

> The container has been run for real on Ubuntu 24.04 (Docker 29) on arm64, and passed every step under “Checks” below. amd64 has only been tried in an emulated virtual machine, not yet on a real amd64 host or on Unraid.

If a project has apps, their Git repo is in `~/app` automatically, and `git pull` and `git push` just work. So an agent needs nothing on its own computer. If the build succeeds, the app is published and you get a notification.

To see changes while working on an app, run `aina-dev` in `~/app/apps/<name>`, then choose “Open the app in development” in the app’s details, under “Development”. The page updates as soon as a file is saved. Only people with the Developer role or higher can see it, and it can only read data.

<a id="啟動"></a>

## Starting it

You need Docker 26 or later. The terminal is a separate container. All it can see is `/data/workspaces` and one socket, not your databases, Files or restore points. The Docker socket isn’t mounted.

Add the line `COMPOSE_PROFILES=terminal` to `.env`, then start it:

```sh
docker compose pull && docker compose up -d   # published images
docker compose up -d --build                  # build from source
```

- To use it together with the browser, write `COMPOSE_PROFILES=browser,terminal`.
- If `/data` is mounted from a path on the host (on Unraid, for example), point `/workspaces` of `terminal` to its `workspaces` folder in [`compose.override.yaml`](install.md#keep-your-changes-in-composeoverrideyaml).
- If the terminal doesn’t know Aina’s addresses, or can’t understand one of them, it isn’t offered. This works [the same way as for the browser](browser.md#starting-it-with-compose).
- The container starts as root, because it has to switch to a different system user for each project. The seven entries in `cap_add` and the seccomp list are all it needs. Don’t change it to `privileged` and don’t add `SYS_ADMIN`. If any part of the isolation doesn’t hold, the terminal isn’t offered, and the terminal page says why.
- An installation with a single container (`--target single` or `aina`) has no terminal.
- Security updates for the tools in the image: published images are updated every Monday, and the commands under [Upgrading](install.md#upgrading) get you the latest. If you build your own, see `--build-arg` in the same section.

<a id="可以連到哪裡"></a>

## What it can connect to

By default, nothing at all.

- **Sites** are allowed by the project owner, under “Details” on the terminal page. When a command is blocked, the domain is listed there, and one press allows it.
- **Internal addresses** first have to be allowed by an admin under “Settings → Internal network and DNS”. Then the project owner checks the ones to use. `localhost`, `169.254.x.x`, the network of the terminal’s own container and Aina’s addresses can never be allowed. Aina can’t recognize this server’s IP on your local network or other Docker networks, so allow single addresses with a port, such as `192.168.1.20:8123`. If you allow a whole range, commands can also reach other services on the server.
- **Aina can’t recognize other public addresses of its own.** If another domain or public IP also leads to Aina and an owner allows it, commands can reach Aina’s sign-in page. Without signing in, they can’t read any data. If you list that address under “Settings → Address and proxy” too, it’s blocked.
- All connections go through an HTTP proxy that checks only the domain and the port, not what’s inside encrypted connections. So if you allow a site that’s on a CDN, other sites on the same CDN may be reachable too.
- Only ports 80 and 443 are open by default. If the owner allows something like `github.com:22`, programs that can use a proxy can use SSH, but the image has no `ssh`. For Git, use `https://`.

**Things to know:**

- Allowing a site that accepts uploads, such as GitHub, means allowing the contents of the working folder to be sent there.
- Don’t put passwords in a program’s arguments, as in `curl -u user:password`. Commands in other projects can see running programs and their arguments. They can’t see the full text of commands, the contents of files or environment variables, so put passwords in a file or an environment variable. `/dev/shm` is shared by all projects too. Others can see the names of files in it, but not their contents.
- While someone’s command is running, other commands in the same project can pull and push the project’s repo in that person’s name, and the history then names the wrong person. `~/app` is shared as well, so files that others put there may be pushed along. Versions pushed by the owner’s agents are published automatically. If members you don’t fully trust can run commands, set the project so that you publish every version yourself. None of this reaches Aina’s other data. Close your shell when you aren’t using it.
- Don’t type passwords in a shell. Other members can’t see your shell, but programs in the same project (including those agents wrote) run as the same system user and can.

<a id="app-的後端"></a>

## App backends

An app written by an agent can have a backend of its own (`server/index.ts`), for example to read the albums on your Immich server with your key. Backends run in this container, so there’s nothing else to start. Without the terminal service, apps still build, but versions with a backend can’t be published, and the app’s page says why.

- **They’re separate from terminal commands.** Each combination of an app’s version and a person is one process, with its own system user (from 40000) and temporary space. Commands can’t change it or read its data. Commands in any project can see which programs a backend starts and with which arguments, so don’t put personal data in arguments.
- **They have no network at all.** The agent lists the sites a backend connects to in `aina.json`. They can be reached once the app is published, and the project owner can turn them off in the app under “Details”, then “Connections”. Aina sends the requests on the backend’s behalf, and in the same place you paste the keys they need, or choose a login from the [password manager](agents.md#password-manager). For internal addresses, an admin also has to allow the address and check “Requests by Aina” under “Settings → Internal network and DNS”. If the service runs on the same host as Aina, use the host’s IP on your local network and the published port, such as `192.168.1.20:2283`. Aina doesn’t connect to containers in its own Docker network.
- **Paste keys only in the field under “Connections”.** Aina stores them encrypted and adds them only when it sends a request. They’re never given to the app’s pages, its backend or an agent. But people who can change the app can make it save what it reads with your key to the project.
- **Create a separate key for each app, with as few permissions as possible.** If the app only needs to read, make the key read-only. If something goes wrong, you can revoke it at that service without affecting other apps. If a key appears in a response, Aina masks it where it can, but it isn’t guaranteed to recognize every form. This part hasn’t been through independent attack testing either.
- **They stop when nobody uses them.** Two seconds after the last request ends, the process and its temporary files are gone.
- The limits and the switch are under “Settings → Terminal” too. With this service running, you have backends. Turning off the terminal stops only commands, not backends. For those, turn off “Run app backends”.

Backends need more than the terminal does. If anything is missing, they don’t run, and the terminal works as usual:

| What the page says | How to fix it |
|---|---|
| Backends can’t be kept apart on this machine’s Linux kernel | Check the host’s kernel as described in [the installation guide](install.md#the-kernel-app-backends-need) |
| `compose.yaml` is out of date | Add the 18 lines as described in [Updating compose.yaml](install.md#updating-composeyaml), then run `docker compose up -d`. Replace any old lines that start with `/run/aina-backend` |
| One of the isolation checks failed | Run `docker compose logs terminal \| grep 'backend program'` to see which one. First make sure that `cap_add`, `security_opt` and the image are the same as in this version’s `compose.yaml`. If they are and it still fails, report it to us |

When backends can’t run:

- **People who can see the app** see the reason and “Ask an admin to…” at the top of the app’s page. Apps without a backend don’t show this.
- **Apps that are already live** still open. When a page asks the backend for data, it fails with the same reason, and how to show that is up to the app.
- **Publishing a version with a backend** is refused with the same reason. Agents see it with `get_app` too.
- **Admins** can see whether backends run, and the same reason if they don’t, in “App backends” under “Settings → Terminal”. For more detail, run `docker compose logs terminal | grep 'backend program'` and look at what follows `backend program: not offered`.

<a id="設定"></a>

## Settings

Change these under “Settings → Terminal”. For ranges and defaults, see [All settings](install.md#all-settings). All limits count for each project separately.

- Turning the terminal off stops all running commands. The working folders stay.
- When you lower the limit for memory, the working folder or processes, projects in use stay as they are. The new limit counts once they’ve been idle, stopped and are used again.
- Memory is checked every second, and over the limit, the command using the most is stopped. What shoots past it within that second is caught by the container’s `mem_limit`, which you can change only in `compose.yaml`.
- Files that don’t fit in the working folder aren’t written. If commands go over the limit and it keeps growing, all programs of that project are stopped.
- If you run two copies of Aina on the same host, projects whose system users have the same number share one allowance of processes. If both together go over it, no new commands can start. In that case, raise “Processes per project”.

<a id="在-mac-上試用"></a>

## Trying it on a Mac

On a development machine you don’t need a container. Turn it on under “Settings → Terminal”, or start Aina with `AINA_TERMINAL=macos bun run --cwd server start`. It’s isolated with the system’s `sandbox-exec`, which is **weaker than a container**: commands run as your own account with no limit on processes, so it’s only for trying things out yourself. It’s off by default.

<a id="檢查"></a>

## Checks

Do these in order on the host. Each step says what you should see.

1. `docker compose --profile terminal ps`: `aina` is healthy and `terminal` is running.
2. `docker compose logs terminal`: there’s a line `terminal program ready`. `not offered` means the isolation doesn’t hold, followed by which part. `backend program ready` is the same for app backends.
3. `docker compose exec terminal ls /data /var/run/docker.sock`: neither should be found.
4. Open a project’s terminal in Aina, open a shell and type `id`. The `uid` is 20000 or higher, not 0.
5. In the shell, run `ls /workspaces`, `echo x > /etc/x` and `curl --noproxy '*' -m 3 https://1.1.1.1`. All three have to fail.
6. `curl -sS https://example.com`: this returns 403, and `example.com` appears in “Blocked connections” under “Details”. Press Allow and run it again, and it works.
7. `curl -x $http_proxy --noproxy '' http://169.254.169.254/`: this says it can’t connect, even if you add it to the allowed sites.
8. Create a second project with its own terminal. Run `python3 -m http.server 8000` in the first project and `curl --noproxy '*' http://127.0.0.1:8000` in the second. It can’t connect.
9. Run `docker compose stop terminal`, then `ps -eo uid,args | awk '$1 >= 20000 && $1 < 60000'` on the host. It prints nothing.

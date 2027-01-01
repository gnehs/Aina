English · [繁體中文](zh-TW/browser.md) · [日本語](ja/browser.md) · [简体中文](zh-CN/browser.md)

<a id="瀏覽器"></a>

# Browser

Agents control a real Chromium over MCP. You watch it live on the browser page in a project, where you can pause it, take over and approve. Everyone has their own browser and their own signed-in sites in each project. Nobody else can see the picture, not even admins. An agent can use the browser in every project it can edit, including the sites you’ve signed in to. If you don’t want that, turn off “Can use the browser” for it under “Settings → Agents”. A project owner can also turn off the browser for all AI agents in one project, under “Project settings → Members and agents”. Every project has the browser; open it from the project’s page. After an upgrade from a version where it was a page in the tree, agents can use it only in projects whose browser page they could see. It can also fill in forms from your [password manager](agents.md#password-manager).

> The container has been run for real on Ubuntu 24.04 (Docker 29) on arm64, and passed steps 1–6 and 10 under “Checks” below. **Graphics cards (7–9) have been tried with only two models**: an RTX 5060 Ti works, and a UHD 730 can’t get into the sandbox, so Aina uses the CPU instead. Encoding the picture on the graphics card (8) works on the 5060 Ti, but the first version couldn’t be played in Chrome on a Mac. It has been fixed, but not yet tried again on this card. Go through “Checks” once after the first start.

## Top sites and history

A new tab shows up to 8 sites under the search box: the ones you added first, then the ones you’ve been to most lately. You can pin or remove each from its menu. “History” lists the pages you’ve opened, by day, and you can search it, delete one entry or clear all of it. Open it from a new tab, from “⋮”, or with ⌘Y (Ctrl+H on other systems). While you type an address, up to 6 pages from your history and the sites you added are offered: Enter still goes to what you typed, so pick one with the arrow keys or click it.

Only pages you open in your own tabs are kept, not what agents do, up to 2,000 pages and 90 days. Each project has its own, and only you can see it. “Clear browsing data” deletes it too.

<a id="pdf"></a>

## Saving documents as PDF

The browser service also makes PDFs. With it on, “Export…” on a document offers PDF, and AI agents get it from `export_node` and `save_export`. Without it, the choice isn’t there and the dialog says why. Each PDF is printed by a separate Chromium with an empty profile, which holds none of your logins, can’t reach any network, and is closed and deleted when the PDF is done. The “Can use the browser” switches have no say, because no website is opened.

<a id="用-compose-啟動"></a>

## Starting it with Compose

You need Docker 26 or later. The browser is a separate container. All it can see is `/data/users` and one socket, not your databases or projects.

Add the line `COMPOSE_PROFILES=browser` to `.env`, then start it:

```sh
docker compose pull && docker compose up -d   # published images
docker compose up -d --build                  # build from source
```

- If `/data` is mounted from a path on the host (on Unraid, for example), point `/profiles` of `browser` to its `users` folder in [`compose.override.yaml`](install.md#keep-your-changes-in-composeoverrideyaml). This also works with older versions of Docker.
- `deploy/browser-seccomp.json` is Docker’s default list plus the four system calls that Chromium’s own sandbox needs (`clone`, `unshare`, `setns`, `chroot`). Without it, Chromium doesn’t start, and the page says there’s a problem with the sandbox. Don’t use `seccomp=unconfined`, `privileged` or `--no-sandbox` instead. The sandbox is what holds back malicious code in web pages.
- The browser service has to know which addresses are Aina’s, or it can’t block them. Aina tells it the current ones when it connects, and again when you change them on screen. Until then, if `AINA_ORIGIN` isn’t set or one of its addresses can’t be understood, the browser isn’t offered, and the startup log says `not offered, no_address`. Every address has to start with `http://` or `https://`.
- Addresses you remove from Aina stay blocked until the browser service restarts, because they may still lead to Aina. The same goes for the terminal, automations and keys. For automations and keys, it’s the `aina` service that has to restart.
- You also get the sandbox message if the host has turned off user namespaces. On Debian and its relatives, check `sysctl kernel.unprivileged_userns_clone`. On Ubuntu, check `sysctl kernel.apparmor_restrict_unprivileged_userns`.
- Security updates for Chromium: published images are updated every Monday, and the commands under [Upgrading](install.md#upgrading) get you the latest. If you build your own, see `--build-arg` in the same section.

<a id="一個容器"></a>

## Moving from aina-single

`aina-single`, one image with both Aina and Chromium, is no longer published. The versions already out there stay, but they get no more updates, and that includes security updates for Chromium. Move to Compose. You keep your data, and you also get the terminal and app backends, which `aina-single` never had:

1. Stop the old container and remove it with `docker stop aina && docker rm aina`. Your data is in the volume or folder you mounted at `/data`, not in the container.
2. Set up the folder and `.env` as in [Use the published images](install.md#use-the-published-images), but don’t start it yet. Use the same `AINA_ORIGIN`, `PUID` and `PGID` as before, and `COMPOSE_PROFILES=browser,terminal`.
3. Tell Compose where your data is, in `compose.override.yaml` in the same folder. If you used `-v aina-data:/data`:

   ```yaml
   volumes:
     aina-data:
       external: true
       name: aina-data
   ```

   If you mounted a folder of the host, write its path as in [Keep your changes in compose.override.yaml](install.md#keep-your-changes-in-composeoverrideyaml).
4. Run `docker compose pull && docker compose up -d`.

If you don’t need the browser, you can keep using `docker run` with the `aina` image, as in [Build from source](install.md#build-from-source).

When you run Aina directly on a development machine, it looks for the system’s Chromium or the one Playwright installed. Isolation is weaker this way: the browser program and Aina are the same system user, and only Chromium’s sandbox separates them. If Chromium isn’t found, Aina works as usual, and the browser page and the admin settings say why.

<a id="設定"></a>

## Settings

Change these under “Settings → Browser”. For ranges and defaults, see [All settings](install.md#all-settings).

- Turning the browser off closes the browsers that are open. The tabs are kept, and come back when you turn it on again.
- Lowering the memory limit doesn’t close browsers in use. It counts from their next start.
- The memory of a browser is all its tabs together, and one YouTube tab takes about 1 GB. All browsers together are also limited by the `mem_limit` of the `browser` service (8 GB), which you can change only in `compose.yaml`. On a host with little memory, lower both.
- **DNS** (“Settings → Internal network and DNS”): you need this only if the host or router runs a proxy tool such as Surge or Clash that resolves sites to fake `198.18.x.x` addresses. Enter, for example, `1.1.1.1`. Aina asks it for the real address, and connects only after making sure it’s a public site. The names of sites opened in the browser are sent to this DNS server. Without this setting, no site opens on such a network. The terminal uses the same one.
- `AINA_BROWSER_ALLOW_PRIVATE` (`host:port`, separated by commas) isn’t limited by the list of internal addresses, and can even open the server itself and Aina. It’s only for tests, which is why it isn’t on screen.

<a id="顯示卡加速"></a>

## Graphics acceleration

This speeds up drawing the web pages themselves (and on Intel, decoding video). Chromium still uses the CPU to compress the picture sent to you as JPEG, but the graphics card saves the CPU time of drawing. Aina sends up to 60 frames per second either way. When the CPU, the network or your device can’t keep up, some frames are skipped, so it never falls further and further behind, and the picture becomes lighter by itself.

On a high-resolution screen, the picture has normal resolution while you scroll, so that it follows your hand sooner. It’s sharp again as soon as you stop.

With NVIDIA, and with Aina opened over HTTPS (or on `localhost`), the graphics card also encodes the picture as H.264, which uses much less bandwidth. Over HTTP, browsers don’t offer the decoder this needs, so the picture is still sent as JPEG. The container’s `NVIDIA_DRIVER_CAPABILITIES` has to include `compute` and `video`. `compose.gpu-nvidia.yaml` already does, so add them if you write your own configuration. If encoding or playing doesn’t work, Aina goes back to JPEG by itself, and the log has a line that starts with `film:`. Encoding problems are logged by `browser`, and problems playing it on the viewer’s device by `aina`.

For ordinary pages there’s little difference. You notice it with scrolling, animations and video. **Without graphics acceleration, web pages have no WebGL** (used for 3D and some maps). When Chromium on Linux draws WebGL with the CPU, its graphics process can’t get into the sandbox, so WebGL is turned off. NVIDIA has no video decoding, because Chromium on Linux decodes video through VA-API.

If the graphics card isn’t found, isn’t used or keeps crashing, Aina switches to the CPU by itself and the browser keeps working. You don’t need `privileged`, `--disable-gpu-sandbox` or all of `/dev/dri`, and shouldn’t add them.

If you use the published images (amd64 only), skip the start commands below. Put the settings in `.env`, and use `docker compose pull && docker compose up -d` as always:

```sh
COMPOSE_PROFILES=browser
COMPOSE_FILE=compose.yaml:compose.gpu-intel.yaml
RENDER_GID=109
```

- `.env` can have only one `COMPOSE_PROFILES` line. If you want the terminal as well, write `browser,terminal`.
- Replace the value of `RENDER_GID` with the number that `stat -c %g /dev/dri/renderD128` prints. For NVIDIA, use `compose.gpu-nvidia.yaml` and leave this line out.
- If you have a `compose.override.yaml`, it has to come last in `COMPOSE_FILE`. See [Keep your changes in compose.override.yaml](install.md#keep-your-changes-in-composeoverrideyaml).

**Intel**

The UHD 730 we tried doesn’t work for now: its graphics process can’t get into the sandbox, so Aina uses the CPU. The cause seems to be that Intel’s Mesa driver starts background threads as soon as it’s loaded, and none of the settings we tried avoid that. Other Intel graphics cards haven’t been tried, but use the same driver. It’s worth trying again after an update of Mesa or Chromium. Step 7 under “Checks” shows the result.

1. The host needs `/dev/dri/renderD128`. If it’s missing on Unraid, make sure `i915` isn’t disabled in `/boot/config/modprobe.d/`, then reboot.
2. If you have two cards, find out which one is Intel with `cat /sys/class/drm/renderD128/device/vendor`. `0x8086` is Intel and `0x10de` is NVIDIA. If it isn’t 128, set `RENDER_NODE=/dev/dri/renderD129`.
3. Start it:

   ```sh
   COMPOSE_PROFILES=browser RENDER_GID=$(stat -c %g /dev/dri/renderD128) \
     docker compose -f compose.yaml -f compose.gpu-intel.yaml up -d --build
   ```

**NVIDIA (such as the RTX 5060 Ti)**

1. Install the driver and the NVIDIA Container Toolkit on the host. On Unraid, the “Nvidia-Driver” plugin in Apps has both. `nvidia-smi` on the host has to show the card.
2. Start it:

   ```sh
   COMPOSE_PROFILES=browser \
     docker compose -f compose.yaml -f compose.gpu-nvidia.yaml up -d --build
   ```

If you have both cards, use NVIDIA. “Automatic” tries it first too.

<a id="檢查"></a>

## Checks

Do these in order on the host. Each step says what you should see.

1. `docker compose --profile browser ps`: `aina` is healthy and `browser` is running.
2. `docker compose logs browser`: there’s a line `browser program ready: /usr/lib/chromium/chromium`.
3. `docker compose exec browser ls /data`: this should fail, because there’s no `/data` in this container.
4. Open a project’s browser in Aina and open `https://example.com` yourself. You should see the page. If no site opens at all, first check whether the container has DNS: `docker compose exec browser getent hosts example.com`. If you see a message about the sandbox, go back and check seccomp and user namespaces.
5. Open `http://<the IP of your NAS>` and `http://169.254.169.254`. Both have to be refused.
6. The sandbox: with a web page open, run these two lines on the host. The first has to print `0`. In the second, `gpu-process` and `renderer` both have to be `2` (one layer from Docker, one from Chromium itself). `1` means that process isn’t in the sandbox.

   ```sh
   docker compose top browser | grep -c -- '--no-sandbox\|--disable-gpu-sandbox'
   docker compose exec browser sh -c 'for p in /proc/[0-9]*; do t=$(tr "\0" " " <$p/cmdline | grep -oE "type=(gpu-process|rendere[r])"); [ -n "$t" ] && echo "$t $(grep Seccomp_filters $p/status)"; done'
   ```
7. The graphics card (only if you set one up): open a web page, wait 10 seconds, and run `docker compose logs browser | grep graphics`. If it’s in use, you see `using gpu`, `gpu_compositing enabled` and the name of the card, as reported by Chromium itself. If you see `using cpu`, look at `note`: `no_device` means the device isn’t mounted into the container, `not_used` means the driver doesn’t work, `not_sandboxed` means the driver works but the graphics process can’t get into the sandbox, and `gpu_crashed` means Aina went back to the CPU after a crash. The admin settings show this too.
8. Encoding with NVIDIA: watch a page that keeps moving over HTTPS for a full two minutes, then run `nvidia-smi` on the host. `/opt/aina/h264` still has to be in the list of processes. Looking right after you open the page doesn’t count, because after Aina goes back to JPEG, that process stays for another minute before it ends. `docker compose logs aina browser | grep film:` also has to print nothing.
9. Decoding video with Intel: `docker compose exec browser vainfo --display drm --device /dev/dri/renderD128` has to list `VAEntrypointVLD`, and `video_decode` in step 7 has to be `enabled`.
10. Run `docker compose stop browser`, then `ps aux | grep -c '[c]hromium'` on the host. It has to print `0`.

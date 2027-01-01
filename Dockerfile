# Layers stand from what changes least to what changes most, and a layer whose content did not change
# keeps its digest even when it is built again from nothing, so an update downloads only what differs.
# deploy/publish.sh pushes them that way. docs/decisions/39-images.md says why.
#
# What is taken from outside is pinned here. The published images take the Debian and Alpine packages of the
# last Monday instead (deploy/publish.sh), which is how Chromium and the system packages get their
# security updates. A build of your own takes the two dates below, or what --build-arg says.
ARG BUN_VERSION=1.4.4
ARG BUN_ALPINE_DIGEST=sha256:4cf82f5686b196504fe119db3fcd9185b191f82ece82c40680e597228ec6070a
ARG BUN_SLIM_DIGEST=sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4
# Debian packages as they were at this moment, from snapshot.debian.org.
ARG DEBIAN_SNAPSHOT=20261223T000000Z
# Alpine keeps no such archive. A new date installs what it has on that day.
ARG ALPINE_REFRESH=2026-12-23
# Files newer than this get this time in the published images. It does not move with the two above: a
# package that stayed the same would get new times, and so a new layer.
ARG SOURCE_DATE_EPOCH=1793491200

# Runs on the machine that builds: what it makes is the same for every kind of processor.
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION}-alpine@${BUN_ALPINE_DIGEST} AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY server/package.json server/
COPY sdk/package.json sdk/
COPY ui/package.json ui/
COPY web/package.json web/
COPY app-kit/package.json app-kit/
COPY patches patches
RUN bun install --frozen-lockfile
COPY web web
COPY ui ui
# The web app shares pure rules with the server (web/src imports from server/src).
COPY server server
RUN bun run build:web
RUN bun build server/src/browser/main.ts --target bun --outfile browser.js
RUN bun build server/src/terminal/main.ts --target bun --outfile terminal.js
RUN bun build server/src/backend/main.ts --target bun --outfile backend.js
RUN bun build server/src/backend/no-proc.ts --target bun --outfile no-proc.js

FROM oven/bun:${BUN_VERSION}-alpine@${BUN_ALPINE_DIGEST} AS prod-deps
WORKDIR /app
COPY package.json bun.lock ./
COPY server/package.json server/
COPY sdk/package.json sdk/
COPY ui/package.json ui/
COPY web/package.json web/
COPY app-kit/package.json app-kit/
COPY patches patches
RUN bun install --frozen-lockfile --production --filter @aina/server --filter @aina/sdk --filter @aina/ui
# Every icon comes three times over, with source maps. Apps are built from one of them.
RUN cd ui/node_modules/lucide-react/dist && rm -rf cjs umd && find . -name '*.map' -delete
# The fonts of a PDF come in nine weights and two formats. Only the files the two stylesheets aina reads name
# are kept (server/src/exports/fonts.ts).
RUN for font in /app/node_modules/.bun/@fontsource+noto-sans-*/node_modules/@fontsource/noto-sans-*; do \
		cd "$font" && grep -ho 'files/[^)]*\.woff2' 400.css 700.css > /tmp/keep && test -s /tmp/keep \
		&& find . -type f ! -path ./package.json ! -path ./LICENSE ! -path ./400.css ! -path ./700.css \
			| sed 's|^\./||' | grep -vxFf /tmp/keep | xargs rm || exit 1; \
	done && rm /tmp/keep

# The big packages that move seldom, apart from the rest: another dependency does not fetch them again.
FROM prod-deps AS prod-layers
RUN mkdir -p /big/.bun && cd node_modules/.bun \
	&& mv lucide-react@* exceljs@* docx@* esbuild-wasm@* \
		@fontsource-variable+* @fontsource+noto-sans-* @takumi-rs+* twemoji-colr-font@* /big/.bun/

# The packages of the children that open files and documents, each child's in one file and compiled, so that it
# starts in a fraction of the time (server/src/isolate/pack.ts). Nothing of Aina's is in them: the layer stays
# the same until those packages change. Made on the kind of processor that runs them.
FROM prod-deps AS packs
COPY server server
RUN bun server/src/isolate/pack.ts

# The npm packages of the sample APPs (server/samples), so that they build without a network: what their
# lockfiles list, each checked against its SHA-512. The same for every kind of processor.
FROM build AS sample-packages
RUN bun server/src/apps/packages/bundle-samples.ts

# The files of the web app that name no other file of it: languages, icons, hyphenation. A change to the
# app renames what imports it, and these keep their names, so they are fetched only when they change.
# Not the stylesheets: the app's own name no other file either, and change with it.
FROM build AS web-layers
RUN mkdir -p /leaves/assets && cd web/dist/assets && for f in *; do \
		case "$f" in *.gz | *.br | *.css) continue ;; esac; \
		grep -qE "[\"'\`](\./|assets/)" "$f" && continue; \
		for g in "$f" "$f.gz" "$f.br"; do [ ! -f "$g" ] || mv "$g" /leaves/assets/; done; \
	done

# go-pmtiles, which cuts the pieces of the world apps declare out of the map data (docs/decisions/79). One
# static program, for the kind of machine that runs it.
FROM protomaps/go-pmtiles:v1.31.2@sha256:06574f01f55a78f78f887bc7ebf729a5c093c0d6e17d9876300cfcb0758b59d3 AS pmtiles

# Debian as of DEBIAN_SNAPSHOT, with its security updates. `aina-apt` installs from there and removes
# what is different each time: lists, logs, caches and the random number of the machine.
FROM oven/bun:${BUN_VERSION}-slim@${BUN_SLIM_DIGEST} AS debian
ARG DEBIAN_SNAPSHOT
ARG SOURCE_DATE_EPOCH
RUN printf 'Types: deb\nURIs: http://snapshot.debian.org/archive/%s/%s\nSuites: %s\nComponents: main\nSigned-By: /usr/share/keyrings/debian-archive-keyring.pgp\nCheck-Valid-Until: no\n\n' \
		debian "$DEBIAN_SNAPSHOT" 'trixie trixie-updates' debian-security "$DEBIAN_SNAPSHOT" trixie-security \
		> /etc/apt/sources.list.d/debian.sources \
	&& printf '%s\n' '#!/bin/sh' 'set -eu' 'export DEBIAN_FRONTEND=noninteractive PYTHONHASHSEED=0' \
		'apt-get -o Acquire::Retries=5 update' 'apt-get -o Acquire::Retries=5 "$@"' \
		'rm -rf /etc/machine-id /var/lib/dbus/machine-id /var/lib/apt/lists/* /var/cache/apt/*.bin /var/cache/ldconfig/aux-cache /var/log/apt /var/log/dpkg.log /var/log/alternatives.log /var/log/fontconfig.log' \
		> /usr/local/bin/aina-apt \
	&& chmod 755 /usr/local/bin/aina-apt \
	&& aina-apt upgrade -y

# Chinese fonts, the largest thing the browser and the terminal both have: one layer for the two.
FROM debian AS fonts
ARG SOURCE_DATE_EPOCH
RUN aina-apt install -y --no-install-recommends ca-certificates fonts-noto-cjk

# Chromium, for the `browser` service in compose.yaml. Debian, because Chromium's sandbox, fonts and
# graphics drivers are packaged for it. The Aina image below stays small and has no Chromium.
FROM fonts AS browser-base
ARG SOURCE_DATE_EPOCH
RUN aina-apt install -y --no-install-recommends chromium chromium-l10n fonts-noto-color-emoji \
	&& find /usr/lib/chromium/locales -type f ! -name 'zh-TW*' ! -name 'en-US*' -delete
# A second lock on what the program already refuses.
COPY deploy/chromium-policy.json /etc/chromium/policies/managed/aina.json
# The real program, not Debian's wrapper script, which adds switches of its own.
ENV NODE_ENV=production HOME=/tmp AINA_CHROMIUM=/usr/lib/chromium/chromium
USER 1000:1000

# The browser program, one bundled file of Aina's: no server code, no database code. Always the last
# layer, so that a change to it fetches this file and nothing else.
FROM browser-base AS browser
COPY --from=build /app/browser.js /opt/aina/browser.js
CMD ["bun", "/opt/aina/browser.js"]

# Makes H.264 of what a person watches, on an NVIDIA card.
FROM debian AS h264
RUN aina-apt install -y --no-install-recommends gcc libc6-dev libavcodec-dev
COPY deploy/h264.c /h264.c
RUN gcc -O2 -Wall -Wextra -Werror -s -o /h264 /h264.c -lavcodec -lavutil

# The same with drivers for Intel and NVIDIA cards, amd64 only. NVIDIA's own files come from the host.
FROM browser-base AS browser-gpu-base
ARG SOURCE_DATE_EPOCH
USER 0:0
RUN aina-apt install -y --no-install-recommends intel-media-va-driver mesa-va-drivers mesa-vulkan-drivers \
	libgl1-mesa-dri libegl1 libgles2 libvulkan1 libavcodec61 libavutil59 vainfo
COPY --from=h264 /h264 /opt/aina/h264
ENV AINA_H264=/opt/aina/h264
USER 1000:1000

FROM browser-gpu-base AS browser-gpu
COPY --from=build /app/browser.js /opt/aina/browser.js
CMD ["bun", "/opt/aina/browser.js"]

# What APPs are written with: types, tsc, Vite, React, the SDK and the components. For the kind of machine that runs it.
FROM oven/bun:${BUN_VERSION}-slim@${BUN_SLIM_DIGEST} AS app-kit
WORKDIR /opt/aina/kit
COPY package.json bun.lock ./
COPY server/package.json server/
COPY sdk/package.json sdk/
COPY ui/package.json ui/
COPY web/package.json web/
COPY app-kit/package.json app-kit/
COPY patches patches
# Not --production: tsc reads the source of @aina/ui, and that needs the types it is developed with.
RUN bun install --frozen-lockfile --filter @aina/app-kit --filter @aina/sdk --filter @aina/ui
RUN cd ui/node_modules/lucide-react/dist && rm -rf cjs umd && find . -name '*.map' -delete
# `aina-dev`, which every project may run.
COPY app-kit/bin app-kit/bin
RUN chmod 755 app-kit/bin/*

# The big packages of the kit that move seldom, apart from the rest, as for the server: pnpm, the icons,
# and the compiler and bundler programs.
FROM app-kit AS kit-layers
RUN mkdir -p /big/.bun && cd node_modules/.bun \
	&& mv @pnpm+* lucide-react@* @typescript+* @rolldown+* /big/.bun/

# Lets Bun start where there is no /proc.
FROM debian AS stack
RUN aina-apt install -y --no-install-recommends gcc libc6-dev
COPY deploy/stack.c /stack.c
RUN gcc -O2 -Wall -Wextra -Werror -shared -fPIC -s -o /stack.so /stack.c

# The tools agents' commands use, and what the terminal program separates projects with: iproute2,
# util-linux and procps. `bun run --cwd server test:terminal` runs the tests on this stage.
FROM fonts AS terminal-tools
ARG SOURCE_DATE_EPOCH
RUN aina-apt install -y --no-install-recommends curl ffmpeg git iproute2 \
		poppler-utils procps python3 python3-pip python3-venv qpdf util-linux \
	&& ln -s /usr/local/bin/bun /usr/local/bin/node
# Where the kernel has no Landlock, /usr is all that the server side of an APP sees, as its `/`
# (server/src/backend/linux.ts). The link makes /usr/… the same path from inside. With it come the parts of /etc
# that programs look things up in, and the devices that keep nothing. `zero` is only to be read: written to, it
# is memory that no process is seen to hold. compose.yaml puts the processes' own folders in /usr/aina.
COPY --from=stack /stack.so /usr/lib/aina/stack.so
RUN ln -s . /usr/usr && mkdir /usr/aina /usr/dev /usr/etc /usr/run /usr/tmp \
	&& cd /etc && cp -a --parents alternatives debian_version fonts group issue issue.net ld.so.cache ld.so.conf \
		ld.so.conf.d localtime mime.types nsswitch.conf os-release passwd perl protocols python3 python3.* services \
		ssl/certs ssl/openssl.cnf /usr/etc/ \
	&& echo /usr/lib/aina/stack.so > /usr/etc/ld.so.preload \
	&& cd /usr/dev && mknod -m 666 null c 1 3 && mknod -m 444 zero c 1 5 && mknod -m 666 full c 1 7 \
	&& mknod -m 666 random c 1 8 && mknod -m 666 urandom c 1 9
# Every project finds these without a network, and none can write to them (server/src/terminal/sandbox.ts).
# Not the lockfile and the other packages' files, which change with dependencies that are not in the kit.
COPY --from=kit-layers /big /opt/aina/kit/node_modules/
COPY --from=kit-layers /opt/aina/kit/node_modules /opt/aina/kit/node_modules
COPY --from=app-kit /opt/aina/kit/app-kit /opt/aina/kit/app-kit
COPY --from=app-kit /opt/aina/kit/sdk /opt/aina/kit/sdk
COPY --from=app-kit /opt/aina/kit/ui /opt/aina/kit/ui
COPY sdk/src /opt/aina/kit/sdk/src
COPY ui/src /opt/aina/kit/ui/src
ENV AINA_TERMINAL_KIT=/opt/aina/kit/app-kit/node_modules

# The terminal program and the one that runs the server side of APPs (docs/decisions/28), for the `terminal`
# service in compose.yaml. One bundled file of Aina's each, like the browser's. They start as root because
# each project, and each backend process, is a system user of its own, and keep only the rights compose.yaml
# lists. The backend program is started again when it ends; the container ends with the terminal program.
FROM terminal-tools AS terminal
COPY --from=build /app/terminal.js /opt/aina/
COPY --from=build /app/backend.js /app/no-proc.js /usr/lib/aina/
ENV NODE_ENV=production
CMD ["sh", "-c", "(while :; do bun /usr/lib/aina/backend.js; sleep 1; done) & exec bun /opt/aina/terminal.js"]

# Aina and Chromium in one container. Not published (docs/decisions/39-images.md): the tests of the browser run in
# it, and those of the server's child processes, for which it is the one with glibc.
FROM browser-base AS single
ARG SOURCE_DATE_EPOCH
USER 0:0
RUN aina-apt install -y --no-install-recommends git && mkdir /data && chown 1000:1000 /data
WORKDIR /app
ENV AINA_DATA=/data PORT=3000
# Before what changes with Aina, so that an update does not fetch it again.
COPY --from=pmtiles /go-pmtiles /usr/local/bin/pmtiles
COPY deploy/licenses/go-pmtiles.txt /usr/local/share/licenses/go-pmtiles/LICENSE
COPY --from=prod-layers /big node_modules/
COPY --from=prod-layers /app/node_modules node_modules
COPY --from=prod-deps /app/server/node_modules server/node_modules
COPY --from=prod-deps /app/sdk/node_modules sdk/node_modules
COPY --from=prod-deps /app/ui/node_modules ui/node_modules
COPY --from=packs /app/server/packs server/packs
COPY --from=sample-packages /app/server/sample-packages server/sample-packages
COPY docker-entrypoint.sh /usr/local/bin/
COPY package.json ./
# What agents read with the read_skill tool.
COPY skills skills
COPY languages/en languages/en
COPY languages/ja languages/ja
COPY languages/zh-CN languages/zh-CN
# sdk and ui are bundled into agent-made pages, with the React they get.
COPY sdk sdk
COPY ui ui
COPY server server
COPY --from=web-layers /leaves web/dist/
COPY --from=web-layers /app/web/dist web/dist
VOLUME /data
EXPOSE 3000
# Long, because a first start with another PUID gives every file away. It counts as healthy as soon as it answers.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10m --retries=3 \
	CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["bun", "server/src/main.ts"]
# The commit this image is of, for the About page: a file, as it is not a setting. Empty when not given. Last,
# so that a new commit makes only this layer anew.
ARG AINA_COMMIT=
RUN printf %s "$AINA_COMMIT" > /app/commit

# What is needed to run the published images with compose, without the source: deploy/publish.sh
# pushes it as aina-deploy, and docs/guide/install.md says how to take the files out of it.
FROM scratch AS deploy
COPY compose.yaml compose.gpu-intel.yaml compose.gpu-nvidia.yaml /aina/
COPY deploy/browser-seccomp.json /aina/deploy/

# Last, so that a plain `docker build .` makes this one.
FROM oven/bun:${BUN_VERSION}-alpine@${BUN_ALPINE_DIGEST} AS aina
ARG ALPINE_REFRESH
ARG SOURCE_DATE_EPOCH
# git keeps the code of agent-made pages. The server runs it only on repos it made itself.
RUN echo "packages as of $ALPINE_REFRESH" && apk upgrade --no-cache && apk add --no-cache su-exec git \
	&& rm -f /var/log/apk.log && mkdir /data && chown 1000:1000 /data
ENV NODE_ENV=production
WORKDIR /app
ENV AINA_DATA=/data PORT=3000
# Before what changes with Aina, so that an update does not fetch it again.
COPY --from=pmtiles /go-pmtiles /usr/local/bin/pmtiles
COPY deploy/licenses/go-pmtiles.txt /usr/local/share/licenses/go-pmtiles/LICENSE
COPY --from=prod-layers /big node_modules/
COPY --from=prod-layers /app/node_modules node_modules
COPY --from=prod-deps /app/server/node_modules server/node_modules
COPY --from=prod-deps /app/sdk/node_modules sdk/node_modules
COPY --from=prod-deps /app/ui/node_modules ui/node_modules
COPY --from=packs /app/server/packs server/packs
COPY --from=sample-packages /app/server/sample-packages server/sample-packages
COPY docker-entrypoint.sh /usr/local/bin/
COPY package.json ./
# What agents read with the read_skill tool.
COPY skills skills
COPY languages/en languages/en
COPY languages/ja languages/ja
COPY languages/zh-CN languages/zh-CN
# sdk and ui are bundled into agent-made pages, with the React they get.
COPY sdk sdk
COPY ui ui
COPY server server
COPY --from=web-layers /leaves web/dist/
COPY --from=web-layers /app/web/dist web/dist
VOLUME /data
EXPOSE 3000
# Long, because a first start with another PUID gives every file away. It counts as healthy as soon as it answers.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10m --retries=3 \
	CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["bun", "server/src/main.ts"]
# The commit this image is of, for the About page: a file, as it is not a setting. Empty when not given. Last,
# so that a new commit makes only this layer anew.
ARG AINA_COMMIT=
RUN printf %s "$AINA_COMMIT" > /app/commit

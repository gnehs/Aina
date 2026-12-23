# syntax=docker/dockerfile:1
ARG BUN_VERSION=1.4.4

# Runs on the machine that builds: what it makes is the same for every kind of processor.
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION}-alpine AS build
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

FROM oven/bun:${BUN_VERSION}-alpine AS prod-deps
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

# The browser program and Chromium, for the `browser` service in compose.yaml. It holds one bundled
# file of Aina's: no server code, no database code. Debian, because Chromium's sandbox, fonts and
# graphics drivers are packaged for it. The Aina image below stays small and has no Chromium.
FROM oven/bun:${BUN_VERSION}-slim AS browser
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates chromium chromium-l10n fonts-noto-cjk fonts-noto-color-emoji \
	&& find /usr/lib/chromium/locales -type f ! -name 'zh-TW*' ! -name 'en-US*' -delete \
	&& rm -rf /var/lib/apt/lists/*
# A second lock on what the program already refuses.
COPY deploy/chromium-policy.json /etc/chromium/policies/managed/aina.json
COPY --from=build /app/browser.js /opt/aina/browser.js
# The real program, not Debian's wrapper script, which adds switches of its own.
ENV NODE_ENV=production HOME=/tmp AINA_CHROMIUM=/usr/lib/chromium/chromium
USER 1000:1000
CMD ["bun", "/opt/aina/browser.js"]

# The same with drivers for Intel and NVIDIA cards, amd64 only. NVIDIA's own files come from the host.
FROM browser AS browser-gpu
USER 0:0
RUN apt-get update \
	&& apt-get install -y --no-install-recommends intel-media-va-driver mesa-va-drivers mesa-vulkan-drivers \
		libgl1-mesa-dri libegl1 libgles2 libvulkan1 vainfo \
	&& rm -rf /var/lib/apt/lists/*
USER 1000:1000

# What APPs are written with: types, tsc, Vite, React, the SDK and the components. For the kind of machine that runs it.
FROM oven/bun:${BUN_VERSION}-slim AS app-kit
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
COPY sdk/src sdk/src
COPY ui/src ui/src
# `aina-dev`, which every project may run.
COPY app-kit/bin app-kit/bin
RUN chmod 755 app-kit/bin/*

# The tools agents' commands use, and what the terminal program separates projects with: iproute2,
# util-linux and procps. `bun run --cwd server test:terminal` runs the tests on this stage.
FROM oven/bun:${BUN_VERSION}-slim AS terminal-tools
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl ffmpeg fonts-noto-cjk git iproute2 \
		poppler-utils procps python3 python3-pip python3-venv qpdf util-linux \
	&& rm -rf /var/lib/apt/lists/* \
	&& ln -s /usr/local/bin/bun /usr/local/bin/node
# Every project finds these without a network, and none can write to them (server/src/terminal/sandbox.ts).
COPY --from=app-kit /opt/aina/kit /opt/aina/kit
ENV AINA_TERMINAL_KIT=/opt/aina/kit/app-kit/node_modules

# The terminal program, for the `terminal` service in compose.yaml. One bundled file of Aina's, like the
# browser's. It starts as root because each project is a system user of its own, and keeps only the
# rights compose.yaml lists.
FROM terminal-tools AS terminal
COPY --from=build /app/terminal.js /opt/aina/terminal.js
ENV NODE_ENV=production
CMD ["bun", "/opt/aina/terminal.js"]

# Aina and Chromium in one container, for people without compose. Less separated: see docs/guide/browser.md.
FROM browser AS single
USER 0:0
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV AINA_DATA=/data PORT=3000
COPY --from=prod-deps /app/node_modules node_modules
COPY package.json ./
COPY server server
COPY --from=prod-deps /app/server/node_modules server/node_modules
COPY sdk sdk
COPY --from=prod-deps /app/sdk/node_modules sdk/node_modules
COPY ui ui
COPY --from=prod-deps /app/ui/node_modules ui/node_modules
COPY --from=build /app/web/dist web/dist
# What agents read with the read_skill tool.
COPY skills skills
COPY docker-entrypoint.sh /usr/local/bin/
RUN mkdir /data && chown 1000:1000 /data
VOLUME /data
EXPOSE 3000
# Long, because a first start with another PUID gives every file away. It counts as healthy as soon as it answers.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10m --retries=3 \
	CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["bun", "server/src/main.ts"]

# Last, so that a plain `docker build .` makes this one.
FROM oven/bun:${BUN_VERSION}-alpine AS aina
# git keeps the code of agent-made pages. The server runs it only on repos it made itself.
RUN apk add --no-cache su-exec git
WORKDIR /app
ENV NODE_ENV=production AINA_DATA=/data PORT=3000
COPY --from=prod-deps /app/node_modules node_modules
COPY package.json ./
COPY server server
COPY --from=prod-deps /app/server/node_modules server/node_modules
# Bundled into agent-made pages, with the React they get.
COPY sdk sdk
COPY --from=prod-deps /app/sdk/node_modules sdk/node_modules
COPY ui ui
COPY --from=prod-deps /app/ui/node_modules ui/node_modules
COPY --from=build /app/web/dist web/dist
# What agents read with the read_skill tool.
COPY skills skills
COPY docker-entrypoint.sh /usr/local/bin/
RUN mkdir /data && chown 1000:1000 /data
VOLUME /data
EXPOSE 3000
# Long, because a first start with another PUID gives every file away. It counts as healthy as soon as it answers.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10m --retries=3 \
	CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["bun", "server/src/main.ts"]

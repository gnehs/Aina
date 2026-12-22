# syntax=docker/dockerfile:1
ARG BUN_VERSION=1.4.4

FROM oven/bun:${BUN_VERSION}-alpine AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY server/package.json server/
COPY sdk/package.json sdk/
COPY web/package.json web/
COPY patches patches
RUN bun install --frozen-lockfile
COPY web web
# The web app shares pure rules with the server (web/src imports from server/src).
COPY server server
RUN bun run build:web

FROM oven/bun:${BUN_VERSION}-alpine AS prod-deps
WORKDIR /app
COPY package.json bun.lock ./
COPY server/package.json server/
COPY sdk/package.json sdk/
COPY web/package.json web/
COPY patches patches
RUN bun install --frozen-lockfile --production --filter @aina/server --filter @aina/sdk

FROM oven/bun:${BUN_VERSION}-alpine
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
COPY --from=build /app/web/dist web/dist
COPY docker-entrypoint.sh /usr/local/bin/
RUN mkdir /data && chown 1000:1000 /data
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
	CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["bun", "server/src/main.ts"]

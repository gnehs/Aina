#!/bin/sh
# Installs the published images the way docs/guide/install.md says, in a folder of its own, and starts all
# three services: publish.yml does this before it gives the images the tags people follow.
#
#   AINA_IMAGES=ghcr.io/<owner>/ AINA_TAG=sha-<commit>-amd64 deploy/smoke.sh
#
# Passes when aina is healthy and the browser and the terminal both say they are ready. It removes the
# containers and volumes it made. AINA_PORT: another port than 3000.
set -eu
: "${AINA_IMAGES:?}" "${AINA_TAG:?}"

dir="$(mktemp -d)"
files="aina-smoke-files-$$"
started=''

# Why a container would not start on this machine and does elsewhere: Chromium's sandbox and the
# terminal's separation need what a host's kernel, AppArmor and Docker may refuse.
explain() {
	echo '--- containers'
	docker compose ps -a || true
	docker compose logs --no-color --tail 200 || true
	echo '--- host'
	uname -rm
	for k in kernel.unprivileged_userns_clone kernel.apparmor_restrict_unprivileged_userns user.max_user_namespaces; do
		sysctl "$k" 2>/dev/null || echo "$k: not there"
	done
	docker version --format 'docker {{.Server.Version}}' || true
	docker info --format '{{.SecurityOptions}}' || true
	echo '--- what AppArmor or seccomp refused'
	{ sudo -n dmesg 2>/dev/null || dmesg 2>/dev/null || true; } | grep -iE 'apparmor=.?DENIED|type=1326|userns' | tail -n 40 || true
}

finish() {
	code=$?
	if [ -n "$started" ]; then
		[ "$code" = 0 ] || explain
		docker compose down --volumes --remove-orphans || true
	fi
	docker rm -f "$files" >/dev/null 2>&1 || true
	rm -rf "$dir"
	exit "$code"
}
trap finish EXIT

fail() {
	echo "::error::$1"
	exit 1
}

cd "$dir"
docker create --pull always --name "$files" "${AINA_IMAGES}aina-deploy:$AINA_TAG" - >/dev/null
docker cp "$files:/aina/." .
cat >.env <<EOF
COMPOSE_PROJECT_NAME=aina-smoke
AINA_REGISTRY=$AINA_IMAGES
AINA_TAG=$AINA_TAG
AINA_PORT=${AINA_PORT:-3000}
COMPOSE_PROFILES=browser,terminal
EOF

started=1
docker compose pull --quiet
docker compose up -d --no-build --wait --wait-timeout 300 ||
	fail 'compose could not start the three services. The logs and the state of the host are below.'

# "program ready" or "program: not offered, <why>": browser/host.ts, terminal/host.ts and backend/host.ts.
# The backend program runs in the terminal's container.
for program in browser:browser terminal:terminal terminal:backend; do
	service="${program%:*}" part="${program#*:}" tries=60
	until docker compose logs --no-color "$service" | grep -q "$part program ready"; do
		why="$(docker compose logs --no-color "$service" | grep -m 1 "$part program: not offered" || true)"
		[ -z "$why" ] || fail "the $part is not offered on this machine: $why"
		tries=$((tries - 1))
		[ "$tries" -gt 0 ] || fail "the $part did not say it is ready within two minutes."
		sleep 2
	done
	echo "$part: ready"
done
echo 'aina: healthy'

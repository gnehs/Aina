#!/bin/sh
# Moves what the Dockerfile pins to today: Debian and Alpine packages, with their security updates, and
# the newest build of the oven/bun images of the same Bun version. Run it, then commit the Dockerfile.
# Images that hold a changed package get a new layer, which the next update downloads.
set -eu
cd "$(dirname "$0")/.."

version="$(sed -n 's/^ARG BUN_VERSION=//p' Dockerfile)"
digest() {
	docker buildx imagetools inspect "oven/bun:$version-$1" | sed -n 's/^Digest: *//p'
}
alpine="$(digest alpine)"
slim="$(digest slim)"
[ -n "$alpine" ] && [ -n "$slim" ]

sed -e "s/^ARG BUN_ALPINE_DIGEST=.*/ARG BUN_ALPINE_DIGEST=$alpine/" \
	-e "s/^ARG BUN_SLIM_DIGEST=.*/ARG BUN_SLIM_DIGEST=$slim/" \
	-e "s/^ARG DEBIAN_SNAPSHOT=.*/ARG DEBIAN_SNAPSHOT=$(date -u +%Y%m%dT000000Z)/" \
	-e "s/^ARG ALPINE_REFRESH=.*/ARG ALPINE_REFRESH=$(date -u +%Y-%m-%d)/" \
	Dockerfile > Dockerfile.new
mv Dockerfile.new Dockerfile
git diff --stat Dockerfile

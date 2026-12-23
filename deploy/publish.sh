#!/bin/sh
# Builds the images and pushes them, so that the layers that did not change keep their digests. The
# workflow in .github/workflows/publish.yml runs this, and it runs the same way by hand.
#
#   deploy/publish.sh build amd64          pushes every image as <name>:sha-<commit>-amd64
#   deploy/publish.sh tag main 1.2.3 ...   gives that commit's images these tags, for AINA_ARCHES
#
# AINA_IMAGES   where to, with the slash: ghcr.io/<owner>/
# AINA_COMMIT   the commit the images are of
# AINA_ARCHES   the processors `tag` joins, "amd64" or "amd64 arm64"
# AINA_CACHE    off: no build cache in the registry
# AINA_BUILDER  a buildx builder of the docker-container driver, if not the current one
set -eu

cd "$(dirname "$0")/.."
: "${AINA_IMAGES:?}" "${AINA_COMMIT:?}"
commit="sha-$(printf %.12s "$AINA_COMMIT")"

# The time files get in the images is written in the Dockerfile, so every build has the same one. It has
# to be passed as well: that is what tells the exporter.
epoch="$(sed -n 's/^ARG SOURCE_DATE_EPOCH=//p' Dockerfile)"

# <name> <stage> <processors, or nothing for all>
images='aina aina
aina-browser browser
aina-terminal terminal
aina-single single
aina-browser-gpu browser-gpu amd64
aina-deploy deploy amd64'

has() { [ -z "$1" ] || [ "$1" = "$2" ]; }

build() {
	arch="$1"
	echo "$images" | while read -r name stage only; do
		has "$only" "$arch" || continue
		# The files for compose are the same for every processor, and nothing runs while they are built.
		platform="linux/$arch"
		[ "$stage" != deploy ] || platform=linux/amd64,linux/arm64
		cache="${AINA_IMAGES}aina-cache:$name-$arch"
		set -- --target "$stage" --platform "$platform" --provenance=mode=min --build-arg "SOURCE_DATE_EPOCH=$epoch" \
			--label "org.opencontainers.image.revision=$AINA_COMMIT" \
			--output "type=image,name=${AINA_IMAGES}$name:$commit-$arch,push=true,rewrite-timestamp=true"
		if [ -n "${GITHUB_REPOSITORY:-}" ]; then
			set -- "$@" --label "org.opencontainers.image.source=https://github.com/$GITHUB_REPOSITORY"
		fi
		if [ "${AINA_CACHE:-}" != off ]; then
			set -- "$@" --cache-from "type=registry,ref=$cache" --cache-to "type=registry,ref=$cache,mode=max"
		fi
		[ -z "${AINA_BUILDER:-}" ] || set -- "$@" --builder "$AINA_BUILDER"
		echo "== $name ($arch)"
		docker buildx build "$@" . </dev/null
	done
}

# Last, and only once every image of the commit is there: the tags people follow never name a half.
tag() {
	: "${AINA_ARCHES:?}"
	echo "$images" | while read -r name _ only; do
		from=''
		for arch in $AINA_ARCHES; do
			has "$only" "$arch" && from="$from ${AINA_IMAGES}$name:$commit-$arch"
		done
		[ -n "$from" ] || continue
		to="-t ${AINA_IMAGES}$name:$commit"
		for t in "$@"; do to="$to -t ${AINA_IMAGES}$name:$t"; done
		# shellcheck disable=SC2086
		docker buildx imagetools create $to $from </dev/null
	done
}

case "${1:-}" in
build) build "${2:?amd64 or arm64}" ;;
tag) shift && tag "$@" ;;
*) echo "usage: $0 build <amd64|arm64> | tag <tag>..." >&2 && exit 2 ;;
esac

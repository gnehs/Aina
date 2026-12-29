#!/bin/sh
# Builds the images and pushes them, so that the layers that did not change keep their digests. The
# workflow in .github/workflows/publish.yml runs this, and it runs the same way by hand.
#
#   deploy/publish.sh date                  prints the date whose packages a build takes today
#   deploy/publish.sh plan amd64 arm64      prints what there is to build for these, as JSON: [{arch, name}]
#   deploy/publish.sh build amd64 [aina]    pushes every image, or only that one, as <name>:sha-<commit>-amd64
#   deploy/publish.sh like amd64 aina       prints what makes a `docker build` find that image's packages in the cache
#   deploy/publish.sh tag main 1.2.3 ...    tags that commit's images sha-<commit>, sha-<commit>-<date> and these
#
# AINA_IMAGES         where to, with the slash: ghcr.io/<owner>/
# AINA_COMMIT         the commit the images are of
# AINA_PACKAGES_DATE  YYYY-MM-DD of the Debian and Alpine packages. Without it, the last Monday (UTC), so
#                     the builds of one week share their layers and each week takes the security updates.
# AINA_ARCHES         the processors `tag` joins, "amd64" or "amd64 arm64"
# AINA_CACHE          off: no build cache in the registry
# AINA_BUILDER        a buildx builder of the docker-container driver, if not the current one
set -eu

cd "$(dirname "$0")/.."

# 1970-01-01 was a Thursday. GNU date reads seconds with -d @, the BSD one with -r.
last_monday() {
	day=$(($(date -u +%s) / 86400))
	at=$(((day - (day + 3) % 7) * 86400))
	date -u -d "@$at" +%Y-%m-%d 2>/dev/null || date -u -r "$at" +%Y-%m-%d
}
packages="${AINA_PACKAGES_DATE:-$(last_monday)}"
stamp="$(echo "$packages" | tr -d -)"

# <name> <stage> <processors, or nothing for all>
images='aina aina
aina-browser browser
aina-terminal terminal
aina-single single
aina-browser-gpu browser-gpu amd64
aina-deploy deploy amd64'

has() { [ -z "$1" ] || [ "$1" = "$2" ]; }

# Each can be built on a machine of its own: what two images share comes out the same on both.
plan() {
	list=''
	for arch in "$@"; do
		for name in $(echo "$images" | awk -v arch="$arch" '$3 == "" || $3 == arch { print $1 }'); do
			list="$list${list:+,}{\"arch\":\"$arch\",\"name\":\"$name\"}"
		done
	done
	echo "[$list]"
}

# Names what the layers worth keeping are made from: the packages. Writing the cache takes nearly half
# of a build, so it is written once for each of these, and a build that finds it there only reads it. What
# comes after, Aina's own code, is different in every build anyway.
packages_key() {
	{ echo "$packages" && git ls-files -s -- Dockerfile bun.lock patches deploy app-kit '*package.json'; } |
		git hash-object --stdin | cut -c1-12
}

# The cache of these packages, or nothing when no build has written it yet.
written() {
	keyed="$1-$(packages_key)"
	! docker buildx imagetools inspect "$keyed" >/dev/null 2>&1 </dev/null || echo "$keyed"
}

dated() { echo "--build-arg DEBIAN_SNAPSHOT=${stamp}T000000Z --build-arg ALPINE_REFRESH=$packages"; }

# For the tests in containers, which build images of their own (server/src/testing/docker.ts). It only reads.
like() {
	cache="${AINA_IMAGES:?}aina-cache:$2-$1"
	from="$(written "$cache")"
	echo "$(dated) --cache-from type=registry,ref=${from:-$cache}"
}

build() {
	arch="$1"
	one="${2:-}"
	if [ -n "$one" ] && ! plan "$arch" | grep -qF "\"$one\""; then
		echo "there is no image $one for $arch" >&2
		exit 2
	fi
	# The time files get in the images is written in the Dockerfile, so every build has the same one. It
	# has to be passed as well: that is what tells the exporter.
	epoch="$(sed -n 's/^ARG SOURCE_DATE_EPOCH=//p' Dockerfile)"
	echo "$images" | while read -r name stage only; do
		has "$only" "$arch" || continue
		has "$one" "$name" || continue
		# The files for compose are the same for every processor, and nothing runs while they are built.
		platform="linux/$arch"
		[ "$stage" != deploy ] || platform=linux/amd64,linux/arm64
		cache="${AINA_IMAGES}aina-cache:$name-$arch"
		# shellcheck disable=SC2046
		set -- --target "$stage" --platform "$platform" --build-arg "SOURCE_DATE_EPOCH=$epoch" $(dated) \
			--output "type=image,name=${AINA_IMAGES}$name:$commit-$arch,push=true,rewrite-timestamp=true"
		# What says which commit a build is of makes it another image even when no file changed, and compose
		# then makes the container anew. Only Aina's own carry it: the browser and the terminal stay running.
		case "$name" in
		aina | aina-single)
			set -- "$@" --build-arg "AINA_COMMIT=$AINA_COMMIT" --provenance=mode=min --label "org.opencontainers.image.revision=$AINA_COMMIT" \
				--label "io.github.aina.packages-date=$stamp"
			;;
		*) set -- "$@" --provenance=false ;;
		esac
		if [ -n "${GITHUB_REPOSITORY:-}" ]; then
			set -- "$@" --label "org.opencontainers.image.source=https://github.com/$GITHUB_REPOSITORY"
		fi
		if [ "${AINA_CACHE:-}" != off ]; then
			from="$(written "$cache")"
			if [ -n "$from" ]; then
				set -- "$@" --cache-from "type=registry,ref=$from"
			else
				# The one without a key is the newest there is: what other packages left as it was comes from it.
				set -- "$@" --cache-from "type=registry,ref=$cache" \
					--cache-to "type=registry,ref=$cache-$(packages_key),mode=max" --cache-to "type=registry,ref=$cache,mode=max"
			fi
		fi
		[ -z "${AINA_BUILDER:-}" ] || set -- "$@" --builder "$AINA_BUILDER"
		echo "== $name ($arch, packages of $packages)"
		docker buildx build "$@" . </dev/null
	done
}

# Last, and only once every image of the commit is there: the tags people follow never name a half.
# sha-<commit>-<date> stays on these images when a later week builds the same commit again. All at once, so
# that the tags name some new and some old images for as short as can be.
tag() {
	: "${AINA_ARCHES:?}"
	under_way=''
	while read -r name _ only; do
		from=''
		for arch in $AINA_ARCHES; do
			has "$only" "$arch" && from="$from ${AINA_IMAGES}$name:$commit-$arch"
		done
		[ -n "$from" ] || continue
		to="-t ${AINA_IMAGES}$name:$commit -t ${AINA_IMAGES}$name:$commit-$stamp"
		for t in "$@"; do to="$to -t ${AINA_IMAGES}$name:$t"; done
		# shellcheck disable=SC2086
		docker buildx imagetools create $to $from </dev/null &
		under_way="$under_way $!"
	done <<-END
		$images
	END
	failed=0
	for each in $under_way; do wait "$each" || failed=1; done
	return $failed
}

named() {
	: "${AINA_IMAGES:?}" "${AINA_COMMIT:?}"
	commit="sha-$(printf %.12s "$AINA_COMMIT")"
}

case "${1:-}" in
date) echo "$packages" ;;
plan) : "${2:?amd64 or arm64}" && shift && plan "$@" ;;
build) named && build "${2:?amd64 or arm64}" "${3:-}" ;;
like) like "${2:?amd64 or arm64}" "${3:?which image}" ;;
tag) shift && named && tag "$@" ;;
*) echo "usage: $0 date | plan <amd64|arm64>... | build <amd64|arm64> [<image>] | like <amd64|arm64> <image> | tag [<tag>...]" >&2 && exit 2 ;;
esac

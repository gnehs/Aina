#!/bin/sh
# Prints the notes of a version's GitHub release: docs/releases/<version>.md in English, then the same in
# Traditional Chinese from docs/releases/zh-TW/, folded, each with how to upgrade to it. The
# workflow in .github/workflows/publish.yml runs this, and it runs the same way by hand, also for a version
# not tagged yet:
#
#   deploy/release-notes.sh v0.2.0          the notes of that tag
#   deploy/release-notes.sh v0.2.0 HEAD     the same, as if HEAD were tagged v0.2.0
#
# Fails when the version has no notes in either language, or when the root package.json of the commit does not
# say that version: it is what Aina says of itself. Versions up to 0.3.0 were tagged before it said one.
# How they are written is in CLAUDE.md.
#
# GITHUB_REPOSITORY   where the links go, gnehs/Aina if not set
set -eu

cd "$(dirname "$0")/.."

tag="${1:?usage: deploy/release-notes.sh <tag> [commit]}"
at="${2:-$tag}"
version="${tag#v}"
english="docs/releases/$version.md"
chinese="docs/releases/zh-TW/$version.md"
url="https://github.com/${GITHUB_REPOSITORY:-gnehs/Aina}"

for notes in "$english" "$chinese"; do
	if [ ! -s "$notes" ]; then
		echo "::error::$notes is missing. Write it, commit it and tag that commit." >&2
		exit 1
	fi
done
git rev-parse -q --verify "$at^{commit}" >/dev/null || {
	echo "there is no $at" >&2
	exit 2
}

said="$(git show "$at:package.json" 2>/dev/null | sed -n 's/^  "version": "\([^"]*\)",*$/\1/p')"
case "$said:$version" in
"$version:$version" | :0.[12].* | :0.3.0 | :0.3.0-*) ;;
*)
	echo "::error::package.json of $at says version ${said:-nothing}, not $version. Set it, commit it and tag that commit." >&2
	exit 1
	;;
esac

# The version before. One that people are to use is compared with the last such one, not with its own betas.
case "$version" in
*-*) before="$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$at^" 2>/dev/null || true)" ;;
*) before="$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' "$at^" 2>/dev/null || true)" ;;
esac

# What the aina-deploy image holds (Dockerfile), which people keep a copy of.
files=
if [ -n "$before" ] && ! git diff --quiet "$before" "$at" -- compose.yaml 'compose.gpu-*.yaml' deploy/browser-seccomp.json; then
	files=changed
fi

# How to get there from the version before, in both languages. The first version has none. Links are to main
# here, where languages/links.ts sees that they go somewhere, and to the version itself in what is printed.
# shellcheck disable=SC2016 # The backticks are Markdown.
upgrade() {
	[ -n "$before" ] || return 0
	case "$1" in
	en)
		printf '\n## Upgrade\n\n'
		[ -z "$files" ] || printf '**`compose.yaml` or a file it needs has changed. First take them out again as in [step 2 of the installation](https://github.com/gnehs/Aina/blob/main/docs/guide/install.md#use-the-published-images).**\n\n'
		printf 'Set `AINA_TAG` in `.env` to `%s`, then run `docker compose pull && docker compose up -d`. See [Upgrading and going back](https://github.com/gnehs/Aina/blob/main/docs/guide/install.md#upgrading).\n' "$version"
		;;
	zh-TW)
		printf '\n## 升級\n\n'
		[ -z "$files" ] || printf '**`compose.yaml` 或它要的檔案有改，先照[安裝的第 2 步](https://github.com/gnehs/Aina/blob/main/docs/guide/zh-TW/install.md#用發佈好的映像)重新取出。**\n\n'
		printf '把 `.env` 的 `AINA_TAG` 改成 `%s`，再執行 `docker compose pull && docker compose up -d`。見[升級和退回舊版](https://github.com/gnehs/Aina/blob/main/docs/guide/zh-TW/install.md#升級)。\n' "$version"
		;;
	esac
}
of_this_version() {
	sed "s|https://github.com/gnehs/Aina/blob/main/|$url/blob/$tag/|g"
}

cat "$english"
upgrade en | of_this_version
printf '\n<details>\n<summary>繁體中文</summary>\n\n'
cat "$chinese"
upgrade zh-TW | of_this_version
printf '\n</details>\n'
[ -z "$before" ] || printf '\n**Full changelog**: %s/compare/%s...%s\n' "$url" "$before" "$tag"

#!/bin/sh
set -eu

# Started as root: make /data writable for PUID:PGID, then drop to that user.
# Started with `user:` or `--user`: nothing to fix, run as given.
if [ "$(id -u)" = "0" ]; then
	uid="${PUID:-1000}"
	gid="${PGID:-1000}"
	if [ "$uid" = "0" ] || [ "$gid" = "0" ]; then
		echo "aina: PUID and PGID must not be 0 (root)" >&2
		exit 1
	fi
	mkdir -p "$AINA_DATA"
	if [ "$(stat -c '%u:%g' "$AINA_DATA")" != "$uid:$gid" ]; then
		# -h: a link is given away itself, never what it points to. Commands can leave links in /data/workspaces.
		chown -Rh "$uid:$gid" "$AINA_DATA"
	fi
	# Alpine has su-exec, Debian has setpriv.
	if command -v su-exec >/dev/null; then
		exec su-exec "$uid:$gid" "$@"
	fi
	exec setpriv --reuid "$uid" --regid "$gid" --clear-groups "$@"
fi

exec "$@"

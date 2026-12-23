#!/bin/sh
# Started as root: gives /data to PUID:PGID, then becomes that user. Started with `user:` or `--user`:
# nothing is given to anyone. Either way UMASK is set, and what is wrong is said before the server starts.
set -eu

say() { echo "aina：$*"; }
stop() {
	say "$*" >&2
	exit 1
}

# Every project in the terminal is a user of its own, 20000 to 39999, and two more try the locks
# (server/src/terminal/users.ts). 40000 to 59999 are for the backends of APPs (decision 28). With one of
# these numbers aina would be one of them, and they could read what is aina's.
free() {
	if [ "$2" -ge 19998 ] && [ "$2" -le 59999 ]; then
		stop "$1 不能是 ${2}：19998 到 59999 留給終端機裡的專案，用了會讓專案讀得到不屬於它的檔案。請改用別的編號。"
	fi
}
number() {
	case "$2" in
	*[!0-9]* | ???????????*) stop "$1 是「${2}」，要填使用者或群組的編號，只能是數字。在主機上執行「id 使用者名稱」可以查到。" ;;
	0*) stop "$1 是「${2}」，不能是 0（root），也不能用 0 開頭。在主機上執行「id 使用者名稱」可以查到自己的編號。" ;;
	esac
	[ "$2" -le 2147483647 ] || stop "$1 是「${2}」，這個編號太大。"
	free "$1" "$2"
}

data="${AINA_DATA%/}"
mask="${UMASK:-022}"
case "$mask" in
0[0-7][0-7] | 00[0-7][0-7]) ;;
*) stop "UMASK 是「${mask}」，要填 0 開頭的三位八進位數字，例如 022 或 002。第一位一定是 0，不然 Aina 讀不到自己寫的檔案。" ;;
esac

if [ "$(id -u)" != "0" ]; then
	uid=$(id -u)
	gid=$(id -g)
	free "--user（或 user:）的使用者" "$uid"
	free "--user（或 user:）的群組" "$gid"
	say "以使用者 ${uid}、群組 $gid 執行（來自 --user 或 user:，PUID 和 PGID 沒有作用），UMASK 是 ${mask}。"
	say "$data 屬於 $(stat -c '%u:%g' "$data" 2>/dev/null || echo '不明')，這樣啟動時不會改擁有者。"
	if [ ! -w "$data" ] || [ ! -x "$data" ]; then
		stop "使用者 $uid 不能寫入 ${data}。請在主機上把這個資料夾給 ${uid}:${gid}，或拿掉 --user，改設 PUID 和 PGID。"
	fi
	for dir in /run/aina-browser /run/aina-terminal; do
		if [ -d "$dir" ] && [ ! -x "$dir" ]; then
			say "進不去 ${dir}，瀏覽器或終端機會連不上。請拿掉 --user（或 user:），改設 PUID 和 PGID。" >&2
		fi
	done
	umask "$mask"
	exec "$@"
fi

uid="${PUID:-1000}"
gid="${PGID:-1000}"
number PUID "$uid"
number PGID "$gid"
mkdir -p "$data"
say "以使用者 ${uid}、群組 $gid 執行（PUID、PGID），UMASK 是 ${mask}。"

# What is in here and not aina's. The work folders of projects belong to the projects: only the terminal
# program gives those away. Folders that cannot be looked into show up as what `find` says of them, and
# what a browser deletes in the meantime does not count.
others() {
	find "$data" -path "$data/workspaces/*" -prune -o \( ! -user "$uid" -o ! -group "$gid" \) -print 2>&1 |
		grep -v 'No such file or directory$' || :
}
# Looked for at every start, not only when /data itself is someone else's: the last time may have ended halfway.
count=$(others | wc -l)
if [ "$count" -eq 0 ]; then
	say "$data 屬於 $(stat -c '%u:%g' "$data")，不用改擁有者。"
else
	say "$data 目前屬於 $(stat -c '%u:%g' "$data")，裡面有 $((count)) 個檔案或資料夾要改成 ${uid}:${gid}，正在處理。檔案多時要幾分鐘，請不要中斷。"
	left=$count
	for _ in 1 2 3; do
		# -h: a link is given away itself, never what it points to.
		find "$data" -path "$data/workspaces/*" -prune -o \( ! -user "$uid" -o ! -group "$gid" \) \
			-exec chown -h "$uid:$gid" {} + 2>/dev/null || :
		left=$(others | wc -l)
		[ "$left" -ne 0 ] || break
	done
	if [ "$left" -ne 0 ]; then
		say "還有 $((left)) 個改不了，例如：$(others | head -n 1)" >&2
		say "可能的原因：$data 在網路磁碟（NFS、SMB）或不支援擁有者的磁碟上，或容器少了 CHOWN、DAC_OVERRIDE 權限。" >&2
		stop "請把資料放到本機磁碟，或用 --user 指定目前的擁有者來啟動。Aina 沒有啟動。改好之後再啟動，會從沒改完的地方繼續。"
	fi
	say "擁有者改好了。"
fi

# In memory and shared with the browser's and the terminal's container. They stay when PUID changes.
for dir in /run/aina-browser /run/aina-terminal; do
	[ ! -d "$dir" ] || chown -Rh "$uid:$gid" "$dir" || say "改不了 $dir 的擁有者，瀏覽器或終端機會連不上。" >&2
done

umask "$mask"
# Alpine has su-exec, Debian has setpriv.
if command -v su-exec >/dev/null; then
	exec su-exec "$uid:$gid" "$@"
fi
exec setpriv --reuid "$uid" --regid "$gid" --clear-groups "$@"

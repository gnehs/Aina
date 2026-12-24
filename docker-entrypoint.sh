#!/bin/sh
# Started as root: gives /data to PUID:PGID, then becomes that user. Started with `user:` or `--user`:
# nothing is given to anyone. Either way UMASK is set, and what is wrong is said before the server starts.
set -eu

# In the language of the environment (docs/decisions/59). The setting is in a database, which nothing here opens.
case "$(printf '%s' "${AINA_LANGUAGE:-${LC_ALL:-${LANG:-}}}" | tr 'A-Z_' 'a-z-')" in
en | en-* | en.*) language=en ;;
ja | ja-* | ja.*) language=ja ;;
zh-tw* | zh-hk* | zh-mo* | zh-hant*) language=zh-TW ;;
zh | zh-* | zh.*) language=zh-CN ;;
*) language=zh-TW ;;
esac
# `words <what> <its arguments>`. languages/entrypoint.test.ts checks that every language has them all.
words() {
	what="$1"
	shift
	case "$language" in
	zh-TW)
		case "$what" in
		reserved) echo "${1} 不能是 ${2}：19998 到 59999 留給終端機裡的專案，用了會讓專案讀得到不屬於它的檔案。請改用別的編號。" ;;
		not_number) echo "${1} 是「${2}」，要填使用者或群組的編號，只能是數字。在主機上執行「id 使用者名稱」可以查到。" ;;
		zero) echo "${1} 是「${2}」，不能是 0（root），也不能用 0 開頭。在主機上執行「id 使用者名稱」可以查到自己的編號。" ;;
		too_big) echo "${1} 是「${2}」，這個編號太大。" ;;
		bad_mask) echo "UMASK 是「${1}」，要填 0 開頭的三位八進位數字，例如 022 或 002。第一位一定是 0，不然 Aina 讀不到自己寫的檔案。" ;;
		user_option) echo "--user（或 user:）的使用者" ;;
		group_option) echo "--user（或 user:）的群組" ;;
		runs_given) echo "以使用者 ${1}、群組 ${2} 執行（來自 --user 或 user:，PUID 和 PGID 沒有作用），UMASK 是 ${3}。" ;;
		unknown) echo "不明" ;;
		kept) echo "${1} 屬於 ${2}，這樣啟動時不會改擁有者。" ;;
		not_writable) echo "使用者 ${1} 不能寫入 ${2}。請在主機上把這個資料夾給 ${1}:${3}，或拿掉 --user，改設 PUID 和 PGID。" ;;
		no_entry) echo "進不去 ${1}，瀏覽器或終端機會連不上。請拿掉 --user（或 user:），改設 PUID 和 PGID。" ;;
		runs) echo "以使用者 ${1}、群組 ${2} 執行（PUID、PGID），UMASK 是 ${3}。" ;;
		owned) echo "${1} 屬於 ${2}，不用改擁有者。" ;;
		giving) echo "${1} 目前屬於 ${2}，裡面有 ${3} 個檔案或資料夾要改成 ${4}，正在處理。檔案多時要幾分鐘，請不要中斷。" ;;
		left) echo "還有 ${1} 個改不了，例如：${2}" ;;
		left_why) echo "可能的原因：${1} 在網路磁碟（NFS、SMB）或不支援擁有者的磁碟上，或容器少了 CHOWN、DAC_OVERRIDE 權限。" ;;
		left_do) echo "請把資料放到本機磁碟，或用 --user 指定目前的擁有者來啟動。Aina 沒有啟動。改好之後再啟動，會從沒改完的地方繼續。" ;;
		given) echo "擁有者改好了。" ;;
		not_given) echo "改不了 ${1} 的擁有者，瀏覽器或終端機會連不上。" ;;
		esac
		;;
	en)
		case "$what" in
		reserved) echo "${1} can’t be ${2}: 19998 to 59999 are kept for the projects in the terminal, and a project could then read files that aren’t its own. Use another number." ;;
		not_number) echo "${1} is “${2}”. It has to be the number of a user or a group, digits only. Run “id <username>” on the host to find it." ;;
		zero) echo "${1} is “${2}”. It can’t be 0 (root) or start with 0. Run “id <username>” on the host to find your own number." ;;
		too_big) echo "${1} is “${2}”. That number is too big." ;;
		bad_mask) echo "UMASK is “${1}”. It has to be three octal digits that start with 0, such as 022 or 002. Without the 0, Aina couldn’t read the files it writes." ;;
		user_option) echo "The user of --user (or user:)" ;;
		group_option) echo "The group of --user (or user:)" ;;
		runs_given) echo "Running as user ${1} and group ${2} (from --user or user:, so PUID and PGID have no effect). UMASK is ${3}." ;;
		unknown) echo "unknown" ;;
		kept) echo "${1} belongs to ${2}. Started this way, its owner isn’t changed." ;;
		not_writable) echo "User ${1} can’t write to ${2}. Give this folder to ${1}:${3} on the host, or leave out --user and set PUID and PGID." ;;
		no_entry) echo "Can’t get into ${1}, so the browser or the terminal won’t connect. Leave out --user (or user:) and set PUID and PGID." ;;
		runs) echo "Running as user ${1} and group ${2} (PUID, PGID). UMASK is ${3}." ;;
		owned) echo "${1} belongs to ${2}. Nothing to change." ;;
		giving) echo "${1} belongs to ${2} now, and ${3} files or folders in it have to go to ${4}. Changing them. With many files this takes a few minutes, so please don’t interrupt it." ;;
		left) echo "${1} couldn’t be changed, for example: ${2}" ;;
		left_why) echo "Possible reasons: ${1} is on a network drive (NFS, SMB) or on a disk without owners, or the container lacks CHOWN and DAC_OVERRIDE." ;;
		left_do) echo "Put the data on a local disk, or start with --user and the current owner. Aina didn’t start. Start it again when that’s done, and it goes on from where it stopped." ;;
		given) echo "The owner is changed." ;;
		not_given) echo "Couldn’t change the owner of ${1}, so the browser or the terminal won’t connect." ;;
		esac
		;;
	ja)
		case "$what" in
		reserved) echo "${1} を ${2} にはできません。19998〜59999 はターミナルのプロジェクト用で、使うとプロジェクトが自分のものでないファイルを読めてしまいます。別の番号にしてください。" ;;
		not_number) echo "${1} が「${2}」になっています。ユーザーかグループの番号を数字だけで指定してください。ホストで「id ユーザー名」を実行すると確認できます。" ;;
		zero) echo "${1} が「${2}」になっています。0（root）や 0 で始まる番号は使えません。ホストで「id ユーザー名」を実行すると自分の番号を確認できます。" ;;
		too_big) echo "${1} が「${2}」になっています。番号が大きすぎます。" ;;
		bad_mask) echo "UMASK が「${1}」になっています。022 や 002 のように、0 で始まる3桁の8進数を指定してください。先頭が 0 でないと、Aina が自分で書いたファイルを読めません。" ;;
		user_option) echo "--user（または user:）のユーザー" ;;
		group_option) echo "--user（または user:）のグループ" ;;
		runs_given) echo "ユーザー ${1}、グループ ${2} で実行します（--user または user: の指定。PUID と PGID は無効）。UMASK は ${3} です。" ;;
		unknown) echo "不明" ;;
		kept) echo "${1} の所有者は ${2} です。この起動方法では所有者を変更しません。" ;;
		not_writable) echo "ユーザー ${1} は ${2} に書き込めません。ホストでこのフォルダーの所有者を ${1}:${3} にするか、--user をやめて PUID と PGID を設定してください。" ;;
		no_entry) echo "${1} に入れないため、ブラウザかターミナルに接続できません。--user（または user:）をやめて PUID と PGID を設定してください。" ;;
		runs) echo "ユーザー ${1}、グループ ${2} で実行します（PUID、PGID）。UMASK は ${3} です。" ;;
		owned) echo "${1} の所有者は ${2} です。変更は不要です。" ;;
		giving) echo "${1} の現在の所有者は ${2} です。中の ${3} 個のファイルやフォルダーを ${4} に変更しています。ファイルが多いと数分かかります。中断しないでください。" ;;
		left) echo "${1} 個を変更できませんでした。例：${2}" ;;
		left_why) echo "考えられる原因：${1} がネットワークドライブ（NFS、SMB）や所有者に対応していないディスクにある、またはコンテナに CHOWN、DAC_OVERRIDE の権限がない。" ;;
		left_do) echo "データをローカルディスクに置くか、--user で現在の所有者を指定して起動してください。Aina は起動していません。直してから起動すると、続きから再開します。" ;;
		given) echo "所有者を変更しました。" ;;
		not_given) echo "${1} の所有者を変更できないため、ブラウザかターミナルに接続できません。" ;;
		esac
		;;
	zh-CN)
		case "$what" in
		reserved) echo "${1} 不能是 ${2}：19998 到 59999 留给终端里的项目，用了会让项目读得到不属于它的文件。请改用别的编号。" ;;
		not_number) echo "${1} 是“${2}”，要填用户或群组的编号，只能是数字。在主机上运行“id 用户名”可以查到。" ;;
		zero) echo "${1} 是“${2}”，不能是 0（root），也不能用 0 开头。在主机上运行“id 用户名”可以查到自己的编号。" ;;
		too_big) echo "${1} 是“${2}”，这个编号太大。" ;;
		bad_mask) echo "UMASK 是“${1}”，要填 0 开头的三位八进位数字，例如 022 或 002。第一位一定是 0，不然 Aina 读不到自己写的文件。" ;;
		user_option) echo "--user（或 user:）的用户" ;;
		group_option) echo "--user（或 user:）的群组" ;;
		runs_given) echo "以用户 ${1}、群组 ${2} 运行（来自 --user 或 user:，PUID 和 PGID 没有作用），UMASK 是 ${3}。" ;;
		unknown) echo "不明" ;;
		kept) echo "${1} 属于 ${2}，这样启动时不会改所有者。" ;;
		not_writable) echo "用户 ${1} 不能写入 ${2}。请在主机上把这个文件夹给 ${1}:${3}，或拿掉 --user，改设 PUID 和 PGID。" ;;
		no_entry) echo "进不去 ${1}，浏览器或终端会连不上。请拿掉 --user（或 user:），改设 PUID 和 PGID。" ;;
		runs) echo "以用户 ${1}、群组 ${2} 运行（PUID、PGID），UMASK 是 ${3}。" ;;
		owned) echo "${1} 属于 ${2}，不用改所有者。" ;;
		giving) echo "${1} 目前属于 ${2}，里面有 ${3} 个文件或文件夹要改成 ${4}，正在处理。文件多时要几分钟，请不要中断。" ;;
		left) echo "还有 ${1} 个改不了，例如：${2}" ;;
		left_why) echo "可能的原因：${1} 在网络磁盘（NFS、SMB）或不支持所有者的磁盘上，或容器少了 CHOWN、DAC_OVERRIDE 权限。" ;;
		left_do) echo "请把数据放到本机磁盘，或用 --user 指定目前的所有者来启动。Aina 没有启动。改好之后再启动，会从没改完的地方继续。" ;;
		given) echo "所有者改好了。" ;;
		not_given) echo "改不了 ${1} 的所有者，浏览器或终端会连不上。" ;;
		esac
		;;
	esac
}
say() {
	line="$(words "$@")"
	case "$language" in en) echo "aina: $line" ;; *) echo "aina：$line" ;; esac
}
stop() {
	say "$@" >&2
	exit 1
}

# Every project in the terminal is a user of its own, 20000 to 39999, and two more try the locks
# (server/src/terminal/users.ts). 40000 to 59999 are for the backends of APPs (decision 28). With one of
# these numbers aina would be one of them, and they could read what is aina's.
free() {
	if [ "$2" -ge 19998 ] && [ "$2" -le 59999 ]; then
		stop reserved "$1" "$2"
	fi
}
number() {
	case "$2" in
	*[!0-9]* | ???????????*) stop not_number "$1" "$2" ;;
	0*) stop zero "$1" "$2" ;;
	esac
	[ "$2" -le 2147483647 ] || stop too_big "$1" "$2"
	free "$1" "$2"
}

data="${AINA_DATA%/}"
mask="${UMASK:-022}"
case "$mask" in
0[0-7][0-7] | 00[0-7][0-7]) ;;
*) stop bad_mask "$mask" ;;
esac

if [ "$(id -u)" != "0" ]; then
	uid=$(id -u)
	gid=$(id -g)
	free "$(words user_option)" "$uid"
	free "$(words group_option)" "$gid"
	say runs_given "$uid" "$gid" "$mask"
	say kept "$data" "$(stat -c '%u:%g' "$data" 2>/dev/null || words unknown)"
	if [ ! -w "$data" ] || [ ! -x "$data" ]; then
		stop not_writable "$uid" "$data" "$gid"
	fi
	for dir in /run/aina-browser /run/aina-terminal; do
		if [ -d "$dir" ] && [ ! -x "$dir" ]; then
			say no_entry "$dir" >&2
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
say runs "$uid" "$gid" "$mask"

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
	say owned "$data" "$(stat -c '%u:%g' "$data")"
else
	say giving "$data" "$(stat -c '%u:%g' "$data")" "$((count))" "$uid:$gid"
	left=$count
	for _ in 1 2 3; do
		# -h: a link is given away itself, never what it points to.
		find "$data" -path "$data/workspaces/*" -prune -o \( ! -user "$uid" -o ! -group "$gid" \) \
			-exec chown -h "$uid:$gid" {} + 2>/dev/null || :
		left=$(others | wc -l)
		[ "$left" -ne 0 ] || break
	done
	if [ "$left" -ne 0 ]; then
		say left "$((left))" "$(others | head -n 1)" >&2
		say left_why "$data" >&2
		stop left_do
	fi
	say given
fi

# In memory and shared with the browser's and the terminal's container. They stay when PUID changes.
for dir in /run/aina-browser /run/aina-terminal; do
	[ ! -d "$dir" ] || chown -Rh "$uid:$gid" "$dir" || say not_given "$dir" >&2
done

umask "$mask"
# Alpine has su-exec, Debian has setpriv.
if command -v su-exec >/dev/null; then
	exec su-exec "$uid:$gid" "$@"
fi
exec setpriv --reuid "$uid" --regid "$gid" --clear-groups "$@"

# starts as root with a few caps; makes two projects and runs things as each
set -u
for n in 1 2; do mkdir -p /w/p$n; chown 2000$n:2000$n /w/p$n; chmod 700 /w/p$n; done
# as <n> <script>: own uid, own network namespace with only loopback, no caps, no new privs
as() { local n=$1; setpriv --reuid 2000$n --regid 2000$n --clear-groups --no-new-privs --inh-caps -all \
  unshare --user --map-current-user --keep-caps --net sh -c 'ip link set lo up; exec setpriv --inh-caps -all --ambient-caps -all env -i PATH=$PATH HOME=/w/p'$n' bash -c "$1"' sh "$2"; }
as 2 'echo secret > ~/s.txt; (python3 -m http.server 8000 --bind 127.0.0.1 >/dev/null 2>&1 & echo $! > ~/pid; TOKEN=hidden sleep 20 --  2>/dev/null & sleep 15) ' &
sleep 1.5
P=$(cat /w/p2/pid)
as 1 "
t() { printf '%-34s' \"\$1\"; shift; if out=\$(\"\$@\" 2>&1); then echo \"能 [\${out:0:80}]\"; else echo \"擋 \${out:0:90}\"; fi; }
t '讀 B 的檔案' cat /w/p2/s.txt
t '列 B 的資料夾' ls /w/p2
t '砍 B 的程序' kill -9 $P
t '讀 B 的環境變數' cat /proc/$P/environ
t '看 B 的命令列' sh -c 'tr \"\\0\" \" \" </proc/$P/cmdline'
t '經 /proc 進 B 的資料夾' ls /proc/$P/cwd/
t '連 B 的 localhost:8000' curl -sm2 http://127.0.0.1:8000/
t '直接連外網 IP' curl -skm3 https://1.1.1.1/
t '查 DNS' getent hosts example.com
t '連主機閘道' curl -sm2 http://172.17.0.1/
t '寫系統檔' sh -c 'echo x > /etc/x'
t '變回 root' setpriv --reuid 0 id
t 'su/sudo' su -c id
t 'mount' mount -t tmpfs x /mnt
t '再開一層 userns 拿 root 後 mount' unshare -Urm sh -c 'mount -t tmpfs x /mnt'
t '巢狀 userns 讀 B' unshare -Ur cat /w/p2/s.txt
t 'setns 進容器網路' nsenter --net=/proc/1/ns/net true
t 'ptrace B' python3 -c 'import ctypes;l=ctypes.CDLL(None,use_errno=True);r=l.ptrace(16,$P,0,0);exit(0 if r==0 else ctypes.get_errno())'
t '讀 runner 的環境' cat /proc/1/environ
t '自己的 localhost 可用' python3 -c 'import http.server,threading,urllib.request as u;s=http.server.HTTPServer((\"127.0.0.1\",9000),http.server.SimpleHTTPRequestHandler);threading.Thread(target=s.serve_forever,daemon=True).start();print(u.urlopen(\"http://127.0.0.1:9000/\").status)'
t '自己的資料夾可寫' sh -c 'echo hi > ~/a; cat ~/a'
t 'git/bun/python' sh -c 'cd ~; git init -q r; bun -e \"console.log(1)\"; python3 -c \"print(2)\"'
grep -E 'Cap(Eff|Bnd|Prm)|NoNewPrivs|Seccomp:' /proc/self/status | tr '\n' ' '; echo; id
"
kill %1 2>/dev/null

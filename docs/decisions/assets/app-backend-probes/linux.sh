#!/bin/sh
# 在自己的容器裡跑，權限和 compose.yaml 的 terminal 服務一樣。用法：linux.sh <打包輸出的資料夾> <seccomp 檔> <指令…>
set -e
here=$(cd "$(dirname "$0")" && pwd); out=$1; seccomp=$2; shift 2
name=aina-backend-exp-$$
D="docker --context ${AINA_TEST_CONTEXT:-colima-aina-test}"
$D run -d --rm --name "$name" --init --read-only --cap-drop ALL --cap-add SETUID --cap-add SETGID --cap-add CHOWN \
	--cap-add KILL --cap-add DAC_OVERRIDE --cap-add FOWNER --cap-add SYS_RESOURCE ${PTRACE:+--cap-add SYS_PTRACE} --security-opt no-new-privileges:true \
	--security-opt "seccomp=$seccomp" --tmpfs /tmp:mode=0755 --tmpfs /run:mode=0755 --memory 6g ${CPUS:+--cpus $CPUS} --pids-limit 4000 \
	--network none -v /exp "${AINA_TEST_IMAGE:-aina-terminal-test:local}" sleep 1800 >/dev/null
trap '$D rm -fv "$name" >/dev/null' EXIT
tar --no-xattrs -C "$here" -cf - host.ts cold.ts load.ts one.ts where.ts chain.ts limits.ts 2>/dev/null | $D exec -i "$name" tar -C /exp -xf - || true
tar --no-xattrs -C "$out" -cf - app.js boot.js | $D exec -i "$name" tar -C /exp -xf -
$D exec "$name" chmod -R a+rX /exp
$D exec -e BOOT=boot.js -e N -e RUNS -e SANDBOX -e LIMITS "$name" sh -c "cd /exp && $*"

for mb in 256 320 384 448 512 640 768 1024 1536 2048; do
  ok=0; bad=0
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if prlimit --data=$((mb*1048576)) -- bun -e 'console.log("up")' >/dev/null 2>/tmp2/err; then ok=$((ok+1)); else bad=$((bad+1)); cp /tmp2/err /tmp2/err-$mb; fi
  done
  echo "$mb MB: ok $ok bad $bad $(grep -hE 'panic|error|Failed|memory' /tmp2/err-$mb 2>/dev/null | head -2 | tr '\n' ' ')"
done

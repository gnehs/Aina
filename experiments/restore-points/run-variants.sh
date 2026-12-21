#!/bin/sh
set -e
cd "$(dirname "$0")"
for i in light heavy; do
  bun bench.ts --intensity $i --scale 1.18 --stores reflink --root /Volumes/aina-rp/bench --out results/$i-4096-none-reflink.json 2> results/$i-4096-none-reflink.log
  rm -rf /Volumes/aina-rp/bench/run-*
done
for v in "4096 full" "4096 incremental" "8192 none" "16384 none"; do
  set -- $v
  bun bench.ts --intensity heavy --scale 1.18 --page-size $1 --auto-vacuum $2 --stores raw,zstd --out results/heavy-$1-$2.json 2> results/heavy-$1-$2.log
done

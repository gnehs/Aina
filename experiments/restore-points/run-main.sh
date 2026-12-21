#!/bin/sh
set -e
cd "$(dirname "$0")"
for i in light heavy; do
  bun bench.ts --intensity $i --scale 1.18 --stores full,raw,zstd --out results/$i-4096-none.json 2> results/$i-4096-none.log
done

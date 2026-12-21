// Memory and time of the server's restore point engine on a large database.
// Each step runs in its own process so peak RSS belongs to that step alone:
//   bun engine-1gb.ts make <dir> <MiB>     build <dir>/data.db (WAL, 4 KiB pages, half-compressible rows)
//   bun engine-1gb.ts create <dir>         one point via server/src/snapshots/points.ts (streamed)
//   bun engine-1gb.ts touch <dir>          change ~100 rows, as between two hourly points
//   bun engine-1gb.ts extract <dir>        extract the newest point and check its hash
//   bun engine-1gb.ts serialize <dir>      the 15-8 prototype's way: Database.serialize() of data.db
// Run each under `/usr/bin/time -l` (macOS) or `/usr/bin/time -v` (Linux) for the peak RSS.
import { Database } from 'bun:sqlite'
import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensurePointSchema, extract, ingest } from '../../server/src/snapshots/points'
import { openPointsDb } from '../../server/src/store/project-store'
import { openDb } from '../../server/src/store/sqlite'

const [step, dir, mib] = process.argv.slice(2)
if (!step || !dir) throw new Error('usage: bun engine-1gb.ts <make|create|touch|extract|serialize> <dir> [MiB]')
const dataDb = join(dir, 'data.db')
const pointsDb = join(dir, 'points.db')
const hashes = join(dir, 'points.json')
const ms = (t: number) => Math.round(performance.now() - t)

function row(i: number): string {
  // Half random hex (compresses about 2:1), half repeated text, so zstd has something to do.
  return randomBytes(1000).toString('hex') + `第 ${i} 列的說明文字。`.repeat(40)
}

if (step === 'make') {
  rmSync(dir, { recursive: true, force: true })
  Bun.spawnSync(['mkdir', '-p', dir])
  const db = openDb(dataDb)
  db.exec('CREATE TABLE r (id INTEGER PRIMARY KEY, body TEXT NOT NULL); CREATE INDEX r_body ON r (substr(body, 1, 16))')
  const target = Number(mib ?? 1024) * 1024 * 1024
  let i = 0
  while (statSync(dataDb).size < target) {
    db.tx(() => {
      for (let k = 0; k < 5000; k++, i++) db.run('INSERT INTO r (id, body) VALUES (?, ?)', [i, row(i)])
    })
    db.checkpoint()
  }
  db.close()
  console.log(JSON.stringify({ step, rows: i, bytes: statSync(dataDb).size }))
} else if (step === 'touch') {
  const db = openDb(dataDb)
  const n = db.get<{ n: number }>('SELECT max(id) AS n FROM r')?.n ?? 0
  db.tx(() => {
    for (let k = 0; k < 100; k++) db.run('UPDATE r SET body = ? WHERE id = ?', [row(k), Math.floor(Math.random() * n)])
  })
  db.close()
  console.log(JSON.stringify({ step }))
} else if (step === 'create') {
  const db = openDb(dataDb)
  const points = openPointsDb(pointsDb)
  ensurePointSchema(points)
  const t = performance.now()
  db.checkpoint()
  const pageSize = db.get<{ page_size: number }>('PRAGMA page_size')?.page_size ?? 4096
  const pageCount = db.get<{ page_count: number }>('PRAGMA page_count')?.page_count ?? 0
  const id = `rp_${Date.now()}`
  const sha = ingest(points, id, dataDb, pageSize, pageCount)
  points.checkpoint()
  const took = ms(t)
  const list = (() => {
    try {
      return JSON.parse(readFileSync(hashes, 'utf8')) as [string, string][]
    } catch {
      return []
    }
  })()
  writeFileSync(hashes, JSON.stringify([...list, [id, sha]]))
  console.log(
    JSON.stringify({ step, ms: took, dataBytes: statSync(dataDb).size, pointsBytes: statSync(pointsDb).size, pageCount }),
  )
  points.close()
  db.close()
} else if (step === 'extract') {
  const [id, sha] = (JSON.parse(readFileSync(hashes, 'utf8')) as [string, string][]).at(-1) ?? ['', '']
  const points = openPointsDb(pointsDb)
  const dest = join(dir, 'extracted.db')
  const t = performance.now()
  const got = extract(points, id, dest, sha)
  console.log(JSON.stringify({ step, ms: ms(t), got, bytes: statSync(dest).size }))
  rmSync(dest, { force: true })
  points.close()
} else if (step === 'serialize') {
  const db = new Database(dataDb)
  const t = performance.now()
  const image = db.serialize()
  console.log(JSON.stringify({ step, ms: ms(t), bytes: image.length }))
  db.close()
}

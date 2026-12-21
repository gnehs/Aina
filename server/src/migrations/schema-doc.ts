import { join } from 'node:path'
import { type DbKind, loadMigrations } from './migrate'

export const schemaDocPath = (root: string) =>
  join(root, '..', '..', 'docs', 'architecture', 'foundation', 'schema.sql')

const headers: Record<DbKind, string> = {
  aina: 'aina.db：帳號、Agent、token、專案清單、授權。只有 aina 程序打開。',
  project: 'projects/<id>/data.db：內容。跟著倒回。平台的表以 _aina_ 開頭。',
  log: 'projects/<id>/log.db：修改紀錄和還原點清單。不跟著倒回，只新增。',
}

/** docs/architecture/foundation/schema.sql is this function's output; schema-doc.test.ts keeps them equal. */
export function renderSchemaDoc(root: string): string {
  const parts = [
    '-- Aina 底座的資料表。由 `bun run --cwd server schema:doc` 從 server/src/migrations/ 產生，不要手改。',
    '-- 每個 .db 檔另有 _aina_migrations（migrate.ts 建立），記錄每套 migration 套到哪裡和檔案雜湊。',
    '-- 文件、試算表、資料庫、檔案庫的表見 kinds-contract.md。',
  ]
  for (const kind of ['aina', 'project', 'log'] as const) {
    parts.push('', `-- ${'='.repeat(67)}`, `-- ${headers[kind]}`, `-- ${'='.repeat(67)}`)
    for (const m of loadMigrations(root, kind)) {
      if (kind === 'project' && m.set !== 'project') continue
      parts.push('', `-- ${m.file}`, m.sql.trimEnd())
    }
  }
  return `${parts.join('\n')}\n`
}

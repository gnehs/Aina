/** The child process that builds the files (ExcelJS, docx), so a large one never holds up the server. */
import type { Writable } from 'node:stream'
import { finished } from 'node:stream/promises'
import { outputFile, readGiven } from '../isolate/files'
import { serve } from '../isolate/serve'
import '../imports/exceljs-later'
import { writeDocx, writeMarkdown } from './doc'
import { type ExportJob, type ExportResult, type Item, readSpool, type SheetCell, type Spooled } from './shape'
import { writeSheetCsv, writeWorkbook } from './sheet'
import { writeTableCsv, writeTableXlsx } from './table'

const mime = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} as const

const made = (extension: keyof typeof mime, lost: ExportResult['lost']) => ({ extension, mime: mime[extension], lost })

async function write(out: Writable, { head, items }: Spooled, { format, siteUrl }: ExportJob): Promise<ExportResult> {
  switch (head.kind) {
    case 'sheet': {
      const cells = items as SheetCell[]
      return format === 'csv'
        ? made('csv', await writeSheetCsv(out, cells))
        : made('xlsx', await writeWorkbook(out, head.tabs, cells))
    }
    case 'database': {
      const rows = items as Parameters<typeof writeTableCsv>[2]
      return format === 'csv'
        ? made('csv', await writeTableCsv(out, head.tables[0]?.columns ?? [], rows))
        : made('xlsx', await writeTableXlsx(out, head.tables, rows))
    }
    case 'doc': {
      const doc = { blocks: items as Extract<Item, { block: unknown }>[], images: head.images, titles: head.titles }
      return format === 'docx'
        ? made('docx', await writeDocx(out, head.title, doc, siteUrl))
        : writeMarkdown(out, head.title, doc, siteUrl)
    }
  }
}

async function run(job: ExportJob): Promise<ExportResult> {
  const out = outputFile()
  const result = await write(out, readSpool(readGiven(job.spool)), job)
  // ExcelJS ends it itself when it writes as it goes.
  if (!out.writableEnded) out.end()
  await finished(out)
  return result
}

const jobs = { run }
export type ExportJobs = typeof jobs

await serve(jobs)

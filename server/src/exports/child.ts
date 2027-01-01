/** The child process that builds the files (ExcelJS, docx), so a large one never holds up the server. */
import type { Writable } from 'node:stream'
import { finished } from 'node:stream/promises'
import { outputFile, readGiven } from '../isolate/files'
import { serve } from '../isolate/serve'
import '../imports/exceljs-later'
import { writeDocx, writeMarkdown } from './doc'
import { writePage } from './page'
import { type ExportJob, type ExportResult, type Item, readSpool, type Spooled } from './shape'
import { writeTableCsv, writeTableXlsx } from './table'

const mime = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
} as const

const made = (extension: keyof typeof mime, lost: ExportResult['lost']) => ({ extension, mime: mime[extension], lost })

function page(out: Writable, title: string, doc: Parameters<typeof writePage>[2], job: ExportJob): ExportResult {
  const { lost, fonts } = writePage(out, title, doc, job.siteUrl, job.language, job.faces ?? [])
  return { ...made('pdf', lost), fonts }
}

async function write(out: Writable, { head, items }: Spooled, job: ExportJob): Promise<ExportResult> {
  const { format, siteUrl } = job
  switch (head.kind) {
    case 'database': {
      const rows = items as Parameters<typeof writeTableCsv>[2]
      return format === 'csv'
        ? made('csv', await writeTableCsv(out, head.tables[0]?.columns ?? [], rows))
        : made('xlsx', await writeTableXlsx(out, head.tables, rows))
    }
    case 'doc': {
      const doc = { blocks: items as Extract<Item, { block: unknown }>[], images: head.images, titles: head.titles }
      // The page, which aina has the browser program print.
      if (format === 'pdf') return page(out, head.title, doc, job)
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

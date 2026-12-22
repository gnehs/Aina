/** The child process that builds the files (ExcelJS, docx), so a large one never holds up the server. */
import { serve } from '../isolate/serve'
import { writeDocx, writeMarkdown } from './doc'
import { type ExportJob, type ExportResult, type Item, readSpool, type SheetCell } from './shape'
import { writeSheetCsv, writeWorkbook } from './sheet'
import { writeTableCsv, writeTableXlsx } from './table'

const mime = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} as const

async function run({ spool, out, format, siteUrl }: ExportJob): Promise<ExportResult> {
  const { head, items } = await readSpool(spool)
  const made = (extension: keyof typeof mime, lost: ExportResult['lost']) => ({
    extension,
    mime: mime[extension],
    lost,
  })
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
        ? made('csv', await writeTableCsv(out, head.columns, rows))
        : made('xlsx', await writeTableXlsx(out, head.title, head.columns, head.widths, rows))
    }
    case 'doc': {
      const doc = { blocks: items as Extract<Item, { block: unknown }>[], images: head.images, titles: head.titles }
      return format === 'docx'
        ? made('docx', await writeDocx(out, head.title, doc, siteUrl))
        : writeMarkdown(out, head.title, doc, siteUrl)
    }
  }
}

const jobs = { run }
export type ExportJobs = typeof jobs

serve(jobs)

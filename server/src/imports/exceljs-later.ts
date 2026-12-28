/**
 * What ExcelJS loads only once it reads or writes a file. A child can open nothing by then (isolate/serve.ts),
 * so both children that use it load this first. isolate/later.test.ts finds what is missing here.
 */
import { createRequire } from 'node:module'

const fromExcelJs = createRequire(createRequire(import.meta.url).resolve('exceljs/package.json'))
for (const part of ['async_iterator', 'from']) fromExcelJs(`readable-stream/lib/internal/streams/${part}.js`)

import { expect, test } from 'bun:test'
import { detectFileType } from './filetype'

const typeOf = (...parts: (string | number[])[]) => {
  const bytes = new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...new TextEncoder().encode(p)] : p)))
  return detectFileType(bytes, bytes).mime
}
const zipEntry = (name: string, data = '') => [
  [0x50, 0x4b, 3, 4, ...new Array(22).fill(0)],
  [name.length, 0, 0, 0],
  name,
  data,
]
const zipOf = (...entries: (string | number[])[][]) => typeOf(...entries.flat())

test('a file is what its bytes say', () => {
  expect(typeOf([0x89], 'PNG\r\n', [0x1a, 0x0a])).toBe('image/png')
  expect(typeOf([0xff, 0xd8, 0xff, 0xe0])).toBe('image/jpeg')
  expect(typeOf('RIFF', [1, 0, 0, 0], 'WEBPVP8 ')).toBe('image/webp')
  expect(typeOf([0, 0, 0, 24], 'ftypheic')).toBe('image/heic')
  expect(typeOf([0, 0, 0, 24], 'ftypisom')).toBe('video/mp4')
  expect(typeOf([0, 0, 0, 24], 'ftypqt  ')).toBe('video/quicktime')
  expect(typeOf([0x1a, 0x45, 0xdf, 0xa3, 1, 2], 'webm')).toBe('video/webm')
  expect(typeOf('ID3', [3, 0, 0])).toBe('audio/mpeg')
  expect(typeOf([0xff, 0xfb, 0x90, 0x00])).toBe('audio/mpeg')
  expect(typeOf('%PDF-1.7\n', [0xe2, 0xe3])).toBe('application/pdf')
  expect(zipOf(zipEntry('[Content_Types].xml'), zipEntry('word/document.xml'))).toEndWith('wordprocessingml.document')
  expect(zipOf(zipEntry('xl/workbook.xml'))).toEndWith('spreadsheetml.sheet')
  expect(zipOf(zipEntry('mimetype', 'application/vnd.oasis.opendocument.text'), zipEntry('x'))).toEndWith(
    'opendocument.text',
  )
  expect(zipOf(zipEntry('photo.jpg'))).toBe('application/zip')
  expect(typeOf([0, 1, 2, 3])).toBe('application/octet-stream')
})

test('text in any encoding is text; markup is told apart so it is never shown as a page', () => {
  expect(typeOf('姓名,金額\n小安,100')).toBe('text/plain')
  expect(typeOf([0xa4, 0x70, 0xa6, 0x77, 0x0a])).toBe('text/plain')
  expect(typeOf([0xff, 0xfe, 0x41, 0x00])).toBe('text/plain')
  expect(typeOf('')).toBe('text/plain')
  expect(typeOf('const a = "<div>"')).toBe('text/plain')
  expect(typeOf('  <!-- 註解 --><!DOCTYPE HTML><script>alert(1)</script>')).toBe('text/html')
  expect(typeOf('<img src=x onerror=alert(1)>')).toBe('text/html')
  expect(typeOf('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg">')).toBe('image/svg+xml')
  expect(typeOf('<?xml version="1.0"?><note/>')).toBe('application/xml')
  expect(typeOf('GIF89a', '/*<script>*/')).toBe('image/gif')
})

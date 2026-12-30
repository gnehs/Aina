import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serveStatic } from '@hono/bun'
import { gzipSync } from 'bun'
import { Hono } from 'hono'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { webApp } from './static'

afterEach(cleanupTempDirs)

function site() {
  const root = tempDir('aina-dist')
  mkdirSync(join(root, 'assets'))
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>Aina</title>')
  writeFileSync(join(root, 'assets', 'editor-abc.js'), 'export {}')
  writeFileSync(join(root, 'assets', 'editor-abc.js.gz'), gzipSync('export {}'))
  const app = new Hono()
  for (const h of webApp(serveStatic, root)) app.get('/*', h)
  return (path: string, encodings = '') => app.request(path, { headers: { 'accept-encoding': encodings } })
}

test('a built file is kept by the browser for good, compressed when the browser can read it', async () => {
  const get = site()
  const plain = await get('/assets/editor-abc.js')
  expect(plain.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
  expect(plain.headers.get('content-encoding')).toBeNull()
  expect(await plain.text()).toBe('export {}')

  const small = await get('/assets/editor-abc.js', 'gzip, deflate')
  expect(small.headers.get('content-encoding')).toBe('gzip')
  expect(small.headers.get('content-type')).toContain('text/javascript')
  expect(small.headers.get('vary')).toContain('Accept-Encoding')
  expect(new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await small.arrayBuffer())))).toBe('export {}')
})

test('the page is checked again on every visit, at any address of the app', async () => {
  const get = site()
  for (const path of ['/', '/settings/login', '/p/prj_1/n/nd_1']) {
    const r = await get(path)
    expect([path, r.status, r.headers.get('cache-control')]).toEqual([path, 200, 'no-cache'])
    expect(await r.text()).toContain('<title>Aina</title>')
  }
})

test('a file of an earlier build is a 404 and never the page', async () => {
  const r = await site()('/assets/editor-old.js')
  expect(r.status).toBe(404)
  expect(r.headers.get('cache-control')).toBeNull()
})

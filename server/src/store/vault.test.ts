import { afterEach, expect, spyOn, test } from 'bun:test'
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld } from '../testing/world'
import { createVault, loadMasterKey } from './vault'

afterEach(cleanupTempDirs)

const hexKey = 'a1'.repeat(32)
const at = '2026-12-22T00:00:00.000Z'
const value = 'client-secret-客戶端-9f2c'

test('the data folder gets a master key of its own once, readable by its owner only', () => {
  const file = join(tempDir(), 'master.key')
  const made = loadMasterKey(file, {})
  expect(made.length).toBe(32)
  expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(loadMasterKey(file, {})).toEqual(made)
  expect(readdirSync(join(file, '..'))).toEqual(['master.key'])
  expect(loadMasterKey(join(tempDir(), 'master.key'), {})).not.toEqual(made)
})

test('a key from the environment or from another file is used, and no file is made', () => {
  const dir = tempDir()
  const own = join(dir, 'master.key')
  const other = join(tempDir(), 'secret')
  writeFileSync(other, `${Buffer.from(hexKey, 'hex').toString('base64')}\n`)
  const expected = Buffer.from(hexKey, 'hex')
  expect(Buffer.from(loadMasterKey(own, { AINA_MASTER_KEY: hexKey }))).toEqual(expected)
  expect(Buffer.from(loadMasterKey(own, { AINA_MASTER_KEY_FILE: other }))).toEqual(expected)
  expect(readdirSync(dir)).toEqual([])
})

test('a key that is not one stops the start before any database is made, without being repeated', () => {
  const dir = tempDir()
  const missing = join(dir, 'nowhere')
  for (const masterKey of [
    { AINA_MASTER_KEY: 'not-a-key-1234' },
    { AINA_MASTER_KEY: 'a1'.repeat(31) },
    { AINA_MASTER_KEY_FILE: missing },
  ]) {
    let said = ''
    try {
      createWorld(dir, { masterKey })
    } catch (e) {
      said = String(e)
    }
    expect(said).toContain('主金鑰')
    expect(said).not.toContain(masterKey.AINA_MASTER_KEY ?? '\0')
  }
  expect(readdirSync(dir)).toEqual([])
})

test('what is sealed opens only with the same key, in the same place, and unchanged', () => {
  const vault = createVault(Buffer.from(hexKey, 'hex'))
  const sealed = vault.seal('server:a', value)
  expect(vault.open('server:a', sealed)).toBe(value)
  expect(vault.seal('server:a', value)).not.toBe(sealed)
  expect(vault.open('server:b', sealed)).toBeNull()
  expect(createVault(Buffer.alloc(32, 7)).open('server:a', sealed)).toBeNull()
  const [version, key, body = ''] = sealed.split('.')
  const bytes = Buffer.from(body, 'base64url')
  bytes[14] = (bytes[14] ?? 0) ^ 1
  expect(vault.open('server:a', [version, key, bytes.toString('base64url')].join('.'))).toBeNull()
  for (const damaged of ['', 'v1', `${version}.${key}.`, sealed.slice(0, -4)]) {
    expect(vault.open('server:a', damaged)).toBeNull()
  }
})

test("a server's secret survives a restart and is in no file of the data folder as it is", () => {
  const w = createWorld()
  w.aina.serverSecrets.save('sso.client_secret', 'old', at)
  w.aina.serverSecrets.save('sso.client_secret', value, at)
  w.reopen()
  expect(w.aina.serverSecrets.read('sso.client_secret')).toEqual({ state: 'set', value })
  expect(w.aina.serverSecrets.read('smtp.password')).toEqual({ state: 'none' })
  const files = readdirSync(w.dir, { recursive: true, encoding: 'utf8' })
    .map((f) => join(w.dir, f))
    .filter((f) => statSync(f).isFile())
  expect(files).toContain(w.aina.paths.ainaDb)
  expect(files.filter((f) => readFileSync(f).includes(value))).toEqual([])
  expect(w.aina.serverSecrets.remove('sso.client_secret')).toBe(true)
  expect(w.aina.serverSecrets.read('sso.client_secret')).toEqual({ state: 'none' })
  w.close()
})

test('with the key lost the server starts, names what has to be entered again, and takes it', () => {
  const w = createWorld()
  w.aina.serverSecrets.save('sso.client_secret', value, at)
  const key = readFileSync(w.aina.paths.masterKey)
  w.close()
  rmSync(w.aina.paths.masterKey)
  const warned = spyOn(console, 'warn').mockImplementation(() => undefined)
  try {
    const again = createWorld(w.dir)
    expect(warned.mock.calls.flat().join('\n')).toContain('sso.client_secret')
    expect(warned.mock.calls.flat().join('\n')).not.toContain(value)
    expect(again.aina.serverSecrets.read('sso.client_secret')).toEqual({ state: 'unreadable' })
    again.close()
    // The right key put back opens it again: a lost key throws nothing away.
    writeFileSync(w.aina.paths.masterKey, key)
    const back = createWorld(w.dir)
    expect(back.aina.serverSecrets.read('sso.client_secret')).toEqual({ state: 'set', value })
    back.close()
  } finally {
    warned.mockRestore()
  }
})

/**
 * What must be kept but never read back by a person: other services' keys, encrypted with a key of the
 * server's own. aina.db, its copies and every restore point hold only what `seal` returns.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs'
import { text } from '../core/text'

const version = 'v1'

/** `what` ties a sealed value to its place: moved to another row, it no longer opens. */
export function createVault(key: Uint8Array) {
  const id = createHash('sha256').update('aina master key').update(key).digest('base64url').slice(0, 10)
  return {
    seal(what: string, value: string): string {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(what))
      const body = Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()])
      return [version, id, body.toString('base64url')].join('.')
    },
    /** null when it was sealed with another key, or is damaged. */
    open(what: string, sealed: string): string | null {
      const [v, keyId, body] = sealed.split('.')
      const bytes = Buffer.from(body ?? '', 'base64url')
      if (v !== version || keyId !== id || bytes.length < 28) return null
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
          .setAAD(Buffer.from(what))
          .setAuthTag(bytes.subarray(-16))
        return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8')
      } catch {
        return null
      }
    },
  }
}
export type Vault = ReturnType<typeof createVault>

/** 32 bytes, written as 64 hexadecimal digits or as base64. */
function readKey(raw: string): Uint8Array | null {
  const written = raw.trim()
  if (/^[0-9a-f]{64}$/i.test(written)) return Buffer.from(written, 'hex')
  return /^[\w+/-]{43}=?$/.test(written) ? Buffer.from(written, 'base64') : null
}

/** Never over an existing file, and never half a file: whatever is sealed with a lost key is lost too. */
function makeKeyFile(path: string): void {
  const half = `${path}.${randomBytes(6).toString('hex')}`
  const file = openSync(half, 'wx', 0o600)
  try {
    writeSync(file, `${randomBytes(32).toString('base64url')}\n`)
    fsyncSync(file)
  } finally {
    closeSync(file)
  }
  try {
    linkSync(half, path)
  } catch (e) {
    // Another start made one in the meantime.
    if (!existsSync(path)) throw e
  } finally {
    unlinkSync(half)
  }
}

/** AINA_MASTER_KEY, else the file AINA_MASTER_KEY_FILE names, else the data folder's own, made when missing. */
export function loadMasterKey(ownFile: string, env: Readonly<Record<string, string | undefined>>): Uint8Array {
  const given = env.AINA_MASTER_KEY?.trim()
  if (given) return readKey(given) ?? fail(text.cli.badMasterKey('AINA_MASTER_KEY'))
  const elsewhere = env.AINA_MASTER_KEY_FILE?.trim()
  if (!elsewhere && !existsSync(ownFile)) makeKeyFile(ownFile)
  const path = elsewhere || ownFile
  if (!existsSync(path)) return fail(text.cli.noMasterKeyFile(path))
  return readKey(readFileSync(path, 'utf8')) ?? fail(text.cli.badMasterKey(path))
}
const fail = (message: string): never => {
  throw new Error(message)
}

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Language, original } from '../core/languages'

/**
 * Whole files written for agents: skills/, and the types and the example an app is written against. Each is at
 * its own path in Traditional Chinese and under languages/<language>/ in the others (docs/decisions/59).
 */
const root = join(import.meta.dir, '..', '..', '..')
const read = new Map<string, string | null>()

/** The document as `language` has it, or null when it is not translated. */
export function documentIn(language: Language, path: string): string | null {
  const at = language === original ? path : join('languages', language, path)
  let content = read.get(at)
  if (content === undefined) {
    content = existsSync(join(root, at)) ? readFileSync(join(root, at), 'utf8') : null
    read.set(at, content)
  }
  return content
}

export function document(language: Language, path: string): string {
  const content = documentIn(language, path) ?? documentIn(original, path)
  if (content === null) throw new Error(`no ${path}`)
  return content
}

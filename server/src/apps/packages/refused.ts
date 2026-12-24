import { text } from '../../core/text'

/**
 * What the policy apps run under will stop when a package tries it (adapters/apps.ts). A build cannot tell
 * whether it ever will: many packages carry such a line for another place. So it is said, and nothing more.
 */
const t = text.apps.packages.stopped

const signs: readonly (readonly [RegExp, keyof typeof t])[] = [
  [/\bnew Function\s*\((?!\s*["'`]return this)|(?:^|[^.\w$])eval\s*\(/, 'eval'],
  [/\bnew (?:Shared)?Worker\s*\(|\bserviceWorker\s*\.\s*register\b/, 'worker'],
  [/\bWebAssembly\s*\.\s*(?:instantiate|compile|Module)/, 'wasm'],
  [/createElement\(\s*["'`]style["'`]\s*\)/, 'style'],
  [/\b(?:fetch|WebSocket|EventSource|importScripts|sendBeacon)\s*\(\s*["'`](?:https?|wss?):\/\/([\w.-]+)/, 'remote'],
  [/\burl\(\s*["']?https?:\/\/([\w.-]+)/, 'remote'],
]

export const stoppedIn = (id: string, source: string): string[] => [
  ...new Set(
    signs.flatMap(([sign, why]) => {
      const found = source.match(sign)
      return found ? [t[why](id, found[1] ?? '')] : []
    }),
  ),
]

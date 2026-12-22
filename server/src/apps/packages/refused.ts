import { text } from '../../core/text'

/**
 * What the policy apps run under will stop when a package tries it (adapters/apps.ts). A build cannot tell
 * whether it ever will: many packages carry such a line for another place. So it is said, and nothing more.
 */
const t = text.apps.packages.stopped

const signs: readonly (readonly [RegExp, (id: string, host: string) => string])[] = [
  [/\bnew Function\s*\((?!\s*["'`]return this)|(?:^|[^.\w$])eval\s*\(/, t.eval],
  [/\bnew (?:Shared)?Worker\s*\(|\bserviceWorker\s*\.\s*register\b/, t.worker],
  [/\bWebAssembly\s*\.\s*(?:instantiate|compile|Module)/, t.wasm],
  [/createElement\(\s*["'`]style["'`]\s*\)/, t.style],
  [/\b(?:fetch|WebSocket|EventSource|importScripts|sendBeacon)\s*\(\s*["'`](?:https?|wss?):\/\/([\w.-]+)/, t.remote],
  [/\burl\(\s*["']?https?:\/\/([\w.-]+)/, t.remote],
]

export const stoppedIn = (id: string, source: string): string[] => [
  ...new Set(
    signs.flatMap(([sign, say]) => {
      const found = source.match(sign)
      return found ? [say(id, found[1] ?? '')] : []
    }),
  ),
]

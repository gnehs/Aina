/**
 * `bun --preload web/scripts/clock.ts server/src/main.ts`: a server whose clock a check can move ahead, by
 * writing milliseconds to the file VERIFY_CLOCK names. For what takes ten minutes to happen.
 */
import { readFileSync } from 'node:fs'

const file = process.env.VERIFY_CLOCK
const RealDate = Date
const ahead = (): number => {
  try {
    return Number(readFileSync(file ?? '', 'utf8')) || 0
  } catch {
    return 0
  }
}
const now = () => RealDate.now() + ahead()
globalThis.Date = new Proxy(RealDate, {
  construct: (target, args) => (args.length === 0 ? new target(now()) : Reflect.construct(target, args)),
  get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
})

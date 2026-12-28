/**
 * What the sample project that welcomes someone is made of: one doc. Only what works on this Aina and for
 * this account goes in. words.ts has what it says.
 */
import type { StarterWords } from './words'

export const welcomeIcon = 'hand-shake'
export const welcomeDocIcon = 'compass'

export type WelcomeFacts = {
  /** What to paste to an agent to connect it. */
  readonly prompt: string
  readonly isAdmin: boolean
  readonly browser: boolean
  readonly terminal: boolean
  /** Paths on this Aina. */
  readonly here: { readonly files: string; readonly automation: string }
  /** What the sample trip made at the same time holds, or null when it was not made. */
  readonly trip: null | {
    /** What the trip's project is called: a second copy has a number. */
    readonly name: string
    readonly project: string
    readonly overview: string
    /** The spreadsheet of what it costs. */
    readonly costs: string
    readonly data: string
    readonly app: string
  }
  /** The evening of the trip that nothing is booked for, as the first sentence to hand an agent names it. */
  readonly evening: string
}

/** `[a]` and `[b]` as links to `paths`, one after the other; without a path, only the word. */
function linked(line: string, ...paths: readonly (string | undefined)[]): string {
  let at = 0
  return line.replace(/\[([^\]]+)\]/g, (_, name: string) => {
    const path = paths[at++]
    return path ? `[${name}](${path})` : name
  })
}
const code = (body: string) => `\`\`\`text\n${body}\n\`\`\``

export function welcomeDoc(
  { prompt, isAdmin, browser, terminal, here, trip, evening }: WelcomeFacts,
  words: StarterWords,
) {
  const w = words.welcome
  const name = trip?.name ?? words.travel.name
  const more = [
    linked(w.more.doc, trip?.overview),
    linked(w.more.sheet, trip?.costs),
    linked(w.more.database, trip?.data),
    linked(w.more.files, here.files),
    linked(w.more.app, trip?.app),
    ...(browser ? [w.more.browser] : []),
    ...(terminal ? [w.more.terminal] : []),
    linked(w.more.automation, here.automation, '/settings/secrets'),
    isAdmin ? linked(w.more.invite, '/admin') : w.more.share,
  ]
  const doc = w.doc({
    prompt: code(prompt),
    tasks: w.tasks.map((task) => code(task(name, evening))).join('\n\n'),
    next: trip ? w.lookAt(trip.overview) : w.noTrip(name),
    trip: name,
    more: more.map((line) => `- ${line}`).join('\n'),
  })
  return isAdmin ? doc : `${w.waiting}\n\n${doc}`
}

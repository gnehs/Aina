// Server commands: `bun run --cwd server <command> [args]`. One entry point, one table of commands.

import { settingsCommand } from './actions/settings-command'
import { configFromEnv, inAinaDb, languageIn, linkUrl, publicUrl } from './app'
import { issueResetLink } from './auth/invites'
import { issueLink, loginPolicy } from './auth/logins'
import type { UserId } from './core/ids'
import { UsernameSchema } from './core/schema'
import { setServerLanguage } from './core/speaking'
import { text } from './core/text'
import type { AinaDb } from './store/aina-db'
import { besideOf } from './store/server-settings'

type Command = (args: readonly string[]) => number
const config = configFromEnv()
// Until the database is open and says otherwise.
setServerLanguage(languageIn(process.env))

const linkMinutes = loginPolicy.linkMs / 60_000
const resetHours = loginPolicy.resetLinkMs / 3_600_000

/** A one-time link for an active account named on the command line. */
function linkCommand(
  usage: () => string,
  issue: (aina: AinaDb, userId: UserId) => string,
  print: (username: string, token: string, base: string) => string[],
): Command {
  return (args) => {
    const [given] = args
    if (!given) {
      console.error(usage())
      return 2
    }
    const username = UsernameSchema.safeParse(given)
    const issued = inAinaDb(config.dataDir, process.env, (aina, settings) => {
      const user = username.success ? aina.userByUsername(username.data) : null
      const base = publicUrl(settings.value('origins'), config.port)
      return user && !user.disabled ? print(given, issue(aina, user.id), base) : null
    })
    if (!issued.ok) {
      console.error(issued.message)
      return 1
    }
    if (!issued.value) {
      console.error(text.cli.noSuchUser(given))
      return 1
    }
    for (const line of issued.value) console.log(line)
    return 0
  }
}

const commands: Readonly<Record<string, Command>> = {
  'login-link': linkCommand(
    () => text.cli.loginLinkUsage,
    (aina, userId) => issueLink(aina, { purpose: 'login', userId }),
    (username, token, base) => [text.cli.loginLinkFor(username, linkMinutes), linkUrl.login(base, token)],
  ),
  'reset-link': linkCommand(
    () => text.cli.resetLinkUsage,
    (aina, userId) => issueResetLink(aina, userId, null).token,
    (username, token, base) => [text.cli.resetLinkFor(username, resetHours), linkUrl.reset(base, token)],
  ),
  settings(args) {
    const done = inAinaDb(config.dataDir, process.env, (aina, settings) =>
      settingsCommand(args, aina, settings, besideOf(process.env)),
    )
    if (!done.ok) {
      console.error(done.message)
      return 1
    }
    for (const line of done.value.lines) (done.value.code ? console.error : console.log)(line)
    return done.value.code
  },
}

const [name, ...args] = process.argv.slice(2)
const command = name ? commands[name] : undefined
if (!command) {
  if (name) console.error(text.cli.unknownCommand(name))
  console.error(text.cli.usage(Object.keys(commands).join(', ')))
  process.exit(2)
}
process.exit(command(args))

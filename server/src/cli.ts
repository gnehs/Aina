// Server commands: `bun run --cwd server <command> [args]`. One entry point, one table of commands.
import { type Config, configFromEnv, inAinaDb, linkUrl, publicUrl } from './app'
import { issueResetLink } from './auth/invites'
import { issueLink, loginPolicy } from './auth/logins'
import type { UserId } from './core/ids'
import { UsernameSchema } from './core/schema'
import { text } from './core/text'
import type { AinaDb } from './store/aina-db'

type Command = (args: readonly string[], config: Config) => number

const linkMinutes = loginPolicy.linkMs / 60_000
const resetHours = loginPolicy.resetLinkMs / 3_600_000

/** A one-time link for an active account named on the command line. */
function linkCommand(
  usage: string,
  issue: (aina: AinaDb, userId: UserId) => string,
  print: (username: string, token: string, config: Config) => string[],
): Command {
  return (args, config) => {
    const [given] = args
    if (!given) {
      console.error(usage)
      return 2
    }
    const username = UsernameSchema.safeParse(given)
    const issued = inAinaDb(config.dataDir, (aina) => {
      const user = username.success ? aina.userByUsername(username.data) : null
      return user && !user.disabled ? issue(aina, user.id) : null
    })
    if (!issued.ok) {
      console.error(issued.message)
      return 1
    }
    if (!issued.value) {
      console.error(text.cli.noSuchUser(given))
      return 1
    }
    for (const line of print(given, issued.value, config)) console.log(line)
    return 0
  }
}

const commands: Readonly<Record<string, Command>> = {
  'login-link': linkCommand(
    text.cli.loginLinkUsage,
    (aina, userId) => issueLink(aina, { purpose: 'login', userId }),
    (username, token, config) => [
      text.cli.loginLinkFor(username, linkMinutes),
      linkUrl.login(publicUrl(config), token),
    ],
  ),
  'reset-link': linkCommand(
    text.cli.resetLinkUsage,
    (aina, userId) => issueResetLink(aina, userId, null).token,
    (username, token, config) => [text.cli.resetLinkFor(username, resetHours), linkUrl.reset(publicUrl(config), token)],
  ),
}

const [name, ...args] = process.argv.slice(2)
const command = name ? commands[name] : undefined
if (!command) {
  if (name) console.error(text.cli.unknownCommand(name))
  console.error(text.cli.usage(Object.keys(commands).join(', ')))
  process.exit(2)
}
process.exit(command(args, configFromEnv()))

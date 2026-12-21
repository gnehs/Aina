// Server commands: `bun run --cwd server <command> [args]`. One entry point, one table of commands.
import { type Config, configFromEnv, inAinaDb, linkUrl, publicUrl } from './app'
import { issueLink, loginPolicy } from './auth/logins'
import { UsernameSchema } from './core/schema'
import { text } from './core/text'

type Command = (args: readonly string[], config: Config) => number

const linkMinutes = loginPolicy.linkMs / 60_000

const commands: Readonly<Record<string, Command>> = {
  'login-link'(args, config) {
    const [given] = args
    if (!given) {
      console.error(text.cli.loginLinkUsage)
      return 2
    }
    const username = UsernameSchema.safeParse(given)
    const issued = inAinaDb(config.dataDir, (aina) => {
      const user = username.success ? aina.userByUsername(username.data) : null
      return user && !user.disabled ? issueLink(aina, { purpose: 'login', userId: user.id }) : null
    })
    if (!issued.ok) {
      console.error(issued.message)
      return 1
    }
    if (!issued.value) {
      console.error(text.cli.noSuchUser(given))
      return 1
    }
    console.log(text.cli.loginLinkFor(given, linkMinutes))
    console.log(linkUrl.login(publicUrl(config), issued.value))
    return 0
  },
}

const [name, ...args] = process.argv.slice(2)
const command = name ? commands[name] : undefined
if (!command) {
  if (name) console.error(text.cli.unknownCommand(name))
  console.error(text.cli.usage(Object.keys(commands).join(', ')))
  process.exit(2)
}
process.exit(command(args, configFromEnv()))

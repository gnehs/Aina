import { megabytes } from '../megabytes'
import type { ProgramWords } from '../text-programs'

const browser = {
  /** Said in the middle of a page's text, so never in words a page would use. */
  page: {
    hidden: '[filled in by the user, not provided]',
    captcha: '[human verification: use request_help to ask your user to do it]',
  },
  notReady: {
    off: 'The browser isn’t enabled. An admin can enable it under Settings → Browser',
    absent: 'This server doesn’t have a browser',
    no_chromium:
      'Chromium wasn’t found on the server, so the browser can’t be used. Ask an admin to install it, or to set its location with AINA_CHROMIUM',
    no_program:
      'The browser service isn’t responding, so the browser can’t be used right now. Ask an admin to check that the browser service is running, as described under “Browser” in the guide',
    no_address:
      'The browser service doesn’t know Aina’s own addresses, or can’t understand one of them, so it can’t stop web pages from reaching Aina and isn’t available. Aina tells it the addresses when it connects. If this doesn’t go away, ask an admin to check AINA_ORIGIN: every address has to start with http:// or https://, and Aina has to be restarted after a change',
  },
} as const

const terminal = {
  notReady: {
    off: 'The terminal isn’t enabled. An admin can enable it under Settings → Terminal',
    absent:
      'This server doesn’t have a terminal service. Ask an admin to add one, as described under “Terminal” in the guide. An installation with a single container can’t keep projects apart, so it doesn’t offer a terminal',
    no_program:
      'The terminal service isn’t responding, so the terminal can’t be used right now. Ask an admin to check that the terminal service is running, as described under “Terminal” in the guide',
    closed: 'The server is shutting down. Try again later',
    system:
      'The terminal didn’t pass the isolation checks at startup, so it isn’t available. Ask an admin to look at the logs of the terminal service',
    no_users:
      'The terminal service can’t switch users, so it can’t keep projects apart and isn’t available. Ask an admin to set the container’s cap_add as described under “Terminal” in the guide, and not to run it as a regular user',
    no_network:
      'The terminal service can’t give projects their own networks, so it isn’t available. Ask an admin to set the container’s seccomp as described under “Terminal” in the guide',
    not_apart:
      'One of the terminal’s isolation checks failed, so it isn’t available. Ask an admin to look at the logs of the terminal service, which say which one',
    missing_tools:
      'The terminal service is missing tools it needs, so it isn’t available. Ask an admin to use the image named in the guide',
    no_address:
      'The terminal service doesn’t know Aina’s own addresses, or can’t understand one of them, so it can’t stop commands from reaching Aina and isn’t available. Aina tells it the addresses when it connects. If this doesn’t go away, ask an admin to check AINA_ORIGIN: every address has to start with http:// or https://, and Aina has to be restarted after a change',
  },
  /** What a command's git reads once its command has ended. git shows it after `remote: `. */
  gitExpired: 'This command has ended, so its identity can no longer be used to reach the repo\n',
  /** Before a command whose packages went while nobody used them (docs/decisions/74-terminal-space.md). */
  packages: {
    installing: 'Packages were removed to save space. Reinstalling them before running the command',
    notInstalled:
      'The packages in ~/app weren’t reinstalled. The reason is shown above. If you need them, run cd ~/app && pnpm install',
  },
  npmOnlyPackages:
    'Only public packages can be downloaded from npm here. Publishing, signing in, searching and auditing aren’t possible. To install, use pnpm add <package>. To see the versions, use pnpm view <package> versions',
  /** What a refused connection reads, so the agent knows whom to ask for what. */
  refused: {
    not_listed: (host: string) =>
      `Commands in this project can’t connect to ${host}. If you need it, ask the project owner to add ${host} to “Allowed sites” in the terminal node\n`,
    not_opened: (host: string) =>
      `Can’t connect to ${host}: it’s an internal address. An admin first has to allow it for the terminal in Settings, and then the project owner has to allow it in the terminal node\n`,
    aina: () => 'Aina can’t be reached from the terminal. Use Aina’s tools to read and write data\n',
    never: (host: string) =>
      `Can’t connect to ${host}: it’s the server itself, its container network, or an address that is never allowed\n`,
    stand_in: (host: string) =>
      `Can’t connect to ${host}: the server’s network replaced the site with a fake address. Ask an admin to set a DNS server under Settings → Internal network and DNS, such as 1.1.1.1\n`,
  },
} as const

/** Why the server side of apps does not run here (docs/decisions/28). */
const backend = {
  off: 'An admin turned off app backends in Settings',
  absent: 'This Aina has no terminal service, so backends don’t run',
  no_program:
    'The terminal service isn’t responding, so app backends can’t run right now. Ask an admin to check that the terminal service is running, as described under “Terminal” in the guide',
  mac: 'Isolation is weaker on a Mac, so app backends run only if Aina is started with AINA_TERMINAL=macos',
  system:
    'App backends didn’t pass the isolation checks at startup, so they don’t run. Ask an admin to look at the logs of the terminal service',
  no_users:
    'The terminal service can’t switch users, so it can’t keep backends apart and they don’t run. Ask an admin to set the container’s cap_add as described under “Terminal” in the guide, and not to run it as a regular user',
  no_network:
    'The terminal service can’t give backends an environment without a network, so they don’t run. Ask an admin to set the container’s seccomp as described under “Terminal” in the guide',
  no_landlock:
    'On this machine’s Linux kernel, files and processes can’t be kept apart between backends, so they don’t run. Ask an admin to check it as described under “The kernel app backends need” in the guide',
  old_compose:
    'The compose.yaml that started the terminal service is out of date and lacks the 18 lines for backends about /usr/aina, so they don’t run. Ask an admin to add them as described under “Updating compose.yaml” in the guide, and start it again. If it has old lines that start with /run/aina-backend, replace those with the 18 lines',
  not_apart:
    'One of the isolation checks of app backends failed, so they don’t run. Ask an admin to look at the logs of the terminal service, which say which one',
  missing_tools:
    'The terminal service is missing tools it needs, so app backends don’t run. Ask an admin to use the image named in the guide',
  cannot_start:
    'Not even one backend process can start within the current limits, so backends don’t run. Ask an admin to set “Memory of one app backend process” back to the default of 512 MB in Settings and try again',
  /** What a program is told of a call of its `env`, or an answer, that is not sent. */
  callTooLarge: (mb: number) => `At most ${mb} MB of data can be sent to Aina at once. Split it into several calls`,
  badCall: (path: number, kb: number, depth: number) =>
    `This call isn’t in the right format, or part of it is too long. The path can have at most ${path.toLocaleString('en')} characters, there can be at most 200 headers with ${kb} KB in total, and data can be nested at most ${depth.toLocaleString('en')} levels deep`,
  badResponse: (kb: number) =>
    `The backend’s response can’t be used. The status has to be from 200 to 599, with at most 200 headers and ${kb} KB of headers in total`,
  answerTooLarge: (mb: number) =>
    `The result is over ${mb} MB, which is too much to get at once. Narrow it down and read it in several parts`,
  tooManyCalls: 'Too many calls at the same time. Wait for earlier ones to finish before sending more',
  answersUnread: 'Data you already received hasn’t all been read. Finish reading it before sending more',
} as const

/** What is wrong with the name of a file, a folder or a tag. */
const fileName = {
  nameBlank: 'The name can’t be blank',
  nameShape: 'The name can’t start or end with a space, and can’t be . or ..',
  nameChars: 'The name can’t contain /, \\ or control characters',
  nameLong: 'The name is too long. The limit is 255 bytes, which is 255 English letters',
  folderShape: 'Folders are separated by /, with no empty level in between',
  folderLong: 'The folder is too deep or its path is too long',
  tagShape: 'A tag can’t be blank or contain line breaks or control characters',
  tagLong: 'The tag is too long. The limit is 50 characters',
} as const

/** What is wrong with the value of a setting, on its own or beside another. */
const settingValue = {
  onOff: 'Enter on or off',
  number: (min: number, max: number) => `Enter a whole number from ${min} to ${max}`,
  tooLong: (max: number) => `At most ${max} characters`,
  oddCharacters: 'It contains invisible characters. Type it again',
  empty: 'This can’t be blank',
  issuer: 'Enter a URL that starts with https://, without a username, a password or anything from ? on',
  origin: (given: string) =>
    `“${given}” isn’t an address. It has to start with http:// or https:// and have no path after it, such as https://aina.example.com`,
  tooMany: (max: number) => `At most ${max}`,
  proxies: 'Enter the number of proxies (1 to 10), or addresses and ranges separated by commas, such as 172.18.0.0/16',
  server: (given: string) => `“${given}” isn’t an IP address such as 1.1.1.1`,
  timezone: 'Unknown time zone. Enter one such as Asia/Taipei',
  choice: (options: readonly string[]) => `Enter one of these: ${options.join(', ')}`,
  secret: 'It’s too long, or contains invisible characters',
  longerThanMost: (max: number) => `This can’t be more than “Longest time for a command” (${max} minutes)`,
  largerThanProject: (max: number) => `This can’t be more than the total file size per project (${megabytes(max)})`,
  clientId: 'With an identity provider URL, a client ID is needed too',
} as const

export const programs: ProgramWords = {
  browserWords: browser,
  terminalWords: terminal,
  backendWords: backend,
  fileNameWords: fileName,
  settingValueWords: settingValue,
}

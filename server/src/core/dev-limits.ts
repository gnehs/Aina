/**
 * What the server an app is developed with may take of Aina (docs/decisions/38-app-dev-server.md). A project's
 * own programs write what it says, so every number here is for one that means harm.
 */
const mb = 1024 * 1024

export const devLimits = {
  /** The largest answer, and as large as it may become once the addresses in it are the page's own. */
  bodyBytes: 8 * mb,
  /** Answers held in memory, in each of the two programs they pass, until they are passed on. */
  room: { all: 192 * mb, each: 48 * mb },
  /** An answer nobody read any of for this long is dropped. */
  quietMs: 30_000,

  /** Answers waited for at once. One that takes longer than `asideMs` lets the next one go ahead. */
  atOnce: 24,
  asideMs: 2_000,
  /** With those that wait their turn. */
  inAll: 500,
  /** A first answer waits until Vite has gone through the packages. */
  answerMs: 30_000,

  /** Connections that tell a page of updates. */
  sockets: 20,
  /** The largest message about one. */
  messageBytes: 256 * 1024,
  /** What a connection may say, and all of a project's together. More, and it is hung up on. */
  said: { bytes: mb, messages: 1_000, perMs: 10_000 },
  saidInAll: { bytes: 4 * mb, messages: 4_000, perMs: 10_000 },
  /** The same from a page to the server. */
  told: { bytes: mb / 2, messages: 200, perMs: 10_000 },
  /** Said but not taken yet by whoever is next. Nobody waits for them: they are hung up on, and start over. */
  behindBytes: mb,
} as const

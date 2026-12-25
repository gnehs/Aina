const MB = 1024 * 1024

/** One push, before anything of it is kept. */
export const pushLimits = {
  /** The pack as it arrives, still compressed. */
  packBytes: 50 * MB,
  objects: 50_000,
  /** The most git may allocate at once, so one object cannot unpack into all the memory there is. */
  allocBytes: 64 * MB,
  /** The tree main would point at. */
  files: 2_000,
  fileBytes: 5 * MB,
  treeBytes: 20 * MB,
  timeoutMs: 60_000,
} as const

export const buildLimits = {
  timeoutMs: 20_000,
  memoryMb: 2048,
  outputBytes: 25 * MB,
  /** Builds nobody published that are kept for each app. */
  keep: 20,
  /** Older versions that were live, besides those that something still needs (`needed` in builds.ts). */
  keepPublished: 20,
  /** Builds of one app cleaned up in one go. An upgrade can leave hundreds, and others wait meanwhile. */
  goAtOnce: 10,
} as const

/** The npm packages one app is built with (packages/). */
export const packageLimits = {
  packages: 400,
  /** Compressed, as npm sends them. */
  tarballBytes: 128 * MB,
  totalBytes: 200 * MB,
  /** Unpacked, over the packages a build really opens. */
  unpackedBytes: 600 * MB,
  files: 60_000,
  /**
   * While at least one of a build's downloads runs, not while they wait for a turn. 200 MB in this time takes
   * about 9 Mbps.
   */
  downloadMs: 180_000,
  /** Requests to npm at once, over every build. */
  atOnce: 12,
  /** Everything kept for later builds. What was used longest ago goes first. */
  keptBytes: 2048 * MB,
} as const

/** What one project may ask npm for in one hour, by its lockfile and by its commands together (packages/npm.ts). */
export const askLimits = {
  requests: 3_000,
  /** Names npm does not know. A made-up name can carry something out, so there are few. */
  unknown: 30,
} as const

/** Answers for a project's own pnpm (packages/mirror.ts). */
export const mirrorLimits = {
  /** Over every project: a list can be tens of megabytes. */
  atOnce: 8,
  listBytes: 64 * MB,
  /** For a whole answer: a package may be 128 MB, and goes no faster than the command reads it. */
  timeoutMs: 180_000,
} as const

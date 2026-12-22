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
  memoryMb: 1024,
  outputBytes: 25 * MB,
  /** Builds nobody published that are kept for each app. Published ones stay. */
  keep: 20,
} as const

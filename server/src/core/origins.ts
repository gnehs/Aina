/** The addresses Aina is opened at, as the settings have them, and which of them serve for what. */

export const sitesOf = (origins: readonly string[]): URL[] =>
  origins.flatMap((o) => (URL.canParse(o) ? [new URL(o)] : []))

export const isHttps = (u: URL): boolean => u.protocol === 'https:'

/** The first address on HTTPS, or null. The others are often of a network that is nobody else's business. */
export const httpsOrigin = (origins: readonly string[]): string | null => sitesOf(origins).find(isHttps)?.origin ?? null

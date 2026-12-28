/**
 * The look the app named in its aina.json (docs/decisions/83). The platform writes it on <html> before anything
 * draws, and never changes it on an open page. A page that says none is a tool.
 */
export const pageLook = (): string =>
  (typeof document === 'undefined' ? null : document.documentElement.dataset.ainaLook) ?? 'tool'

/** The app's own icon as an address, which the platform puts in its page. */
export const appIcon = (): string | null =>
  document.querySelector<HTMLMetaElement>('meta[name="aina-icon"]')?.content ?? null

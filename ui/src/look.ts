/**
 * Whether the app named a look in its aina.json (docs/decisions/83). The platform writes it on <html> before
 * anything draws, and never changes it on an open page. An app without one keeps the elements it always had,
 * so a component that is built differently with a look asks here first.
 */
export const pageLook = (): string | null =>
  typeof document === 'undefined' ? null : (document.documentElement.dataset.ainaLook ?? null)

/** The app's own icon as an address, which the platform gives a page with a look. */
export const appIcon = (): string | null =>
  document.querySelector<HTMLMetaElement>('meta[name="aina-icon"]')?.content ?? null

import { appPicture } from '../apps/picture'
import { type AppPlace, openFile, pathOf } from '../core/app-places'
import type { CoverColor } from '../core/covers'

/** Only what is live, for people with an account or for whoever has the link. A version nobody chose is not installed. */
export const mayInstall = ({ at }: AppPlace): boolean => at.kind === 'live' || at.kind === 'link'

/**
 * What a browser puts on a home screen: the name and icon the app has in Aina. `id` is how a device knows the
 * app again, so it may never change; Aina's own is `/` (web/public/manifest.webmanifest). For a link it is the
 * whole address, since that is all there is to open it with. `plain`: this browser says nothing of what it asks for.
 */
export function appManifest(
  app: { readonly title: string; readonly icon: string | null; readonly cover: { readonly color: CoverColor } },
  place: AppPlace,
  plain: boolean,
): string {
  const base = pathOf(place)
  const icon = (size: 'small' | 'large' | 'shaped', purpose: 'any' | 'maskable') => ({
    src: appPicture(app.icon, app.cover.color, size),
    sizes: size === 'small' ? '192x192' : '512x512',
    type: 'image/png',
    purpose,
  })
  return JSON.stringify({
    id: base,
    name: app.title,
    short_name: app.title,
    start_url: plain ? `${base}${openFile}` : base,
    scope: base,
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    icons: [icon('small', 'any'), icon('large', 'any'), icon('shaped', 'maskable')],
  })
}

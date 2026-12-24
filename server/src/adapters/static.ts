/** The built web app (web/dist) as files, served after every API route. */
import { languages, original } from '../core/languages'
import { currentLanguage } from '../core/speaking'
import type { StaticHandler } from './http'

type Context = Parameters<StaticHandler>[0]

/** What this needs of Hono's `serveStatic`; main.ts passes it in, since only main.ts knows it runs on Bun. */
export type ServeStatic = (options: {
  root: string
  path?: string
  precompressed?: boolean
  onFound?: (path: string, c: Context) => void
}) => StaticHandler

const cached = (value: string) => (_path: string, c: Context) => c.header('cache-control', value)

/**
 * Files under /assets/ carry a hash of their content in the name, so a browser may keep one for good and
 * never ask again; the spreadsheet alone is 6.6 MB of script. A name that is gone is a 404, not the
 * page: a tab from before an update must not take HTML for a script. The build puts a `.br` and a `.gz`
 * next to each (web/vite.config.ts); browsers accept `br` only over HTTPS or on localhost.
 *
 * Everything else is the page itself, in the language of the request (web/languages.ts makes one for each).
 * It is checked again on every visit, so an update shows on the next one.
 */
export function webApp(serve: ServeStatic, root: string): StaticHandler[] {
  const assets = serve({ root, precompressed: true, onFound: cached('public, max-age=31536000, immutable') })
  const pages = new Map(
    languages.map((l) => {
      const path = l === original ? 'index.html' : `index.${l}.html`
      return [l, serve({ root, path, onFound: cached('no-cache') })] as const
    }),
  )
  const page: StaticHandler = (c, next) => pages.get(currentLanguage())?.(c, next) ?? next()
  return [
    async (c, next) => {
      if (!c.req.path.startsWith('/assets/')) return next()
      return (await assets(c, async () => {})) ?? c.notFound()
    },
    (c, next) => (c.req.path === '/' ? page(c, next) : next()),
    serve({ root, onFound: cached('no-cache') }),
    page,
  ]
}

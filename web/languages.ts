import type { ServerResponse } from 'node:http'
import type { Plugin, Rolldown } from 'vite'
import { isLanguage, type Language, languages, original, wantedLanguage } from '../server/src/core/languages'

const at = (path: string) => new URL(path, import.meta.url).pathname
const files = {
  text: at('src/text.ts'),
  programs: at('../server/src/core/text-programs.ts'),
  server: at('../server/src/core/text.ts'),
  chosen: at('src/languages/index.ts'),
  said: at('src/languages/said.ts'),
}

/** The script that brings one language's words. The page loads it before the app's own. */
const script = (l: Language) => `\0aina-words/${l}`
const wordsIn = (l: Language) => {
  const [web, programs, exported] =
    l === original
      ? [files.text, files.programs, 'zhTW']
      : [at(`src/languages/${l}.ts`), at(`../server/src/core/languages/programs.${l}.ts`), 'programs']
  return `import { text } from ${JSON.stringify(web)}
import { ${exported} as programs } from ${JSON.stringify(programs)}
import { say } from ${JSON.stringify(files.said)}
say({ text, fileNameWords: programs.fileNameWords })`
}

const pageIn = (html: string, l: Language, head: string) => {
  const page = html.replace(/<html lang="[^"]*"/, `<html lang="${l}"`).replace('<script type="module"', `${head}$&`)
  if (!page.includes(`<html lang="${l}"`) || !page.includes(head))
    throw new Error('index.html has lost its <html lang>')
  return page
}
const pageName = (l: Language) => (l === original ? 'index.html' : `index.${l}.html`)

/**
 * One page for each language (docs/decisions/59), and each asks for the words of that language only. What
 * imports src/text.ts gets src/languages/index.ts instead, which hands out the words the page's first script
 * brought. Scripts of a page run in the order they stand in it, so nothing here waits on a top-level await:
 * WebKit before Safari 27 runs a module that several others wait for too early, and a language that waits for
 * the chunk that waits for it never comes.
 */
export function words(): Plugin {
  const scripts = new Map<Language, string>()
  return {
    name: 'aina-languages',
    enforce: 'pre',
    buildStart() {
      if (this.environment.mode !== 'build') return
      for (const l of languages)
        scripts.set(l, this.emitFile({ type: 'chunk', id: script(l), name: `words-${l}`, preserveSignature: false }))
    },
    async resolveId(source, importer) {
      if (source.startsWith('\0aina-words/')) return source
      if (importer?.startsWith('\0aina-words/')) return null
      // BlockNote has every language in one file. Under a name of its own for each, a build keeps what is used.
      const own = this.environment.mode === 'build' && importer?.match(/\/kinds\/doc\/words\/([\w-]+)\.ts$/)?.[1]
      if (own && source === '@blocknote/core/locales') {
        const all = await this.resolve(source, importer, { skipSelf: true })
        return all && `${all.id}?${own}`
      }
      if (!/(^|\/)text(-programs)?$/.test(source)) return null
      const id = (await this.resolve(source, importer, { skipSelf: true }))?.id
      if (id === files.server) return this.error(`${importer} would bring all the words of the server`)
      return id === files.text || id === files.programs ? files.chosen : null
    },
    load: (id) => (id.startsWith('\0aina-words/') ? wordsIn(id.slice('\0aina-words/'.length) as Language) : null),
    /** The words themselves, without what makes the server answer everyone in their own language. */
    transform(source, id) {
      if (id !== files.programs) return null
      const plain = source
        .replace(/^import .* from '\.\/(languages\/programs\..*|speaking)'\n/gm, '')
        .replace(/\nconst all = spoken[\s\S]*$/, '\n')
      if (/spoken|languages\/programs/.test(plain)) this.error('text-programs.ts is not as web/languages.ts expects it')
      return plain
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const page = bundle['index.html']
        if (page?.type !== 'asset') return this.error('no index.html was built')
        const html = String(page.source)
        const chunk = (name: string): Rolldown.OutputChunk => {
          const found = bundle[name]
          return found?.type === 'chunk' ? found : this.error(`no chunk ${name}`)
        }
        const behind = (name: string, seen = new Set<string>()): Set<string> => {
          for (const next of chunk(name).imports) if (!seen.has(next)) behind(next, seen.add(next))
          return seen
        }
        const app = Object.values(bundle).find((c) => c.type === 'chunk' && c.facadeModuleId?.endsWith('/index.html'))
        for (const l of languages) {
          const name = this.getFileName(scripts.get(l) ?? '')
          const needs = [...behind(name)]
          if (!app || needs.includes(app.fileName)) this.error(`${name} runs after the app that needs it`)
          const head = [
            ...needs.filter((n) => !html.includes(n)).map((n) => `<link rel="modulepreload" crossorigin href="/${n}">`),
            `<script type="module" crossorigin src="/${name}"></script>`,
          ]
          const said = pageIn(html, l, head.map((tag) => `${tag}\n    `).join(''))
          if (l === original) page.source = said
          else this.emitFile({ type: 'asset', fileName: pageName(l), source: said })
        }
      },
    },

    /** The dev server has the one page, in the language of `?lang=` or else of the browser. */
    configureServer(server) {
      server.middlewares.use((req, _: ServerResponse, next) => {
        const url = new URL(req.originalUrl ?? '/', 'http://localhost')
        if (req.headers.accept?.includes('text/html') && !url.searchParams.has('lang')) {
          url.searchParams.set('lang', wantedLanguage(req.headers['accept-language']) ?? original)
          req.originalUrl = `${url.pathname}${url.search}`
        }
        next()
      })
    },
    transformIndexHtml(html, { server, originalUrl }) {
      if (!server) return html
      const asked = new URL(originalUrl ?? '/', 'http://localhost').searchParams.get('lang')
      const l = isLanguage(asked) ? asked : original
      return pageIn(html, l, `<script type="module" src="/@id/__x00__aina-words/${l}"></script>\n    `)
    },
  }
}

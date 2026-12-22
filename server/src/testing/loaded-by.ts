/** Preloaded into a child in place of serving: prints the files it has loaded by the time it would lock itself in. */
import { plugin } from 'bun'

plugin({
  name: 'loaded',
  setup(build) {
    build.onLoad({ filter: /\/isolate\/serve\.ts$/ }, () => ({
      loader: 'ts',
      contents: 'export function serve() { console.log(JSON.stringify(Object.keys(require.cache))); process.exit(0) }',
    }))
  },
})

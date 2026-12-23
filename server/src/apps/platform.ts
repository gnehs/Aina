/** What the platform brings to every app it builds, and where that is. */
import { realpathSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..', '..')
const packages = join(root, 'server', 'node_modules')
const sdkRoot = join(root, 'sdk')
const uiRoot = join(root, 'ui')
const sdk = join(sdkRoot, 'src')
/** The SDK has the React every app gets among its packages (sdk/package.json). */
export const reactRoot = join(sdkRoot, 'node_modules')

/** All a build may read, apart from the app's own source. */
export const platformFolders = [sdkRoot, uiRoot, packages, join(root, 'node_modules')]

export const esbuildWasm = join(packages, 'esbuild-wasm/esbuild.wasm')
/**
 * For the program of an app's server: what stands around it, what `@aina/sdk` is there, and what the global
 * `fetch` is, since there is no network to reach with it.
 */
export const serverStart = realpathSync(join(sdk, 'backend.ts'))
export const serverSdk = realpathSync(join(sdk, 'backend-sdk.ts'))
export const noFetch = realpathSync(join(sdk, 'backend-fetch.ts'))
/** What every app's page runs before the app. */
export const pageStart = realpathSync(join(sdk, 'page.ts'))
/** Aina's own icons, and the module of @aina/ui that a build fills in with the ones an app draws. */
export const solarDrawings = realpathSync(join(uiRoot, 'src/solar.svg'))
export const solar = realpathSync(join(uiRoot, 'src/solar.ts'))

/**
 * What an app may import without adding it. The versions are the platform's, the same for every
 * app. By real path, so there is one copy of React whoever asks for it.
 */
export const approved: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries({
    react: join(reactRoot, 'react/index.js'),
    'react/jsx-runtime': join(reactRoot, 'react/jsx-runtime.js'),
    'react/jsx-dev-runtime': join(reactRoot, 'react/jsx-dev-runtime.js'),
    'react-dom': join(reactRoot, 'react-dom/index.js'),
    'react-dom/client': join(reactRoot, 'react-dom/client.js'),
    '@aina/sdk': join(sdk, 'index.ts'),
    '@aina/sdk/style.css': join(sdk, 'style.css'),
    '@aina/ui': join(uiRoot, 'src/index.ts'),
    'lucide-react': join(uiRoot, 'node_modules/lucide-react/dist/esm/lucide-react.mjs'),
  }).map(([name, path]) => [name, realpathSync(path)]),
)

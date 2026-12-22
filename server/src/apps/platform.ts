/** What the platform brings to every app it builds, and where that is. */
import { realpathSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..', '..')
const packages = join(root, 'server', 'node_modules')
const sdkRoot = join(root, 'sdk')
const uiRoot = join(root, 'ui')
const sdk = join(sdkRoot, 'src')
/** The SDK has the React every app gets among its packages (sdk/package.json). */
const brought = join(sdkRoot, 'node_modules')

/** All a build may read, apart from the app's own source. */
export const platformFolders = [sdkRoot, uiRoot, packages, join(root, 'node_modules')]

export const esbuildWasm = join(packages, 'esbuild-wasm/esbuild.wasm')
/** What every app's page runs before the app. */
export const pageStart = realpathSync(join(sdk, 'page.ts'))

/**
 * Everything an app may import besides its own files. The versions are the platform's, the same for every
 * app. By real path, so there is one copy of React whoever asks for it.
 */
export const approved: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries({
    react: join(brought, 'react/index.js'),
    'react/jsx-runtime': join(brought, 'react/jsx-runtime.js'),
    'react/jsx-dev-runtime': join(brought, 'react/jsx-dev-runtime.js'),
    'react-dom': join(brought, 'react-dom/index.js'),
    'react-dom/client': join(brought, 'react-dom/client.js'),
    '@aina/sdk': join(sdk, 'index.ts'),
    '@aina/sdk/style.css': join(sdk, 'style.css'),
    '@aina/ui': join(uiRoot, 'src/index.ts'),
    'lucide-react': join(uiRoot, 'node_modules/lucide-react/dist/esm/lucide-react.mjs'),
  }).map(([name, path]) => [name, realpathSync(path)]),
)

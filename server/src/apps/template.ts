import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { maxSites } from '../core/apps'
import { coverColorNames, coverLimits, coverPictures } from '../core/covers'
import type { LookWish } from '../core/looks'
import { currentLanguage } from '../core/speaking'
import { text } from '../core/text'
import { connectLimits } from './connect'
import { document } from './documents'
import { buildLimits, packageLimits, pushLimits } from './limits'
import { lucideVersion, uiDeclaration } from './ui-guide'

/**
 * What a repo starts with. The root files are written once, into an empty repo; each new page gets its
 * own folder. Agents may change all of it: nothing here is read by the platform except aina.json, the
 * source under apps/ and packages/, and the names in packages' package.json.
 */
export type RepoFile = { readonly path: string; readonly content: string }

const sdk = join(import.meta.dir, '..', '..', '..', 'sdk')
const sdkPackage: { dependencies: { react: string } } = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8'))
const reactVersion = sdkPackage.dependencies.react
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const MB = 1024 * 1024

/** The SDK's own types as a declaration file, with what it exports, in the language of now. */
export function sdkDeclaration(): string {
  const types = document(currentLanguage(), 'sdk/src/types.ts')
  const body = types.slice(types.indexOf('*/') + 2).trim()
  const names = [...(body.match(/export interface Sdk \{[\s\S]*?\n\}/)?.[0] ?? '').matchAll(/^ {2}(\w+)[(:]/gm)].map(
    (m) => m[1],
  )
  const indented = body.replace(/^(?=.)/gm, '  ')
  const values = names.map((n) => `  export const ${n}: Sdk['${n}']`).join('\n')
  return `// ${text.apps.files.sdk}\ndeclare module '@aina/sdk' {\n${indented}\n\n${values}\n}\n\ndeclare module '@aina/sdk/style.css'\ndeclare module '*.css'\ndeclare module '*.png'\ndeclare module '*.jpg'\ndeclare module '*.webp'\ndeclare module '*.svg'\n`
}

/** The numbers in agents-guide.md, by the name it has them under. */
const numbers: Readonly<Record<string, string | number>> = {
  sites: maxSites,
  connections: connectLimits.connections,
  react: reactVersion,
  lucide: lucideVersion ?? '',
  packages: packageLimits.packages,
  packagesMB: packageLimits.totalBytes / MB,
  pushMB: pushLimits.packBytes / MB,
  files: pushLimits.files,
  repoMB: pushLimits.treeBytes / MB,
  fileMB: pushLimits.fileBytes / MB,
  buildSeconds: buildLimits.timeoutMs / 1000,
  coverColors: coverColorNames.map((name) => `\`${name}\``).join(' '),
  coverLine: coverLimits.line,
  coverPoints: coverLimits.points,
  coverPoint: coverLimits.point,
  coverPictures: coverPictures.count,
  coverPicturesMB: coverPictures.bytes / MB,
}

/**
 * AGENTS.md, in the language of now. A repo gets it once and keeps it, so read_skill hands out the current one
 * with build-app. What an agent does in which order, and what goes wrong, is in skills/, and not repeated here.
 */
export const agentsGuide = (): string =>
  document(currentLanguage(), 'server/src/apps/agents-guide.md').replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const number = numbers[name]
    if (number === undefined) throw new Error(`agents-guide.md: no number is called ${name}`)
    return String(number)
  })

const rootFiles = (): RepoFile[] => [
  { path: 'AGENTS.md', content: agentsGuide() },
  { path: 'CLAUDE.md', content: '@AGENTS.md\n' },
  // Not what app-kit has: every pnpm install would put it on the disk once more, for each project.
  {
    path: 'package.json',
    content: json({
      private: true,
      type: 'module',
      scripts: { typecheck: 'tsc --noEmit' },
    }),
  },
  // Read by pnpm where the code is written, never by the platform.
  {
    path: 'pnpm-workspace.yaml',
    content: `packages:\n  - apps/*\n  - packages/*\n# ${text.apps.files.packages}\nignoreWorkspaceRootCheck: true\n`,
  },
  {
    path: 'tsconfig.json',
    content: json({
      compilerOptions: {
        target: 'ES2023',
        module: 'ESNext',
        moduleResolution: 'bundler',
        lib: ['ES2023', 'DOM', 'DOM.Iterable'],
        jsx: 'react-jsx',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
      include: ['apps', 'packages', 'types'],
    }),
  },
  { path: 'types/aina-sdk.d.ts', content: sdkDeclaration() },
  { path: 'types/aina-ui.d.ts', content: uiDeclaration() },
  { path: '.gitignore', content: 'node_modules/\ndist/\n' },
]

/** Most of what is asked for is something to come back to and work in. */
const firstLook: LookWish = { style: 'tool' }
const appFiles = (dir: string, look: LookWish | null): RepoFile[] => [
  {
    path: `apps/${dir}/aina.json`,
    content: json({ read: [], write: [], files: false, sites: [], ...(look && { look }) }),
  },
  { path: `apps/${dir}/package.json`, content: json({ name: dir, private: true, type: 'module' }) },
  // Apart from the component, so that a save while aina-dev shows the app does not start the page over.
  {
    path: `apps/${dir}/src/main.tsx`,
    content: `import { createRoot } from 'react-dom/client'
import { App } from './App'

createRoot(document.getElementById('root')!).render(<App />)
`,
  },
  {
    path: `apps/${dir}/src/App.tsx`,
    content: `import { type Me, me } from '@aina/sdk'
import { EmptyState, Page } from '@aina/ui'
import { useEffect, useState } from 'react'

export function App() {
  const [person, setPerson] = useState<Me | null>(null)
  useEffect(() => {
    void me().then(setPerson)
  }, [])
  return (
    <Page title="新的 APP" description={person?.name ? \`\${person.name}，你好\` : undefined}>
      <EmptyState title="這個 APP 還沒寫好">
        告訴你的 AI 夥伴你想要什麼，寫好後會出現在這裡。
      </EmptyState>
    </Page>
  )
}
`,
  },
]

export const templateFor = (dirs: readonly string[], empty: boolean): RepoFile[] => [
  ...(empty ? rootFiles() : []),
  ...dirs.flatMap((dir) => appFiles(dir, firstLook)),
]

const hashed = (type: 'blob' | 'tree', body: Buffer) =>
  createHash('sha1').update(`${type} ${body.length}\0`).update(body).digest()

/**
 * Whether the folder of an app is as the template left it, by git's own name for it, and not one somebody wrote in.
 * Folders made before there were looks have none in their aina.json, and are nobody's work either.
 */
export const isUntouched = (folder: string, dir: string): boolean =>
  [firstLook, null].some((look) => folder === folderHash(appFiles(dir, look), dir))

function folderHash(files: readonly RepoFile[], dir: string): string {
  const treeOf = (folder: string): Buffer => {
    const rows = new Map<string, Buffer>()
    for (const { path, content } of files) {
      if (!path.startsWith(folder)) continue
      const [name = '', ...deeper] = path.slice(folder.length).split('/')
      const entry = deeper.length ? `40000 ${name}\0` : `100644 ${name}\0`
      const hash = deeper.length ? treeOf(`${folder}${name}/`) : hashed('blob', Buffer.from(content))
      // Git sorts a folder as if its name ended in a slash.
      rows.set(deeper.length ? `${name}/` : name, Buffer.concat([Buffer.from(entry), hash]))
    }
    const sorted = [...rows].toSorted(([a], [b]) => (a < b ? -1 : 1))
    return hashed('tree', Buffer.concat(sorted.map(([, row]) => row)))
  }
  return treeOf(`apps/${dir}/`).toString('hex')
}

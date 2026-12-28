/**
 * A sample that is made of real files, in server/samples/<name>: `app/` is the source of its APP, `repo/`
 * goes in the root of the project's repo (which packages the APP needs, and their versions). What depends
 * on who it is made for is handed in.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import type { RepoFile } from '../apps/template'

const samplesDir = join(import.meta.dir, '..', '..', 'samples')

export type SampleSource = {
  /** Put beside the app's own files, by their path in its folder. */
  readonly generated: Readonly<Record<string, string>>
  /** Laid over what `app/aina.json` says. */
  readonly manifest: object
  /** What `{{name}}` in a page of HTML stands for. */
  readonly words: Readonly<Record<string, string>>
}

const escaped = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** Every file under `dir`, by its path from there. A folder that is not there holds none. */
function under(dir: string): [path: string, content: string][] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort()
    .map((path) => [path.split(sep).join('/'), readFileSync(join(dir, path), 'utf8')])
}

/** The files of the sample's repo, for an app in `apps/<app>`. `*.d.ts` is only for this repo's typecheck. */
export function sampleFiles(name: string, app: string, source: SampleSource): RepoFile[] {
  const own = under(join(samplesDir, name, 'app'))
    .filter(([path]) => !path.endsWith('.d.ts'))
    .map(([path, content]): [string, string] => {
      if (path === 'aina.json') {
        return [path, `${JSON.stringify({ ...JSON.parse(content), ...source.manifest }, null, 2)}\n`]
      }
      if (!path.endsWith('.html')) return [path, content]
      return [path, content.replace(/\{\{(\w+)\}\}/g, (_, key: string) => escaped(source.words[key] ?? ''))]
    })
  return [
    ...under(join(samplesDir, name, 'repo')).map(([path, content]) => ({ path, content })),
    ...[...own, ...Object.entries(source.generated)].map(([path, content]) => ({
      path: `apps/${app}/${path}`,
      content,
    })),
  ]
}

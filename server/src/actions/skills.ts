import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentsGuide, sdkDeclaration } from '../apps/template'
import { dashboardExample, uiCatalog, uiDeclaration } from '../apps/ui-guide'

/**
 * How to work in Aina, for agents: skills/<name>/SKILL.md at the root of the repo, with the files each
 * one links to. They are part of this version of Aina, the same for everyone, and say nothing about
 * anyone's project. Everything is read once, here, so a name or a path a caller sends is only ever
 * looked up among these.
 */
export type Skill = {
  readonly name: SkillName
  readonly description: string
  readonly content: string
  readonly files: ReadonlyMap<string, string>
}
export const skillNames = ['build-app', 'app-data', 'app-ui', 'debug-app', 'work-in-aina'] as const
export type SkillName = (typeof skillNames)[number]

const root = join(import.meta.dir, '..', '..', '..')
const read = (...path: string[]) => readFileSync(join(root, ...path), 'utf8')

/** Files a skill hands out that are kept somewhere else, so there is one of each. */
const kept: { readonly [name in SkillName]?: Readonly<Record<string, string>> } = {
  'build-app': { 'AGENTS.md': agentsGuide },
  'app-data': { 'aina-sdk.d.ts': sdkDeclaration() },
  'app-ui': { 'components.md': uiCatalog, 'dashboard.tsx': dashboardExample, 'aina-ui.d.ts': uiDeclaration() },
}

function load(name: SkillName): Skill {
  const found = readdirSync(join(root, 'skills', name), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(join(root, 'skills', name).length + 1))
    .filter((path) => path !== 'SKILL.md')
    .sort()
  const [, head = '', content = ''] = read('skills', name, 'SKILL.md').match(/^---\n([\s\S]*?)\n---\n+([\s\S]*)$/) ?? []
  return {
    name,
    description: head.match(/^description: (.+)$/m)?.[1] ?? '',
    content,
    files: new Map([
      ...found.map((path) => [path, read('skills', name, path)] as const),
      ...Object.entries(kept[name] ?? {}),
    ]),
  }
}

export const skills: ReadonlyMap<SkillName, Skill> = new Map(skillNames.map((n) => [n, load(n)]))

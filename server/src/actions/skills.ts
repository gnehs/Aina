import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { document, documentIn } from '../apps/documents'
import { agentsGuide, sdkDeclaration } from '../apps/template'
import { dashboardExample, mapExample, uiCatalog, uiDeclaration } from '../apps/ui-guide'
import { type Language, languages, original } from '../core/languages'
import { currentLanguage, inLanguage } from '../core/speaking'

/**
 * How to work in Aina, for agents: skills/<name>/SKILL.md at the root of the repo, with the files each
 * one links to. They are part of this version of Aina, the same for everyone who reads a language, and say
 * nothing about anyone's project. Everything is read once, here, so a name or a path a caller sends is only ever
 * looked up among these.
 */
export type Skill = {
  readonly name: SkillName
  readonly description: string
  readonly content: string
  readonly files: ReadonlyMap<string, string>
}
export const skillNames = ['build-app', 'app-data', 'app-ui', 'debug-app', 'draw-picture', 'work-in-aina'] as const
export type SkillName = (typeof skillNames)[number]

const root = join(import.meta.dir, '..', '..', '..')

/** Files a skill hands out that are kept somewhere else, so there is one of each. */
const kept: { readonly [name in SkillName]?: () => Readonly<Record<string, string>> } = {
  'build-app': () => ({ 'AGENTS.md': agentsGuide() }),
  'app-data': () => ({ 'aina-sdk.d.ts': sdkDeclaration() }),
  'app-ui': () => ({
    'components.md': uiCatalog(),
    'dashboard.tsx': dashboardExample(),
    'map.tsx': mapExample(),
    'aina-ui.d.ts': uiDeclaration(),
  }),
}
const filesOf = Object.fromEntries(
  skillNames.map((name) => [
    name,
    readdirSync(join(root, 'skills', name), { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name).slice(join(root, 'skills', name).length + 1))
      .filter((path) => path !== 'SKILL.md')
      .sort(),
  ]),
) as Record<SkillName, string[]>

function load(name: SkillName): Skill {
  const read = (path: string) => document(currentLanguage(), `skills/${name}/${path}`)
  const [, head = '', content = ''] = read('SKILL.md').match(/^---\n([\s\S]*?)\n---\n+([\s\S]*)$/) ?? []
  return {
    name,
    description: head.match(/^description: (.+)$/m)?.[1] ?? '',
    content,
    files: new Map([
      ...filesOf[name].map((path) => [path, read(path)] as const),
      ...Object.entries(kept[name]?.() ?? {}),
    ]),
  }
}

/** One that is not translated yet is whole in the original: a skill never mixes two languages. */
const inOne = (name: SkillName, l: Language) =>
  inLanguage(documentIn(l, `skills/${name}/SKILL.md`) === null ? original : l, () => load(name))
export type Skills = ReadonlyMap<SkillName, Skill>
const all: ReadonlyMap<Language, Skills> = new Map(
  languages.map((l) => [l, new Map(skillNames.map((name) => [name, inOne(name, l)]))]),
)

export const skillsIn = (language: Language): Skills => all.get(language) ?? new Map()

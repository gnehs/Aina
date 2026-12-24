/** Links between the documents people read: the file is there, and so is the heading. */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { targets } from './documents'
import { repo } from './modules'

/** Only what follows the current version. A link to a tag names a file as it was then. */
const ours = /^https:\/\/github\.com\/gnehs\/Aina\/blob\/main\//

const outsideFences = (content: string) => content.replace(/^(`{3,})[\s\S]*?^\1$/gm, '')
/** As GitHub names a heading's anchor. */
const slug = (heading: string) =>
  heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replaceAll(' ', '-')

const anchors = new Map<string, ReadonlySet<string>>()
function anchorsOf(path: string): ReadonlySet<string> {
  const has = anchors.get(path)
  if (has) return has
  const content = outsideFences(readFileSync(join(repo, path), 'utf8'))
  const seen = new Map<string, number>()
  const headings = [...content.matchAll(/^#{1,6} +(.+?)(?: #+)?$/gm)].map(([, heading = '']) => {
    const name = slug(heading)
    const n = seen.get(name) ?? 0
    seen.set(name, n + 1)
    return n ? `${name}-${n}` : name
  })
  const named = [...content.matchAll(/<a (?:id|name)="([^"]+)"/g)].map(([, name = '']) => name)
  const all = new Set([...headings, ...named])
  anchors.set(path, all)
  return all
}

const guides = () =>
  readdirSync(join(repo, 'docs/guide'), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith('.md'))
    .map((f) => join(f.parentPath, f.name).slice(repo.length + 1))
const readmes = () => readdirSync(repo).filter((f) => /^README(\.[\w-]+)?\.md$/.test(f))

/** Links from the program into the guide are in its own files, whole. */
const programs = ['web/src/ui/settings/ServerSettings.tsx', 'deploy/release-notes.sh']

/** What Aina 0.1 and 0.2 and pages elsewhere link to, from when these documents were in Chinese. */
const published = [
  'README.md#開始使用',
  'docs/guide/agents.md#連接-ai-夥伴',
  'docs/guide/data.md#備份',
  'docs/guide/install.md#從別的裝置連線要列出網址',
  'docs/guide/install.md#用-docker-啟動',
  'docs/guide/install.md#用發佈好的映像',
  'docs/guide/install.md#檔案的擁有者',
  'docs/guide/install.md#更新-composeyaml',
  'docs/guide/install.md#升級',
  'docs/guide/install.md#cloudflare',
  'docs/guide/terminal.md#app-的後端',
]

export function brokenLinks(): string[] {
  const linked = [...readmes(), ...guides()].flatMap((from) => {
    const content = outsideFences(readFileSync(join(repo, from), 'utf8'))
    return [...content.matchAll(targets)].map((m) => [from, m[2] ?? m[4] ?? ''] as const)
  })
  const said = programs.flatMap((from) =>
    [
      ...readFileSync(join(repo, from), 'utf8').matchAll(
        /https:\/\/github\.com\/gnehs\/Aina\/blob\/main\/[^\s|'"`)>$]+/g,
      ),
    ].map(([url]) => [from, url] as const),
  )
  const old = published.map((link) => ['a link from before', `/${link}`] as const)
  return [...linked, ...said, ...old].flatMap(([from, link]) => {
    if (/^[a-z]+:/i.test(link) && !ours.test(link)) return []
    const [path = '', anchor] = link.replace(ours, '/').split('#')
    const to = path.startsWith('/') ? path.slice(1) : path ? normalize(join(dirname(from), path)) : from
    if (!existsSync(join(repo, to))) return [`${from}: no file at ${link}`]
    if (!anchor || !to.endsWith('.md')) return []
    return anchorsOf(to).has(decodeURIComponent(anchor)) ? [] : [`${from}: no heading at ${link}`]
  })
}

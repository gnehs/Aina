import type { BuildIssue } from '../core/apps'
import { isIcon, similarIcons } from '../core/icons'
import { drawingsIn } from '../core/solar-drawings'
import { text } from '../core/text'
import { readGiven } from '../isolate/files'
import type { SourceFile } from './bundle'
import { solarDrawings } from './platform'

/**
 * `<AinaIcon name="…">`: which of Aina's own icons an app draws, so that it carries those and not all 1.9 MB.
 * Runs in the child process that builds.
 */
/** Kept in the built script, where CC BY 4.0's credit has to be: who drew them, under what terms, what was changed. */
const credit = (first: string) => {
  const [, version = ''] = first.match(/Solar Icons (\S+)/) ?? []
  return `/*! Solar Icons ${version} (bold) by 480 Design, https://solar-icons.dev, CC BY 4.0, https://creativecommons.org/licenses/by/4.0/. Changed: coordinates rounded to two decimals. */`
}

/** The attributes of a tag that starts at `from`, up to the `>` that is in no quotes or braces. */
function attributes(source: string, from: number): string {
  let depth = 0
  let quote = ''
  for (let i = from; i < source.length; i++) {
    const c = source[i] ?? ''
    if (quote) quote = c === quote ? '' : quote
    else if (c === '"' || c === "'" || c === '`') quote = c
    else if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return source.slice(from, i)
  }
  return source.slice(from)
}

/** A name that is no icon, and where it stands in the text of a file, which may be a comment. */
export type WrongIcon = { readonly name: string; readonly issue: BuildIssue }

/** Names written where the icon is are checked. One that comes from a variable may be any text in the source that is one. */
export function iconsIn(files: readonly SourceFile[]): {
  names: readonly string[]
  wrong: readonly WrongIcon[]
} {
  const names = new Set<string>()
  const wrong: WrongIcon[] = []
  let elsewhere = false
  const sources = files.filter((f) => f.encoding === 'utf8' && /\.[jt]sx?$/.test(f.path))
  for (const { path, content } of sources) {
    const tags = [...content.matchAll(/<AinaIcon\b/g)]
    if (!tags.length && /\bAinaIcon\b/.test(content)) elsewhere = true
    for (const { index } of tags) {
      const said = attributes(content, index).match(/\sname\s*=\s*(?:\{\s*)?(["'`])([^"'`$]*)\1/)
      if (!said) {
        elsewhere = true
        continue
      }
      const name = said[2] ?? ''
      if (isIcon(name)) names.add(name)
      else {
        const before = content.slice(0, index + (said.index ?? 0) + 1).split('\n')
        const line = content.split('\n')[before.length - 1] ?? ''
        const issue = {
          file: path,
          line: before.length,
          column: (before.at(-1)?.length ?? 0) + 1,
          message: text.apps.build.noIcon(name, similarIcons(name)),
          source: line.trim().slice(0, 200),
        }
        wrong.push({ name, issue })
      }
    }
  }
  if (elsewhere) {
    for (const { content } of sources) {
      for (const [, , name = ''] of content.matchAll(/(["'`])([a-z0-9]+(?:-[a-z0-9]+)*)\1/g))
        if (isIcon(name)) names.add(name)
    }
  }
  return { names: [...names].toSorted(), wrong }
}

/** The module AinaIcon reads, with these icons in it. */
export function drawings(names: readonly string[]): string {
  if (!names.length) return 'export const solar = {}'
  const file = readGiven(solarDrawings).toString('utf8')
  const all = drawingsIn(file)
  const chosen = Object.fromEntries(names.map((n) => [n, all.get(n) ?? '']))
  return `${credit(file.slice(0, 200))}\nexport const solar = ${JSON.stringify(chosen)}`
}

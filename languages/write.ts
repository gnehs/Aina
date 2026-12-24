/** Makes a translation's file from the original as it is now, for zh-CN and for whoever starts a new one. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type ModuleName, modules, repo, scaffold, type Translation } from './modules'
import { toSimplified } from './zh-cn'

const formatted = (path: string, source: string): string => {
  const run = Bun.spawnSync([join(repo, 'node_modules/.bin/biome'), 'check', '--write', `--stdin-file-path=${path}`], {
    cwd: repo,
    stdin: Buffer.from(source),
  })
  if (run.exitCode !== 0) throw new Error(`${path}: ${run.stderr}`)
  return run.stdout.toString()
}

export const copyOf = (name: ModuleName, l: Translation): { path: string; content: string } => {
  const path = modules[name].to(l)
  return { path, content: formatted(path, scaffold(name, l, readFileSync(join(repo, modules[name].original), 'utf8'))) }
}

/** zh-CN is only ever made, so it is right exactly when it is this. */
export const simplified = (name: ModuleName): { path: string; content: string } => {
  const { path, content } = copyOf(name, 'zh-CN')
  return { path, content: formatted(path, toSimplified(content)) }
}

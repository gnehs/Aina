/**
 * On macOS `git` is a stand-in that looks for Xcode's each time, which takes as long as git itself does. One
 * push runs git some twenty times, so the tests use the one it finds. Loaded before any test file (bunfig.toml),
 * because apps/git.ts reads PATH once.
 */
import { dirname } from 'node:path'

if (process.platform === 'darwin') {
  const found = Bun.spawnSync(['xcrun', '-f', 'git'], { stderr: 'ignore' })
  if (found.success) process.env.PATH = `${dirname(found.stdout.toString().trim())}:${process.env.PATH ?? ''}`
}

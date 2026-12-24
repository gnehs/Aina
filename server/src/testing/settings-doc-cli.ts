import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { languages } from '../core/languages'
import { withSettingsDoc } from '../core/settings-doc'
import { guideFolder, repoRoot } from './compose'

for (const l of languages) {
  const guide = join(repoRoot, guideFolder(l), 'install.md')
  writeFileSync(guide, withSettingsDoc(readFileSync(guide, 'utf8'), l))
  console.log(`wrote ${guide}`)
}

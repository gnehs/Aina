import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withSettingsDoc } from '../core/settings-doc'
import { guideFolder, repoRoot } from './compose'

const guide = join(repoRoot, guideFolder, 'install.md')
writeFileSync(guide, withSettingsDoc(readFileSync(guide, 'utf8')))
console.log(`wrote ${guide}`)

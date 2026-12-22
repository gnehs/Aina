import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withSettingsDoc } from '../core/settings-doc'

const readme = join(import.meta.dir, '..', '..', '..', 'README.md')
writeFileSync(readme, withSettingsDoc(readFileSync(readme, 'utf8')))
console.log(`wrote ${readme}`)

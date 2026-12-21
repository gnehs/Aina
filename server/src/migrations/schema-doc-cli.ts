import { writeFileSync } from 'node:fs'
import { srcRoot } from './migrate'
import { renderSchemaDoc, schemaDocPath } from './schema-doc'

writeFileSync(schemaDocPath(srcRoot), renderSchemaDoc(srcRoot))
console.log(`wrote ${schemaDocPath(srcRoot)}`)

import { releaseAll } from './lock'
import { srcRoot } from './migrate'

const added = releaseAll(srcRoot)
console.log(added.length ? `released:\n${added.join('\n')}` : 'nothing to release')

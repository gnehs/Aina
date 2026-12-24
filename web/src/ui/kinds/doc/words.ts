import type { Dictionary } from '@blocknote/core'
import { packageWords } from '../../../language'

export const docWords = packageWords<Dictionary>({
  'zh-TW': () => import('./words/zh-TW'),
  en: () => import('./words/en'),
  ja: () => import('./words/ja'),
  'zh-CN': () => import('./words/zh-CN'),
})

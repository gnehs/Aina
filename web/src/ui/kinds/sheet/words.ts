import { packageWords } from '../../../language'

export const sheetWords = packageWords({
  'zh-TW': () => import('./words/zh-TW'),
  en: () => import('./words/en'),
  ja: () => import('./words/ja'),
  'zh-CN': () => import('./words/zh-CN'),
})

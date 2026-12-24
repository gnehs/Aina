import { type Language, spoken, type Words } from '../../../ui/src/language'
import { text as en } from './en'
import { text as ja } from './ja'
import { text as zhCN } from './zh-CN'

/** What `aina-dev` says to whoever runs it, in the language Aina gives each command (server/src/terminal/host.ts). */
export const zhTW = {
  notInApp: '請在 APP 的資料夾裡執行，例如 cd ~/app/apps/<名稱>',
  onlyInAina: '只能在 Aina 的終端機裡執行',
  packagesFailed:
    '套件沒有裝好，所以沒有啟動。上面寫了原因。package.json 和 pnpm-lock.yaml 不同時，在 ~/app 執行 pnpm install',
  another: '這個專案已經有另一個 APP 正在開發。一次只能開發一個：先停掉那個 aina-dev，再執行一次。',
  failed: (why: string) => `開發伺服器沒有啟動：${why}`,
  running: (name: string, path: string) => `開發伺服器在執行：${name}。在 Aina 打開 ${path}`,
} as const
export type DevWords = Words<typeof zhTW>

const words: Readonly<Record<Language, DevWords>> = { 'zh-TW': zhTW, en, ja, 'zh-CN': zhCN }
const isLanguage = (l: string): l is Language => Object.hasOwn(words, l)
const given = process.env.AINA_DEV_LANGUAGE ?? ''
export const text = spoken<DevWords>(words, () => (isLanguage(given) ? given : 'zh-TW'))

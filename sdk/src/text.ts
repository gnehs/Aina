import { type Language, pageLanguage, spoken, type Words } from '../../ui/src/language'
import { text as en } from './languages/en'
import { text as ja } from './languages/ja'
import { text as zhCN } from './languages/zh-CN'

/** What the SDK says itself, in the language of the app's page. */
export const zhTW = {
  offline: '連不上 Aina，請檢查網路後再試',
  rowDeleted: '這一列已經被刪除了',
  rowBusy: '這一列一直有人在改，請再試一次',
  fileGone: '讀不到這個檔案，它可能被改過或移走了。請重新選一次',
  uploadFailed: '檔案傳不上去，請稍後再試',
  unreadable: 'Aina 回了看不懂的東西',
  /** For whoever writes the app, in the log or the console. */
  apiPath: (path: string) => `api() 的路徑要是 /api/ 開頭，例如 '/api/albums'，不是 '${path}'`,
  linkAlone: 'Aina 沒有打開連結：這裡沒有可以向人確認的外層頁面。',
  linkUnasked: 'Aina 沒有打開連結：window.open 只有在人剛按過畫面時才有用。用 <a href> 讓人自己按。',
  linkInside: 'Aina 沒有打開連結：window.open 只能打開外部的 http 和 https 網址。',
  noNetwork: '後端沒有網路，不能用全域的 fetch。把網站寫進 aina.json 的 connect，改用 env.<名稱>.fetch(路徑)',
  serverExport: 'server/index.ts 要 export default { async fetch(request, env, ctx) { … } }',
} as const
export type SdkWords = Words<typeof zhTW>

/** Set where the program of an app's server is built (server/src/apps/bundle.ts): it has no page to ask. */
declare const AINA_WRITTEN_IN: Language
const language = () =>
  typeof document !== 'undefined' || typeof AINA_WRITTEN_IN === 'undefined' ? pageLanguage() : AINA_WRITTEN_IN

export const text = spoken<SdkWords>({ 'zh-TW': zhTW, en, ja, 'zh-CN': zhCN }, language)

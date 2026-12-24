import type { SdkWords } from '../text'

export const text: SdkWords = {
  offline: '连不上 Aina，请检查网络后再试',
  rowDeleted: '这一行已经被删除了',
  rowBusy: '这一行一直有人在改，请再试一次',
  fileGone: '读不到这个文件，它可能被改过或移走了。请重新选一次',
  uploadFailed: '文件传不上去，请稍后再试',
  unreadable: 'Aina 回了看不懂的东西',
  /** For whoever writes the app, in the log or the console. */
  apiPath: (path: string) => `api() 的路径要是 /api/ 开头，例如 '/api/albums'，不是 '${path}'`,
  linkAlone: 'Aina 没有打开链接：这里没有可以向人确认的外层页面。',
  linkUnasked: 'Aina 没有打开链接：window.open 只有在人刚按过画面时才有用。用 <a href> 让人自己按。',
  linkInside: 'Aina 没有打开链接：window.open 只能打开外部的 http 和 https 网址。',
  noNetwork: '后端没有网络，不能用全局的 fetch。把网站写进 aina.json 的 connect，改用 env.<名称>.fetch(路径)',
  serverExport: 'server/index.ts 要 export default { async fetch(request, env, ctx) { … } }',
}

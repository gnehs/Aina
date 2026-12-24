import type { SdkWords } from '../text'

export const text: SdkWords = {
  offline: 'Ainaに接続できません。ネットワークを確認して、もう一度お試しください',
  rowDeleted: 'この行は削除されています',
  rowBusy: 'この行はほかの人が変更を続けています。もう一度お試しください',
  fileGone: 'このファイルを読み取れません。変更または移動された可能性があります。もう一度選んでください',
  uploadFailed: 'ファイルをアップロードできません。しばらくしてからもう一度お試しください',
  unreadable: 'Ainaから読み取れない応答が返りました',
  /** For whoever writes the app, in the log or the console. */
  apiPath: (path: string) => `api()のパスは '/api/albums' のように /api/ で始めてください。'${path}' は使えません`,
  linkAlone: 'Ainaはリンクを開きませんでした：ここには、ユーザーに確認するための外側のページがありません。',
  linkUnasked:
    'Ainaはリンクを開きませんでした：window.openが使えるのは、ユーザーが画面を押した直後だけです。<a href>を使い、ユーザーに押してもらってください。',
  linkInside: 'Ainaはリンクを開きませんでした：window.openで開けるのは、外部のhttpとhttpsのURLだけです。',
  noNetwork:
    'バックエンドにはネットワークがないため、グローバルのfetchは使えません。aina.jsonのconnectにサイトを書き、env.<名前>.fetch(パス)を使ってください',
  serverExport: 'server/index.tsは export default { async fetch(request, env, ctx) { … } } の形にしてください',
}

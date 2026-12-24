import type { LinkWords } from '../text-link'

/**
 * What a person is asked before an app takes them out of Aina, and what the console says when nobody is
 * asked (docs/decisions/26). The web app and the page around an app opened by itself say the same.
 */
const words = {
  title: '外部サイトを開きますか？',
  to: '接続先',
  address: 'URL全体',
  note: 'このURLはアプリが指定したもので、アプリが読み取ったデータが含まれていることがあります。',
  foreign:
    'このドメイン名には、xn--に変換された英字以外の文字が含まれています。別のサイトになりすましている可能性があります。',
  cancel: 'キャンセル',
  open: '開く',
  /** On screen, when a link was pressed too soon after an answer. */
  again: 'たった今確認したばかりです。数秒待ってからもう一度押してください。',
  refused: {
    address: 'Ainaはリンクを開きませんでした：URLを読み取れません。',
    long: 'Ainaはリンクを開きませんでした：URLが2000文字を超えています。',
    protocol: 'Ainaはリンクを開きませんでした：開けるのはhttpとhttpsだけです。',
    login: 'Ainaはリンクを開きませんでした：URLにユーザー名やパスワードを含めることはできません。',
    own: 'Ainaはリンクを開きませんでした：Aina自身とこのコンピューターのURLは開けません。',
    asking: 'Ainaはリンクを開きませんでした：前のリンクがまだ回答待ちです。',
    unpressed:
      'Ainaはリンクを開きませんでした：直前に画面を押した人がいません。アプリが自分でリンクを開くことはできません。',
    quiet: 'Ainaはリンクを開きませんでした：確認したばかりです。数秒待ってからもう一度お試しください。',
  },
} as const

/**
 * What a person pastes to an agent to connect it. `origin` is where they open this Aina. The MCP address
 * comes first: an agent that can use OAuth needs nothing else, the guide and the name are for the others.
 */
const prompt = (origin: string): string =>
  `MCPで私のAinaに接続してください：${origin}/mcp\nOAuthに対応しているなら、そのまま接続してください。私がブラウザで確認します。\n対応していないなら、${origin}/connect.md?l=ja を読み、その手順どおりに申請してください。名前は普段の呼び名を使い、システムには、どのツールまたはプラットフォームで動いているかを書いてください。`

export const link: LinkWords = { linkText: words, connectPrompt: prompt }

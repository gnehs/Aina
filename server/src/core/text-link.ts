import type { Words } from './languages'

/**
 * What a person is asked before an app takes them out of Aina, and what the console says when nobody is
 * asked (docs/decisions/26). The web app and the page around an app opened by itself say the same.
 */
const link = {
  title: '要打開外部網站嗎？',
  to: '會連到',
  address: '完整網址',
  note: '網址是 APP 給的，裡面可能夾帶它讀到的資料。',
  foreign: '這個網域名稱含有轉成 xn-- 的非英文字母，可能是在冒充別的網站。',
  cancel: '取消',
  open: '開啟',
  /** On screen, when a link was pressed too soon after an answer. */
  again: '剛剛問過了，過幾秒再按一次。',
  refused: {
    address: 'Aina 沒有打開連結：網址看不懂。',
    long: 'Aina 沒有打開連結：網址超過 2000 個字。',
    protocol: 'Aina 沒有打開連結：只能打開 http 和 https。',
    login: 'Aina 沒有打開連結：網址不能帶帳號或密碼。',
    own: 'Aina 沒有打開連結：不能打開 Aina 自己和本機的網址。',
    asking: 'Aina 沒有打開連結：上一個連結還在等人回答。',
    unpressed: 'Aina 沒有打開連結：沒有人剛按過畫面，APP 不能自己打開連結。',
    quiet: 'Aina 沒有打開連結：剛剛問過，過幾秒再試。',
  },
} as const

/**
 * What a person pastes to an agent to connect it. `origin` is where they open this Aina. The MCP address
 * comes first: an agent that can use OAuth needs nothing else, the guide and the name are for the others.
 */
const prompt = (origin: string): string =>
  `請用 MCP 連到我的 Aina：${origin}/mcp\n支援 OAuth 就直接連，我會在瀏覽器確認。\n不支援再讀 ${origin}/connect.md?l=zh-TW，照裡面的步驟申請。名字用你平常的稱呼，系統寫你在哪個工具或平台上執行。`

/** Said by the web app and by the server's own pages, so web/src/text.ts has them too. */
export const linkWords = { linkText: link, connectPrompt: prompt }
export type LinkWords = Words<typeof linkWords>

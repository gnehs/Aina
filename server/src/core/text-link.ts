/**
 * What a person is asked before an app takes them out of Aina, and what the console says when nobody is
 * asked (docs/decisions/26). The web app and the page around an app opened by itself say the same.
 */
export const linkText = {
  title: '要打開外部網站嗎？',
  to: '會連到',
  address: '完整網址',
  note: '網址是 APP 給的，裡面可能夾帶它讀到的資料。',
  foreign: '這個網域名稱含有轉成 xn-- 的非英文字母，可能是在冒充別的網站。',
  cancel: '取消',
  open: '開啟',
  refused: {
    address: 'Aina 沒有打開連結：網址看不懂。',
    long: 'Aina 沒有打開連結：網址超過 2000 個字。',
    protocol: 'Aina 沒有打開連結：只能打開 http 和 https。',
    login: 'Aina 沒有打開連結：網址不能帶帳號或密碼。',
    own: 'Aina 沒有打開連結：不能打開 Aina 自己和本機的網址。',
    asking: 'Aina 沒有打開連結：上一個連結還在等人回答。',
    unpressed: 'Aina 沒有打開連結：沒有人剛按過畫面，APP 不能自己打開連結。',
    quiet: 'Aina 沒有打開連結：剛剛按了「取消」，過一下再試。',
  },
} as const

/** How long 「開啟」 does nothing after the question shows: a second press of a double click must not answer it. */
export const linkDelayMs = 500

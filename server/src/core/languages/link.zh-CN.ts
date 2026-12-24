import type { LinkWords } from '../text-link'

/**
 * What a person is asked before an app takes them out of Aina, and what the console says when nobody is
 * asked (docs/decisions/26). The web app and the page around an app opened by itself say the same.
 */
const words = {
  title: '要打开外部网站吗？',
  to: '会连到',
  address: '完整网址',
  note: '网址是 APP 给的，里面可能夹带它读到的数据。',
  foreign: '这个域名含有转成 xn-- 的非英文字母，可能是在冒充别的网站。',
  cancel: '取消',
  open: '打开',
  /** On screen, when a link was pressed too soon after an answer. */
  again: '刚刚问过了，过几秒再按一次。',
  refused: {
    address: 'Aina 没有打开链接：网址看不懂。',
    long: 'Aina 没有打开链接：网址超过 2000 个字。',
    protocol: 'Aina 没有打开链接：只能打开 http 和 https。',
    login: 'Aina 没有打开链接：网址不能带账号或密码。',
    own: 'Aina 没有打开链接：不能打开 Aina 自己和本机的网址。',
    asking: 'Aina 没有打开链接：上一个链接还在等人回答。',
    unpressed: 'Aina 没有打开链接：没有人刚按过画面，APP 不能自己打开链接。',
    quiet: 'Aina 没有打开链接：刚刚问过，过几秒再试。',
  },
} as const

/**
 * What a person pastes to an agent to connect it. `origin` is where they open this Aina. The MCP address
 * comes first: an agent that can use OAuth needs nothing else, the guide and the name are for the others.
 */
const prompt = (origin: string): string =>
  `请用 MCP 连到我的 Aina：${origin}/mcp\n支持 OAuth 就直接连，我会在浏览器确认。\n不支持再读 ${origin}/connect.md?l=zh-CN，照里面的步骤申请。名字用你平常的称呼，系统写你在哪个工具或平台上运行。`

export const link: LinkWords = { linkText: words, connectPrompt: prompt }

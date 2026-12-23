/**
 * What the sample project 「歡迎使用 Aina」 is made of: one doc. It is content, not code. Only what works
 * on this Aina and for this account goes in.
 */
import { connectPrompt } from '../connect'
import { travelName } from './travel'

export const welcomeName = '歡迎使用 Aina'
export const welcomeIcon = 'hand-shake'
export const welcomeDocName = '開始使用'
export const welcomeDocIcon = 'compass'

export type WelcomeFacts = {
  /** Where this Aina is reached, without a trailing slash. */
  readonly site: string
  readonly isAdmin: boolean
  readonly browser: boolean
  readonly terminal: boolean
  /** Paths on this Aina. */
  readonly here: { readonly files: string; readonly automation: string }
  /** What the sample trip made at the same time holds, or null when it was not made. */
  readonly trip: null | {
    /** What the trip's project is called: a second copy has a number. */
    readonly name: string
    readonly project: string
    readonly overview: string
    readonly schedule: string
    readonly data: string
    readonly app: string
  }
}

/** Sentences to hand an agent, each about something the sample trip really holds. */
export const firstTasks = (trip: string) =>
  [
    `打開 Aina 的「${trip}」，在「景點」加上「平安神宮」，城市是京都，再把它排進第二天下午的「行程」。`,
    `幫我把「${trip}」的「行程總覽」加一段行李清單，五天四夜用的。`,
    `看一下「${trip}」的「訂位」，哪些還沒確認？把要做的事整理在「行程總覽」最後面。`,
  ] as const

const link = (name: string, path: string | undefined) => (path ? `[${name}](${path})` : name)
const code = (body: string) => `\`\`\`text\n${body}\n\`\`\``

export function welcomeDoc({ site, isAdmin, browser, terminal, here, trip }: WelcomeFacts): string {
  const tripName = trip?.name ?? travelName
  const more = [
    `- ${link('文件', trip?.overview)}：寫計畫和筆記，AI 夥伴可以在裡面嵌入資料庫和試算表。`,
    `- ${link('試算表', trip?.schedule)}：排時間表、算花費，支援公式。`,
    `- ${link('資料庫', trip?.data)}：一筆一筆的資料，可以用表格、月曆、時間軸和圖庫看。`,
    `- ${link('檔案庫', here.files)}：放照片和文件；Excel、CSV、Word 可以匯入成試算表、資料庫或文件。`,
    `- ${link('APP', trip?.app)}：叫 AI 夥伴幫你寫小工具，你按「上線」後就能用。`,
    ...(browser ? ['- 瀏覽器：在專案裡新增「瀏覽器」，看著 AI 夥伴上網，重要的動作由你核准。'] : []),
    ...(terminal ? ['- 終端機：在專案裡新增「終端機」，讓你和 AI 夥伴在隔開的環境跑指令。'] : []),
    `- ${link('自動化', here.automation)}和${link('密鑰', '/settings/secrets')}：定時或收到通知時呼叫外部網址，密鑰不會給 AI 夥伴看到。`,
    isAdmin
      ? `- ${link('邀請家人朋友', '/admin')}：建立邀請連結，再到專案的「成員與分享」加他們。`
      : '- 邀請家人朋友：到專案的「成員與分享」加人。沒有帳號的人，請管理員邀請。',
  ]
  /** Whoever was invited is here for a project of someone else's, which may not be shared with them yet. */
  const waiting = '等邀你的人把你加進專案，它會出現在左邊的「與我共用」。等的時候可以先做下面的事。\n\n'
  return `${isAdmin ? '' : waiting}帶你的 AI 夥伴上線，讓它做第一件看得到的事。大約五分鐘。

還沒有 AI 夥伴，或想自己先看看？直接跳到最後一段，之後隨時回來。

## 1. 把 AI 夥伴接上來

複製這段話，貼給你的 AI 夥伴（例如 Claude Code 或 Codex，它要支援 MCP 的 OAuth，或能執行指令）：

${code(connectPrompt(site))}

網址換過的話，以[設定裡的「AI 夥伴」](/agents)那一頁的話為準。

接著會這樣：

1. 它請你打開 Aina 的確認頁，有的會直接幫你打開。
2. 頁面上有代碼時，確認和它說的一樣；沒有代碼時，確認「同意後會回到」的是它的網站。再按「連接」。它可以改你所有的專案，私人的除外。只想給它幾個的話，先選「僅允許部分專案」。
3. 它說連上了，就回到這裡做下一步。

不想給 AI 夥伴改或看到的專案，打開它的「成員與分享」，把「所有 AI 夥伴」改成「只讀」或「私人」。

## 2. 叫它做第一件事

挑一句貼給它：

${firstTasks(tripName).map(code).join('\n\n')}
${trip ? `\n打開[行程總覽](${trip.overview})看它改了什麼。` : `\n還沒有「${tripName}」的話，按「新增專案」，選「旅行」範例。`}

## 3. 看它改了什麼，不喜歡就撤銷

打開「${tripName}」，按右上角的「⋯」，選「修改紀錄」。每一筆都寫著誰改的、為什麼改。哪一筆不想要，按那一筆的「撤銷」。

## 4. 還能做什麼

${more.join('\n')}
`
}

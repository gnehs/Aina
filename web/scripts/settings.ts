import type { Page } from 'playwright'

type Section =
  | '個人資料'
  | '登入方式'
  | '登入裝置'
  | 'AI 夥伴'
  | '密碼管理器'
  | '儲存空間'
  | '關於'
  | '帳號和邀請'
  | '登入和 SSO'
  | '網址和代理'
  | '檔案'
  | '瀏覽器'
  | '終端機'
  | '內網和 DNS'
  | '紀錄和其他'

export const settingsDialog = (page: Page) => page.getByRole('dialog', { name: '設定', exact: true })

/** Opens the settings dialog from the account menu, unless it is open, and goes to a section. */
export async function openSettings(page: Page, section: Section) {
  const dialog = settingsDialog(page)
  // A page loaded at one of its addresses opens the dialog by itself, a moment after the rest is there.
  if (/^\/(settings|admin|agents)(\/|$)/.test(new URL(page.url()).pathname)) await dialog.waitFor()
  if (!(await dialog.isVisible())) {
    await page.getByRole('button', { name: /^帳號選單/ }).click()
    await page.getByRole('menuitem', { name: '設定' }).click()
  }
  const heading = dialog.getByRole('heading', { level: 2, name: section, exact: true })
  const nav = dialog.getByRole('navigation')
  // A narrow window shows the sections or one of them.
  await nav
    .or(dialog.getByRole('heading', { level: 2 }))
    .first()
    .waitFor()
  if (!(await nav.isVisible())) {
    if (await heading.isVisible()) return
    await dialog.getByRole('button', { name: '回到設定的分類' }).click()
  }
  await nav.getByRole('button', { name: section, exact: true }).click()
  await heading.waitFor()
}

/** The dialog of the password manager with a new item or a stored one, which lies over the settings. */
export const itemDialog = (page: Page) => page.getByRole('dialog', { name: /^(新增項目$|修改「)/ })

export async function closeSettings(page: Page) {
  await settingsDialog(page).getByRole('button', { name: '關閉設定' }).click()
  await settingsDialog(page).waitFor({ state: 'hidden' })
}

/** Picks something from the three dots at the end of what is called `name`. */
export async function pickMore(page: Page, name: string, item: string) {
  await page.getByRole('button', { name: `「${name}」的其他動作` }).click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}

/** Makes an invite in 帳號和邀請, and answers its address once its dialog is closed. */
export async function invitePerson(page: Page, username: string): Promise<string> {
  await openSettings(page, '帳號和邀請')
  await settingsDialog(page).getByRole('button', { name: '邀請', exact: true }).click()
  await page.getByLabel('帳號名稱（選填）').fill(username)
  await page.getByRole('button', { name: '產生邀請連結' }).click()
  const invite = await page.getByRole('textbox', { name: '邀請連結' }).inputValue()
  await page.getByRole('button', { name: '完成', exact: true }).click()
  return invite
}

export const agentRow = (page: Page, name: string) => page.locator('.agent-section').filter({ hasText: name })

/** Makes an agent by hand, which is behind the words that connect one. */
export async function createAgent(page: Page, name: string) {
  await openSettings(page, 'AI 夥伴')
  const first = page.getByText('手動建立', { exact: true })
  const another = page.getByRole('button', { name: '連接另一個' })
  await first.or(another).first().waitFor()
  if (!(await first.isVisible())) await another.click()
  await first.click()
  await page.getByLabel('名稱', { exact: true }).fill(name)
  await page.getByRole('button', { name: '建立', exact: true }).click()
  await agentRow(page, name).getByRole('heading', { name }).waitFor()
}

/** Shows everything about an agent. The only one there is shows it by itself. */
export async function openAgent(page: Page, name: string) {
  const title = agentRow(page, name).getByRole('heading').getByRole('button')
  await title.waitFor()
  if ((await title.getAttribute('aria-expanded')) !== 'true') await title.click()
}

/** Issues a token in its dialog. What was issued is then in the agent's row. */
export async function issueToken(page: Page, agent: string, token: { name: string; days?: number }) {
  await openAgent(page, agent)
  await agentRow(page, agent).getByRole('button', { name: '發 token', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: `發 token 給「${agent}」` })
  await dialog.getByLabel('token 名稱（選填）').fill(token.name)
  if (token.days) await dialog.getByLabel('到期').selectOption(String(token.days))
  await dialog.getByRole('button', { name: '發 token', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
}

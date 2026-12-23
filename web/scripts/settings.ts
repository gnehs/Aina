import type { Page } from 'playwright'

type Section =
  | '個人資料'
  | '登入方式'
  | '登入裝置'
  | 'AI 夥伴'
  | '密鑰'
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
  const link = dialog.getByRole('navigation').getByRole('button', { name: section, exact: true })
  await link.click()
  await dialog.locator('[aria-current="page"]').getByText(section, { exact: true }).waitFor()
}

export async function closeSettings(page: Page) {
  await settingsDialog(page).getByRole('button', { name: '關閉設定' }).click()
  await settingsDialog(page).waitFor({ state: 'hidden' })
}

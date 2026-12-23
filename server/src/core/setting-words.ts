/** What the settings are called. Apart from core/settings.ts, which the browser and the terminal program load too. */
import type { SettingId, StartupId } from './settings'
import { text } from './text'

/** Every setting has its words, or this does not compile. */
export const settingWords: Readonly<Record<SettingId, { readonly label: string; readonly help: string }>> =
  text.settings.items

export const startupWords: Readonly<Record<StartupId, { readonly label: string; readonly why: string }>> =
  text.settings.startup

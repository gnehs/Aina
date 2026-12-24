/** What the settings are called. Apart from core/settings.ts, which the browser and the terminal program load too. */
import { isLanguage, languageNames } from './languages'
import type { SettingId, StartupId } from './settings'
import { text } from './text'

/** Every setting has its words, or this does not compile. */
export const settingWords: Readonly<Record<SettingId, { readonly label: string; readonly help: string }>> =
  text.settings.items

export const startupWords: Readonly<Record<StartupId, { readonly label: string; readonly why: string }>> =
  text.settings.startup

/** Of a setting that is one of a few. A language is called what its people call it. */
export const choiceName = (value: string): string =>
  isLanguage(value) ? languageNames[value] : text.settings.choices[value as keyof typeof text.settings.choices]

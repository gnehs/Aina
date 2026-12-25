import '../../styles/auth.css'
import '../../styles/settings.css'
import { AinaIcon, Loading } from '@aina/ui'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { type ComponentType, type ReactNode, useEffect, useRef, useState } from 'react'
import {
  backToSettingsList,
  closeSettings,
  enterSettings,
  openSettings,
  type SettingsSection,
  useSettingsListed,
  useSettingsSection,
} from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { useIsWide } from '../hooks'
import { type Chunk, chunk, OnDemand } from '../OnDemand'
import { DeviceSettings, LoginSettings, ProfileSettings } from './AccountSettings'

const agentSettings = chunk(() => import('./AgentSettings'))
const secretSettings = chunk(() => import('./SecretSettings'))
const storageUsage = chunk(() => import('./StorageUsage'))
const signInSettings = chunk(() => import('./SignInSettings'))
const peopleSettings = chunk<object>(() => import('./AdminSettings').then((m) => ({ default: m.PeopleSettings })))
/** One that comes with the dialog. */
const here = (ready: ComponentType): Chunk => ({ load: async () => ({ default: ready }), ready })
type ServerPages = typeof import('./ServerSettings')
const serverPage = (name: keyof ServerPages) =>
  chunk<object>(() => import('./ServerSettings').then((m) => ({ default: m[name] })))

type Section = { readonly id: SettingsSection; readonly icon: ReactNode; readonly of: Chunk }

const groups: readonly { readonly id: 'account' | 'admin'; readonly sections: readonly Section[] }[] = [
  {
    id: 'account',
    sections: [
      { id: 'profile', icon: <AinaIcon name="user-rounded" />, of: here(ProfileSettings) },
      { id: 'login', icon: <AinaIcon name="key-minimalistic" />, of: here(LoginSettings) },
      { id: 'devices', icon: <AinaIcon name="devices" />, of: here(DeviceSettings) },
      { id: 'agents', icon: <AinaIcon name="bot" />, of: agentSettings },
      { id: 'secrets', icon: <AinaIcon name="lock-keyhole" />, of: secretSettings },
      { id: 'usage', icon: <AinaIcon name="pie-chart-2" />, of: storageUsage },
    ],
  },
  {
    id: 'admin',
    sections: [
      { id: 'people', icon: <AinaIcon name="users-group-rounded" />, of: peopleSettings },
      { id: 'general', icon: <AinaIcon name="settings" />, of: serverPage('GeneralSettings') },
      { id: 'site', icon: <AinaIcon name="shield-check" />, of: signInSettings },
      { id: 'address', icon: <AinaIcon name="globe" />, of: serverPage('AddressSettings') },
      { id: 'storage', icon: <AinaIcon name="folder" />, of: serverPage('StorageSettings') },
      { id: 'browser', icon: <AinaIcon name="window-frame" />, of: serverPage('BrowserSettings') },
      { id: 'terminal', icon: <AinaIcon name="code-square" />, of: serverPage('TerminalSettings') },
      { id: 'network', icon: <AinaIcon name="routing" />, of: serverPage('NetworkSettings') },
      { id: 'other', icon: <AinaIcon name="clipboard-list" />, of: serverPage('OtherSettings') },
    ],
  },
]

/**
 * Everything about the account and, for an admin, the server, in one dialog. The sections are at the side.
 * Where there is no room for both, they are a list that leads to one at a time.
 */
export default function SettingsDialog() {
  const section = useSettingsSection()
  const listed = useSettingsListed()
  const wide = useIsWide()
  const isAdmin = useWorkspace((s) => s.me?.isAdmin ?? false)
  // What stays on screen while the dialog fades out.
  const [last, setLast] = useState({ section: section ?? 'profile', listed })
  useEffect(() => {
    if (section) setLast({ section, listed })
  }, [section, listed])
  const now = section ? { section, listed } : last
  const allowed = groups.filter((g) => g.id !== 'admin' || isAdmin)
  const all = allowed.flatMap((g) => g.sections)
  const shown = all.find((s) => s.id === now.section) ?? all[0]
  const shownId = shown?.id
  const listOnly = !wide && now.listed

  /** Whoever opened it with the keys goes on from the section it shows. Anyone else is not shown a ring for it. */
  const byKeyboard = document.activeElement?.matches(':focus-visible') ?? false

  const body = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new section starts at its top
  useEffect(() => {
    body.current?.scrollTo(0, 0)
  }, [shownId])

  // One of the two is gone from the screen now, and the keys may have been in it.
  const before = useRef({ listOnly, shownId })
  useEffect(() => {
    const was = before.current
    before.current = { listOnly, shownId }
    if (was.listOnly === listOnly) return
    if (!listOnly) title.current?.focus()
    else nav.current?.querySelector<HTMLElement>(`[data-section="${was.shownId}"]`)?.focus()
  }, [listOnly, shownId])

  if (!shown) return null
  return (
    <Dialog open={section !== null} onOpenChange={(open) => (open ? undefined : closeSettings())}>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent
        className="aina-dialog settings"
        data-shows={listOnly ? 'list' : 'section'}
        initialFocus={byKeyboard ? (listOnly ? '.settings-link' : '[aria-current]') : 'content'}
      >
        <div className="settings-side">
          <DialogTitle className="settings-title">{text.settings.title}</DialogTitle>
          <nav className="settings-nav" aria-label={text.settings.sections} ref={nav}>
            {allowed.map((g) => (
              <div key={g.id} className="settings-group">
                <h3 id={`settings-${g.id}`} className="settings-group-title">
                  {text.settings.groups[g.id]}
                </h3>
                <ul className="settings-links" aria-labelledby={`settings-${g.id}`}>
                  {g.sections.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className="settings-link"
                        data-section={s.id}
                        aria-current={s.id === shown.id && !listOnly ? 'page' : undefined}
                        onClick={() => (listOnly ? enterSettings(s.id) : openSettings(s.id))}
                      >
                        {s.icon}
                        {text.settings.section[s.id]}
                        <AinaIcon name="alt-arrow-right" className="settings-go" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="settings-main">
          <div className="settings-head">
            <button
              type="button"
              className="aina-icon-button settings-back"
              aria-label={text.settings.back}
              onClick={backToSettingsList}
            >
              <AinaIcon name="alt-arrow-left" />
            </button>
            <h2 ref={title} tabIndex={-1}>
              {text.settings.section[shown.id]}
            </h2>
          </div>
          <div className="settings-body" ref={body}>
            {listOnly ? null : (
              <OnDemand key={shown.id} of={shown.of} fallback={<Loading of="list">{text.main.loading}</Loading>} />
            )}
          </div>
        </div>
        <DialogClose className="aina-icon-button settings-close" type="button" aria-label={text.settings.close}>
          <AinaIcon name="close" />
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}

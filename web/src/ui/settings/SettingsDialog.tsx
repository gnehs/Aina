import { AinaIcon, Loading } from '@aina/ui'
import { type ComponentType, type ReactNode, useEffect, useState } from 'react'
import {
  enterSettings,
  openSettings,
  type SettingsSection,
  useSettingsListed,
  useSettingsSection,
} from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { type Chunk, chunk, OnDemand } from '../OnDemand'
import { DeviceSettings, LoginSettings, ProfileSettings } from './AccountSettings'
import { SectionDialog } from './SectionDialog'

const notificationSettings = chunk(() => import('./NotificationSettings'))
const agentSettings = chunk(() => import('./AgentSettings'))
const secretSettings = chunk(() => import('./SecretSettings'))
const storageUsage = chunk(() => import('./StorageUsage'))
const about = chunk(() => import('./About'))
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
      { id: 'notifications', icon: <AinaIcon name="bell" />, of: notificationSettings },
      { id: 'agents', icon: <AinaIcon name="bot" />, of: agentSettings },
      { id: 'secrets', icon: <AinaIcon name="lock-keyhole" />, of: secretSettings },
      { id: 'usage', icon: <AinaIcon name="pie-chart-2" />, of: storageUsage },
      { id: 'about', icon: <AinaIcon name="info-circle" />, of: about },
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

/** Everything about the account and, for an admin, the server, in one dialog. */
export default function SettingsDialog() {
  const section = useSettingsSection()
  const listed = useSettingsListed()
  const isAdmin = useWorkspace((s) => s.me?.isAdmin ?? false)
  // What stays on screen while the dialog fades out.
  const [last, setLast] = useState({ section: section ?? 'profile', listed })
  useEffect(() => {
    if (section) setLast({ section, listed })
  }, [section, listed])
  const now = section ? { section, listed } : last

  return (
    <SectionDialog
      heading={text.settings.title}
      open={section !== null}
      current={now.section}
      listed={now.listed}
      onSelect={openSettings}
      onEnter={enterSettings}
      groups={groups
        .filter((g) => g.id !== 'admin' || isAdmin)
        .map((g) => ({
          id: g.id,
          title: text.settings.groups[g.id],
          sections: g.sections.map((s) => ({
            id: s.id,
            icon: s.icon,
            label: text.settings.section[s.id],
            content: <OnDemand of={s.of} fallback={<Loading of="list">{text.main.loading}</Loading>} />,
          })),
        }))}
    />
  )
}

import '../../styles/auth.css'
import '../../styles/settings.css'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import {
  AppWindow,
  Bot,
  HardDrive,
  KeyRound,
  Link2,
  LockKeyhole,
  type LucideIcon,
  MonitorSmartphone,
  Network,
  ScrollText,
  ShieldCheck,
  SquareTerminal,
  UserRound,
  Users,
  X,
} from 'lucide-react'
import { type ComponentType, useEffect, useRef, useState } from 'react'
import { closeSettings, openSettings, type SettingsSection, useSettingsSection } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { type Chunk, chunk, OnDemand } from '../OnDemand'
import { DeviceSettings, LoginSettings, ProfileSettings } from './AccountSettings'

const agentSettings = chunk(() => import('./AgentSettings'))
const secretSettings = chunk(() => import('./SecretSettings'))
const signInSettings = chunk(() => import('./SignInSettings'))
const peopleSettings = chunk<object>(() => import('./AdminSettings').then((m) => ({ default: m.PeopleSettings })))
/** One that comes with the dialog. */
const here = (ready: ComponentType): Chunk => ({ load: async () => ({ default: ready }), ready })
type ServerPages = typeof import('./ServerSettings')
const serverPage = (name: keyof ServerPages) =>
  chunk<object>(() => import('./ServerSettings').then((m) => ({ default: m[name] })))

type Section = { readonly id: SettingsSection; readonly icon: LucideIcon; readonly of: Chunk }

const groups: readonly { readonly id: 'account' | 'admin'; readonly sections: readonly Section[] }[] = [
  {
    id: 'account',
    sections: [
      { id: 'profile', icon: UserRound, of: here(ProfileSettings) },
      { id: 'login', icon: KeyRound, of: here(LoginSettings) },
      { id: 'devices', icon: MonitorSmartphone, of: here(DeviceSettings) },
      { id: 'agents', icon: Bot, of: agentSettings },
      { id: 'secrets', icon: LockKeyhole, of: secretSettings },
    ],
  },
  {
    id: 'admin',
    sections: [
      { id: 'people', icon: Users, of: peopleSettings },
      { id: 'site', icon: ShieldCheck, of: signInSettings },
      { id: 'address', icon: Link2, of: serverPage('AddressSettings') },
      { id: 'storage', icon: HardDrive, of: serverPage('StorageSettings') },
      { id: 'browser', icon: AppWindow, of: serverPage('BrowserSettings') },
      { id: 'terminal', icon: SquareTerminal, of: serverPage('TerminalSettings') },
      { id: 'network', icon: Network, of: serverPage('NetworkSettings') },
      { id: 'other', icon: ScrollText, of: serverPage('OtherSettings') },
    ],
  },
]

/** Everything about the account and, for an admin, the server, in one dialog with its sections at the side. */
export default function SettingsDialog() {
  const section = useSettingsSection()
  const isAdmin = useWorkspace((s) => s.me?.isAdmin ?? false)
  // What stays on screen while the dialog fades out.
  const [last, setLast] = useState<SettingsSection>(section ?? 'profile')
  useEffect(() => {
    if (section) setLast(section)
  }, [section])
  const wanted = section ?? last
  const allowed = groups.filter((g) => g.id !== 'admin' || isAdmin)
  const all = allowed.flatMap((g) => g.sections)
  const shown = all.find((s) => s.id === wanted) ?? all[0]

  /** Whoever opened it with the keys goes on from the section it shows. Anyone else is not shown a ring for it. */
  const byKeyboard = document.activeElement?.matches(':focus-visible') ?? false

  const body = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)
  const shownId = shown?.id
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new section starts at its top
  useEffect(() => {
    body.current?.scrollTo(0, 0)
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [shownId])

  if (!shown) return null
  return (
    <Dialog open={section !== null} onOpenChange={(open) => (open ? undefined : closeSettings())}>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent className="aina-dialog settings" initialFocus={byKeyboard ? '[aria-current]' : 'content'}>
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
                        aria-current={s.id === shown.id ? 'page' : undefined}
                        onClick={() => openSettings(s.id)}
                      >
                        <s.icon size={16} strokeWidth={1.75} aria-hidden="true" />
                        {text.settings.section[s.id]}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="settings-body" ref={body}>
          <OnDemand key={shown.id} of={shown.of} fallback={<p className="muted">{text.settings.loading}</p>} />
        </div>
        <DialogClose className="aina-icon-button settings-close" type="button" aria-label={text.settings.close}>
          <X size={18} strokeWidth={1.75} aria-hidden="true" />
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}

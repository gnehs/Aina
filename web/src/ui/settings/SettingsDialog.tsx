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
import { type ComponentType, lazy, Suspense, useEffect, useRef, useState } from 'react'
import { closeSettings, openSettings, type SettingsSection, useSettingsSection } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { DeviceSettings, LoginSettings, ProfileSettings } from './AccountSettings'

const AgentSettings = lazy(() => import('./AgentSettings'))
const SecretSettings = lazy(() => import('./SecretSettings'))
const SignInSettings = lazy(() => import('./SignInSettings'))
const PeopleSettings = lazy(() => import('./AdminSettings').then((m) => ({ default: m.PeopleSettings })))
type ServerPages = typeof import('./ServerSettings')
const serverPage = (name: keyof ServerPages) =>
  lazy(() => import('./ServerSettings').then((m) => ({ default: m[name] })))

type Section = { readonly id: SettingsSection; readonly icon: LucideIcon; readonly component: ComponentType }

const groups: readonly { readonly id: 'account' | 'admin'; readonly sections: readonly Section[] }[] = [
  {
    id: 'account',
    sections: [
      { id: 'profile', icon: UserRound, component: ProfileSettings },
      { id: 'login', icon: KeyRound, component: LoginSettings },
      { id: 'devices', icon: MonitorSmartphone, component: DeviceSettings },
      { id: 'agents', icon: Bot, component: AgentSettings },
      { id: 'secrets', icon: LockKeyhole, component: SecretSettings },
    ],
  },
  {
    id: 'admin',
    sections: [
      { id: 'people', icon: Users, component: PeopleSettings },
      { id: 'site', icon: ShieldCheck, component: SignInSettings },
      { id: 'address', icon: Link2, component: serverPage('AddressSettings') },
      { id: 'storage', icon: HardDrive, component: serverPage('StorageSettings') },
      { id: 'browser', icon: AppWindow, component: serverPage('BrowserSettings') },
      { id: 'terminal', icon: SquareTerminal, component: serverPage('TerminalSettings') },
      { id: 'network', icon: Network, component: serverPage('NetworkSettings') },
      { id: 'other', icon: ScrollText, component: serverPage('OtherSettings') },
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

  const body = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)
  const shownId = shown?.id
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new section starts at its top
  useEffect(() => {
    body.current?.scrollTo(0, 0)
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [shownId])

  if (!shown) return null
  const Body = shown.component
  return (
    <Dialog open={section !== null} onOpenChange={(open) => (open ? undefined : closeSettings())}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog settings" initialFocus="[aria-current]">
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
          <Suspense fallback={<p className="muted">{text.settings.loading}</p>}>
            <Body key={shown.id} />
          </Suspense>
        </div>
        <DialogClose className="icon-button settings-close" type="button" aria-label={text.settings.close}>
          <X size={18} strokeWidth={1.75} aria-hidden="true" />
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}

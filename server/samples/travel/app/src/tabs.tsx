import { Nav, NavItem } from '@aina/ui'
import { BedDouble, CalendarDays, ListChecks, Map as MapIcon, Ticket } from 'lucide-react'
import type { ReactNode } from 'react'
import { words } from './words'

export type View = 'day' | 'map' | 'tickets' | 'stay' | 'prep'
export const TABS: { view: View; label: string; icon: ReactNode }[] = [
  { view: 'day', label: words.tabs.day, icon: <CalendarDays /> },
  { view: 'map', label: words.tabs.map, icon: <MapIcon /> },
  { view: 'tickets', label: words.tabs.tickets, icon: <Ticket /> },
  { view: 'stay', label: words.tabs.stay, icon: <BedDouble /> },
  { view: 'prep', label: words.tabs.prep, icon: <ListChecks /> },
]
export const Tabs = ({ view, undone, onView }: { view: View; undone: number; onView: (v: View) => void }) => (
  <Nav label={words.area}>
    {TABS.map((t) => (
      <NavItem key={t.view} current={t.view === view} onClick={() => onView(t.view)}>
        {t.icon}
        {t.label}
        {t.view === 'prep' && undone ? <span className="count">{undone}</span> : null}
      </NavItem>
    ))}
  </Nav>
)
/** 網址是哪個畫面。地圖是 map，某一天的地圖是 map-7-14，其他是日期，例如 7-14。 */
export const viewOf = (path: string): View =>
  path === 'map' || path.startsWith('map-')
    ? 'map'
    : path === 'tickets' || path === 'stay' || path === 'prep'
      ? path
      : 'day'

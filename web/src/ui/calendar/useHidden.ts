import { useSyncExternalStore } from 'react'
import { api } from '../../api/client'
import { notify, takeBack } from '../../state/feedback'
import { hold } from '../../state/unsaved'
import { text } from '../../text'
import { type CalendarOf, createHidden } from './hidden'

const notice = 'calendar show'

export const hidden = createHidden({
  send: (calendar, change) => api.call('calendar.show', { overall: calendar === null, ...change }),
  failed: () => notify(text.calendar.showFailed, { id: notice, type: 'warning', duration: 9000 }),
  arrived: () => takeBack(notice),
})

// Every page of a project loads this, so the page asks before it goes only while there is something to lose.
let release: (() => void) | null = null
hidden.subscribe(() => {
  if (hidden.unsaved()) release ??= hold({ unsaved: hidden.unsaved, send: hidden.sendAll })
  else {
    release?.()
    release = null
  }
})

/** What this calendar leaves out. */
export const useHidden = (calendar: CalendarOf) => useSyncExternalStore(hidden.subscribe, () => hidden.of(calendar))
/** Whether that has to be read to be known. */
export const useUnsure = (calendar: CalendarOf) => useSyncExternalStore(hidden.subscribe, () => hidden.unsure(calendar))

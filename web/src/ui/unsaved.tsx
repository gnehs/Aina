import { createContext, type ReactNode, useCallback, useContext, useLayoutEffect, useState } from 'react'
import { guard, type Place } from '../state/leaving'
import { text } from '../text'
import { Confirm } from './share/parts'

const t = text.discard

/** Where what is drawn in here goes with, for `useUnsaved`. */
export const PlaceContext = createContext<Place>('page')

/**
 * While `unsaved`, whatever takes this off the screen asks first, wherever the person was going. The question is
 * drawn where the caller puts it, so that it lies over the dialog it is in. The function asks it for a way out
 * the caller has itself; `onDiscard` runs once the person has agreed.
 */
export function useUnsaved(
  unsaved: boolean,
  { onDiscard, onStay }: { onDiscard?: () => void; onStay?: () => void } = {},
): readonly [question: ReactNode, ask: () => void] {
  const place = useContext(PlaceContext)
  const [leave, setLeave] = useState<(() => void) | null>(null)
  const askTo = useCallback((go: () => void) => setLeave(() => go), [])
  // Before the next press is looked at, which may come right after the last letter.
  useLayoutEffect(() => (unsaved ? guard({ place, ask: askTo }) : undefined), [unsaved, place, askTo])
  // A save that was on its way can arrive under the question.
  if (leave && !unsaved) setLeave(null)
  const question = (
    <Confirm
      open={leave !== null}
      title={t.title}
      body={t.body}
      confirm={t.confirm}
      danger
      onClose={() => {
        setLeave(null)
        onStay?.()
      }}
      onConfirm={() => {
        setLeave(null)
        onDiscard?.()
        leave?.()
      }}
    />
  )
  return [question, () => askTo(() => {})]
}

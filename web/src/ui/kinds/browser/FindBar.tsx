import { isComposing } from '@ui-sdk/core'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from 'react'
import { type FindStep, type Found, longest, mostFound } from '../../../../../server/src/core/browse-view'
import { text } from '../../../text'
import type { LiveView } from './live'

const t = text.browser.find
const PAUSE_MS = 120

/** Finds words in the page, over its corner. The page marks them itself, so they show in its picture. */
export function FindBar({
  live,
  words,
  field,
  step,
  onWords,
  onClose,
}: {
  live: LiveView
  /** Kept from the last time, as the person may look for the same on the next page. */
  words: string
  field: RefObject<HTMLInputElement | null>
  /** Goes on from outside, by a key pressed on the page. */
  step: RefObject<((step: FindStep) => void) | null>
  onWords: (words: string) => void
  onClose: () => void
}) {
  const [found, setFound] = useState<Found | null>(null)
  const turn = useRef(0)
  const go = async (step: FindStep) => {
    const mine = ++turn.current
    const answer = words ? await live.find(words, step) : null
    if (mine === turn.current) setFound(answer)
  }
  useEffect(() => {
    step.current = (way) => void go(way)
    return () => {
      step.current = null
    }
  })
  const first = useEffectEvent(() => void go(words ? 'first' : 'stop'))
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked for again when the words change
  useEffect(() => {
    const timer = setTimeout(first, PAUSE_MS)
    return () => clearTimeout(timer)
  }, [words])
  useEffect(() => {
    field.current?.select()
    return () => void live.find('', 'stop')
  }, [live, field])

  const none = found?.count === 0
  return (
    <search className="browser-find" aria-label={t.label}>
      <input
        ref={field}
        type="text"
        aria-label={t.label}
        maxLength={longest.find}
        value={words}
        // biome-ignore lint/a11y/noAutofocus: the person just asked to find something
        autoFocus
        onChange={(e) => onWords(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (isComposing(e)) return
          if (e.key === 'Escape') onClose()
          else if (e.key === 'Enter') void go(e.shiftKey ? 'previous' : 'next')
          else return
          e.preventDefault()
        }}
      />
      <span className="browser-found" role="status" data-none={none || undefined}>
        {!found ? '' : none ? t.none : t.count(found.at, found.count, mostFound)}
      </span>
      <button
        type="button"
        className="icon-button small"
        aria-label={t.previous}
        title={t.previous}
        disabled={!found?.count}
        onClick={() => void go('previous')}
      >
        <ChevronUp size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="icon-button small"
        aria-label={t.next}
        title={t.next}
        disabled={!found?.count}
        onClick={() => void go('next')}
      >
        <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <button type="button" className="icon-button small" aria-label={t.close} title={t.close} onClick={onClose}>
        <X size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </search>
  )
}

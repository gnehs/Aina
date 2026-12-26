import { AinaIcon, Badge, Button, Form } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import { isComposing } from '@ui-sdk/core'
import { useAsyncOptions } from '@ui-sdk/react/async-options'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxStatus,
  ComboboxTrigger,
} from '@ui-sdk/react/combobox'
import { type KeyboardEvent, useId, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { Project } from '../../domain'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { PersonAvatar } from '../parts'
import { type GrantRole, RoleSelect, usernameRule } from './parts'

type Person = Output<'members.candidates'>['people'][number] & { username: string }

const t = text.share
const { pattern, minLength, maxLength } = usernameRule
const wholeUsername = new RegExp(`^(?=.{${minLength},${maxLength}}$)${pattern}$`)

/**
 * Picks who to add from the people on this server: those worked with most before anything is typed, then
 * whoever has the typed part in a name. A whole username typed and entered still adds them at once.
 */
export function AddMember({
  projectId,
  members,
  disabled,
  onAdded,
}: {
  projectId: Project['id']
  /** Who is in already, the owner included. */
  members: ReadonlySet<string>
  disabled: boolean
  onAdded: () => Promise<void>
}) {
  const id = useId()
  const [role, setRole] = useState<GrantRole>('view')
  const [refused, setRefused] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** A username picked from the list, or what was typed and left there. */
  const [value, setValue] = useState('')
  const [shown, setShown] = useState('')
  /** Counts what the person does to the field, so an answer that comes late leaves a newer pick alone. */
  const edits = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  /** Everyone seen so far, so a pick keeps its name after the list has moved on. */
  const known = useRef(new Map<string, Person>())
  const found = useAsyncOptions<Person>(
    async (query, { signal }) => {
      const r = await api.call('members.candidates', { query }, { signal })
      const people = r.people.filter((p): p is Person => p.username !== null)
      for (const p of people) known.current.set(p.username, p)
      return { items: people, hasMore: r.more }
    },
    { immediate: true },
  )
  const labelOf = (username: string) => {
    const person = known.current.get(username)
    return person ? t.picked(person.displayName, person.username) : username
  }
  // Who can still be added first: the people worked with most are often in already. After a failed search
  // what was listed answers something else.
  const listed = found.status === 'error' ? [] : found.items
  const people = [...listed].sort((a, b) => Number(members.has(a.userId)) - Number(members.has(b.userId)))
  const typed = shown.trim().toLowerCase()
  // Enter on a member's own username must not land on somebody whose username only contains it.
  const typedIsMember = people.some((p) => p.username === typed && members.has(p.userId))

  const add = async (username: string) => {
    if (!username || busy || disabled) return
    const again = (why: string) => {
      setRefused(why)
      input.current?.focus()
    }
    // Most often the name they go by, which no account has: there is nothing to look up.
    if (!wholeUsername.test(username)) return again(t.pickOne(username))
    const person = known.current.get(username.toLowerCase())
    if (person && members.has(person.userId)) return again(t.alreadyIn(person.displayName))
    const before = edits.current
    setBusy(true)
    setRefused(null)
    try {
      const r = await api.call('members.add', { projectId, username, role })
      const added = r.members.find((m) => m.username === username.toLowerCase())
      notify(t.added(added?.displayName ?? username, text.roles[role] ?? role), { type: 'success' })
      if (edits.current === before) {
        setValue('')
        setShown('')
        found.setQuery('')
      }
      await workspace.refreshProjects()
      await onAdded()
      found.reload()
    } catch (error) {
      const failure = failureOf(error)
      if (failure.code === 'not_allowed') again(failure.message)
      else reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  /** What the field stands for: the person picked, unless something else has been typed over their name. */
  const current = () => (value && shown === labelOf(value) ? value : shown.trim())

  /** Typing over a picked name replaces it, rather than adding to the end of it. */
  const selectPicked = (e: { currentTarget: HTMLInputElement }) => {
    if (value && shown === labelOf(value)) e.currentTarget.select()
  }

  /** Enter on a whole username adds them, as it did when this was a text field. */
  const keyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
    // Enter that only settles what an input method is composing picks nobody.
    if (isComposing(e)) return e.preventDefault()
    const marked = document.getElementById(e.target.getAttribute('aria-activedescendant') ?? '')?.dataset.username
    // Until the answer for what is typed is in, the list still shows the one before: Enter picks nobody from it.
    const waiting = found.status !== 'idle'
    const whole = wholeUsername.test(typed)
    const meant =
      whole &&
      (waiting || ((!marked || marked === typed) && (!people.length || people.some((p) => p.username === typed))))
    if (!waiting && !meant) return
    e.preventDefault()
    e.stopPropagation()
    if (meant) void add(typed)
  }

  return (
    <Form className="share-add" aria-label={t.addTitle} onSubmit={() => void add(current())}>
      <div className="share-add-row">
        <Combobox<string>
          value={value || null}
          onValueChange={(next) => {
            edits.current += 1
            setValue(next ?? '')
            setRefused(null)
          }}
          query={shown}
          onQueryChange={(next, details) => {
            setShown(next)
            if (details.reason === 'input-change') {
              edits.current += 1
              setRefused(null)
            }
            // A picked name in the field is not a search for it.
            found.setQuery(details.reason === 'item-press' || next === labelOf(value) ? '' : next, details)
          }}
          itemToLabel={labelOf}
          filter={false}
          status={found.status}
          allowCustomValue
          autoHighlight={!typedIsMember}
          presentation="auto"
        >
          <div
            ref={setBox}
            className="share-add-box"
            data-wrong={refused !== null || undefined}
            onKeyDownCapture={keyDown}
          >
            <ComboboxInput
              ref={input}
              aria-label={t.who}
              aria-describedby={`${id}-about`}
              aria-invalid={refused !== null || undefined}
              aria-errormessage={refused ? `${id}-refused` : undefined}
              placeholder={t.whoHint}
              {...noAutofill}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onFocus={selectPicked}
              onClick={selectPicked}
            />
            <ComboboxTrigger className="share-add-open" aria-label={t.showPeople}>
              <AinaIcon name="alt-arrow-down" />
            </ComboboxTrigger>
            <RoleSelect value={role} label={t.role} onChange={setRole} />
          </div>
          <ComboboxContent className="aina-menu pick-popup" anchor={box} align="start">
            <ComboboxStatus className="pick-note">
              {({ count }) =>
                found.status === 'loading' ? (
                  t.searching
                ) : found.status === 'error' ? (
                  t.searchFailed
                ) : count ? (
                  <span className="visually-hidden">{t.found(count)}</span>
                ) : null
              }
            </ComboboxStatus>
            <ComboboxEmpty className="pick-note">
              {found.status === 'idle' ? (shown && shown !== labelOf(value) ? t.noMatch : t.nobodyElse) : ''}
            </ComboboxEmpty>
            <ComboboxList className="pick-list">
              {people.map((p) => {
                const member = members.has(p.userId)
                return (
                  <ComboboxItem
                    key={p.userId}
                    value={p.username}
                    label={t.picked(p.displayName, p.username)}
                    disabled={member}
                    data-username={p.username}
                    className="aina-menu-item pick-person"
                  >
                    <PersonAvatar person={{ id: p.userId, name: p.displayName, image: p.image }} size={32} beside />
                    <span className="share-words">
                      <span className="share-name">{p.displayName}</span>
                      <span className="share-about">{p.username}</span>
                    </span>
                    {member ? <Badge>{t.alreadyMember}</Badge> : null}
                  </ComboboxItem>
                )
              })}
            </ComboboxList>
            {found.hasMore ? <p className="pick-note">{t.moreHidden}</p> : null}
          </ComboboxContent>
        </Combobox>
        <Button type="submit" variant="primary" disabled={busy || disabled}>
          {t.add}
        </Button>
      </div>
      <p className="aina-error" id={`${id}-refused`} role="alert">
        {refused}
      </p>
      {refused ? null : (
        <p className="aina-hint" id={`${id}-about`}>
          {t.addLead(text.roles[role] ?? role, text.roleHints[role] ?? '')}
        </p>
      )}
    </Form>
  )
}

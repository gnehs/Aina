import { hold } from './unsaved'

/** Where a form is: on a page, or in the settings, which lie over the page and close without it. */
export type Place = 'page' | 'settings'

/** A form with something in it that only the person can save. */
export type Form = {
  readonly place: Place
  /** Asks what to do with it. `leave` goes where the person was going. */
  readonly ask: (leave: () => void) => void
}

const forms = new Set<Form>()

/** Until the function returned is called, whatever takes the form off the screen asks first. */
export function guard(form: Form): () => void {
  forms.add(form)
  const release = hold({ unsaved: () => true })
  return () => {
    forms.delete(form)
    release()
  }
}

/** The form to ask about where any of these goes: the one filled in last, which lies over the others. */
export const formIn = (places: readonly Place[]): Form | undefined =>
  [...forms].findLast((form) => places.includes(form.place))

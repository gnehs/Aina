import type { ReactElement } from 'react'
import * as components from './index'
import type { ButtonLinkProps, ButtonProps, Ui } from './types'

/** Agents are held to one look for a button. The components take any, and Aina's own pages do switch between two. */
type Buttons = {
  Button(props: ButtonProps): ReactElement
  ButtonLink(props: ButtonLinkProps): ReactElement
}
type Described = Omit<Ui, keyof Buttons> & Buttons

/** Compiled, never imported: what types.ts describes is what there is, no more and no less. */
type Undescribed = Exclude<keyof typeof components, keyof Ui>
export const described: Described & { readonly [K in Undescribed]: never } = components

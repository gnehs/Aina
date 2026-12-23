import { FieldControl } from '@ui-sdk/react/field'
import { createContext, type ReactElement, useContext } from 'react'

export const InField = createContext(false)

/** The native control as it is, tied to the label and messages when a Field is around it. */
export function Control({ children }: { children: ReactElement }) {
  return useContext(InField) ? <FieldControl render={children} /> : children
}

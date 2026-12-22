import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { lazy, Suspense } from 'react'
import { workspace } from '../state/workspace'
import { text } from '../text'
import { iconPicker } from './overlays'

export type IconGridProps = { readonly chosen: string | null; readonly onPick: (icon: string | null) => void }

const IconGrid = lazy(() => import('./IconGrid'))

/** What an icon popover holds. The names and their search are fetched when one first opens. */
export function IconPickerBody(props: IconGridProps) {
  return (
    <>
      <PopoverTitle className="popover-title">{text.icons.label}</PopoverTitle>
      <Suspense fallback={<div className="icon-grid-wait" aria-busy="true" />}>
        <IconGrid {...props} />
      </Suspense>
    </>
  )
}

/** The one popover that every node's icon opens. */
export function IconPicker() {
  return (
    <Popover controller={iconPicker}>
      <PopoverContent<{ id: Parameters<typeof workspace.setIcon>[0]; icon: string | null }>
        className="popover icon-picker"
        side="bottom"
        align="start"
        sideOffset={6}
      >
        {({ payload }) =>
          payload ? (
            <IconPickerBody
              chosen={payload.icon}
              onPick={(icon) => {
                iconPicker.close()
                void workspace.setIcon(payload.id, icon)
              }}
            />
          ) : null
        }
      </PopoverContent>
    </Popover>
  )
}

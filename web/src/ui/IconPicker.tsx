import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import type { RowKey } from '../domain'
import { workspace } from '../state/workspace'
import { text } from '../text'
import { chunk, OnDemand } from './OnDemand'
import { iconPicker } from './overlays'

export type IconGridProps = { readonly chosen: string | null; readonly onPick: (icon: string | null) => void }

const iconGrid = chunk<IconGridProps>(() => import('./IconGrid'))

/** What an icon popover holds. The names and their search are fetched when one first opens. */
export function IconPickerBody(props: IconGridProps) {
  return (
    <>
      <PopoverTitle className="aina-popover-title">{text.icons.label}</PopoverTitle>
      <OnDemand of={iconGrid} props={props} fallback={<div className="icon-grid-wait" aria-busy="true" />} />
    </>
  )
}

/**
 * The one popover that every project's and node's icon opens. It has to be modal: it renders in the shell and a controller
 * opens it, so @ui-sdk/react (0.1.0-beta.26) does not see that it came from the phone's sidebar drawer. Any layer
 * over the drawer that goes away, like the menu this was picked from, makes the drawer mark everything it does
 * not know inert again, and only modal layers opened after it are always known.
 */
export function IconPicker() {
  return (
    <Popover controller={iconPicker} modal>
      <PopoverContent<{ key: RowKey; icon: string | null }>
        className="aina-popover icon-picker"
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
                void workspace.setIcon(payload.key, icon)
              }}
            />
          ) : null
        }
      </PopoverContent>
    </Popover>
  )
}

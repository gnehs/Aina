import { AinaIcon } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxStatus,
  ComboboxTrigger,
} from '@ui-sdk/react/combobox'
import { type ComponentProps, useMemo, useState } from 'react'
import { language } from '../../language'
import { text } from '../../text'

const t = text.settings.zones

type Zone = { readonly id: string; readonly name: string; readonly offset: string }

const part = (zone: string, timeZoneName: 'longGeneric' | 'shortOffset') =>
  new Intl.DateTimeFormat(language, { timeZone: zone, timeZoneName })
    .formatToParts()
    .find((p) => p.type === 'timeZoneName')?.value ?? ''
const zoneOf = (id: string): Zone => ({
  id,
  name: id === 'UTC' ? t.utc : part(id, 'longGeneric'),
  offset: part(id, 'shortOffset'),
})

/** Stands in the list for leaving it to something else. */
const NONE = 'none'

/** A time zone, found by a city, a name or an offset. The one this browser is in stands first. */
export function TimeZonePicker({
  tied,
  value,
  none,
  onChange,
}: {
  tied: Omit<ComponentProps<'input'>, 'value' | 'defaultValue' | 'children' | 'readOnly'>
  value: string
  /** What an empty value means, where there may be one. */
  none?: string
  onChange: (zone: string) => void
}) {
  // Naming every zone takes a moment, so it waits until the list is wanted.
  const [wanted, setWanted] = useState(false)
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  const zones = useMemo(
    () =>
      wanted
        ? [...new Set(['UTC', value || 'UTC', ...Intl.supportedValuesOf('timeZone')])]
            .filter((z) => z !== here)
            .map(zoneOf)
        : [],
    [wanted, value, here],
  )
  const now = value || (none ? NONE : '')
  return (
    <Combobox
      value={now}
      onValueChange={(zone) => zone && zone !== now && onChange(zone === NONE ? '' : zone)}
      onOpenChange={(open) => open && setWanted(true)}
      itemToLabel={(zone) => (zone === NONE ? (none ?? '') : zone)}
      autoHighlight
    >
      <div className="combo">
        <ComboboxInput className="aina-input" {...tied} spellCheck={false} {...noAutofill} />
        <ComboboxTrigger className="combo-open" aria-label={t.open}>
          <AinaIcon name="alt-arrow-down" />
        </ComboboxTrigger>
      </div>
      <ComboboxContent className="aina-popover combo-list" align="end">
        <ComboboxList>
          {none ? (
            <ComboboxItem className="aina-menu-item combo-item" value={NONE} label={none}>
              {none}
              <Chosen />
            </ComboboxItem>
          ) : null}
          <ComboboxGroup>
            <ComboboxGroupLabel className="aina-menu-label">{t.here}</ComboboxGroupLabel>
            <ZoneItem zone={zoneOf(here)} />
          </ComboboxGroup>
          <ComboboxGroup>
            <ComboboxGroupLabel className="aina-menu-label">{t.all}</ComboboxGroupLabel>
            {zones.map((zone) => (
              <ZoneItem key={zone.id} zone={zone} />
            ))}
          </ComboboxGroup>
        </ComboboxList>
        <ComboboxStatus className="visually-hidden">{({ count }) => t.found(count)}</ComboboxStatus>
        <ComboboxEmpty className="combo-none">{t.none}</ComboboxEmpty>
      </ComboboxContent>
    </Combobox>
  )
}

function ZoneItem({ zone }: { zone: Zone }) {
  return (
    <ComboboxItem
      className="aina-menu-item combo-item"
      value={zone.id}
      label={zone.id}
      keywords={[zone.name, zone.offset, zone.id.replaceAll('_', ' ')]}
    >
      <span>{zone.id.replaceAll('_', ' ')}</span>
      <small>
        {zone.name} {zone.offset}
      </small>
      <Chosen />
    </ComboboxItem>
  )
}

const Chosen = () => (
  <ComboboxItemIndicator className="combo-check">
    <AinaIcon name="check" />
  </ComboboxItemIndicator>
)

import { AinaIcon } from '@aina/ui'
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
import { useMemo, useState } from 'react'
import { text } from '../../text'
import { SettingRow } from '../parts'

const t = text.settings.zones

type Zone = { readonly id: string; readonly name: string; readonly offset: string }

const part = (zone: string, timeZoneName: 'longGeneric' | 'shortOffset') =>
  new Intl.DateTimeFormat('zh-TW', { timeZone: zone, timeZoneName })
    .formatToParts()
    .find((p) => p.type === 'timeZoneName')?.value ?? ''
const zoneOf = (id: string): Zone => ({
  id,
  name: id === 'UTC' ? t.utc : part(id, 'longGeneric'),
  offset: part(id, 'shortOffset'),
})

/** The time zone, found by a city, a name or an offset. The one this browser is in stands first. */
export function TimeZoneRow({ value, onChange }: { value: string; onChange: (zone: string) => void }) {
  // Naming every zone takes a moment, so it waits until the list is wanted.
  const [wanted, setWanted] = useState(false)
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  const others = useMemo(
    () => (wanted ? [...new Set(['UTC', value, ...Intl.supportedValuesOf('timeZone')])].filter((z) => z !== here) : []),
    [wanted, value, here],
  )
  const zones = useMemo(() => others.map(zoneOf), [others])
  return (
    <SettingRow title={text.settings.timezone}>
      {(tied) => (
        <Combobox
          value={value}
          onValueChange={(zone) => zone && zone !== value && onChange(zone)}
          onOpenChange={(open) => open && setWanted(true)}
          itemToLabel={(zone) => zone}
          autoHighlight
        >
          <div className="combo">
            <ComboboxInput className="aina-input" {...tied} spellCheck={false} autoComplete="off" />
            <ComboboxTrigger className="combo-open" aria-label={t.open}>
              <AinaIcon name="alt-arrow-down" />
            </ComboboxTrigger>
          </div>
          <ComboboxContent className="aina-popover combo-list" align="end">
            <ComboboxList>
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
      )}
    </SettingRow>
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
      <ComboboxItemIndicator className="combo-check">
        <AinaIcon name="check" />
      </ComboboxItemIndicator>
    </ComboboxItem>
  )
}

import { Tabs } from '@aina/ui'
import '../styles/install.css'
import { type Device, thisDevice } from '../state/install'
import { text } from '../text'

const t = text.install
const devices: readonly Device[] = ['iphone', 'android', 'computer']

/** How each kind of device puts the address below on its home screen or desktop, this one first. */
export function InstallSteps({ notes }: { notes: Record<Device, string | null> }) {
  return (
    <Tabs
      label={t.devices}
      defaultValue={thisDevice()}
      items={devices.map((device) => {
        // On a computer each line is for another browser; on the others they follow one another.
        const List = device === 'computer' ? 'ul' : 'ol'
        return {
          value: device,
          label: t.device[device],
          content: (
            <>
              <List className="install-steps">
                {t.steps[device].map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </List>
              {notes[device] ? <p className="muted">{notes[device]}</p> : null}
            </>
          ),
        }
      })}
    />
  )
}

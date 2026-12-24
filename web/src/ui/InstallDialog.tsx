import { Button, Dialog, Stack, Tabs } from '@aina/ui'
import '../styles/sharing.css'
import '../styles/install.css'
import { askToInstall, type Device, thisDevice, useInstallOffered } from '../state/install'
import { text } from '../text'
import { setPanel, usePanel } from './overlays'
import { CopyField } from './share/parts'

const t = text.install

function Steps({ device, note }: { device: Device; note: string | null }) {
  // On a computer each line is for another browser; on the others they follow one another.
  const List = device === 'computer' ? 'ul' : 'ol'
  return (
    <>
      <List className="install-steps">
        {t.steps[device].map((step) => (
          <li key={step}>{step}</li>
        ))}
      </List>
      {note ? <p className="muted">{note}</p> : null}
    </>
  )
}

export default function InstallDialog() {
  const offered = useInstallOffered()
  const close = () => setPanel('install', false)
  const install = async () => {
    if (await askToInstall()) close()
  }
  // Over plain HTTP these browsers do not offer to install, and only make a shortcut.
  const plain = !window.isSecureContext
  const notes: Record<Device, string | null> = {
    iphone: t.loginAgain,
    android: plain ? t.androidPlain : null,
    computer: plain ? t.computerPlain : null,
  }
  return (
    <Dialog
      open={usePanel('install')}
      onOpenChange={(o) => setPanel('install', o)}
      title={t.title}
      description={t.description}
    >
      <Stack>
        {offered ? (
          <Button variant="primary" onClick={() => void install()}>
            {t.now}
          </Button>
        ) : null}
        <Tabs
          label={t.devices}
          defaultValue={thisDevice()}
          items={(['iphone', 'android', 'computer'] as const).map((device) => ({
            value: device,
            label: t.device[device],
            content: <Steps device={device} note={notes[device]} />,
          }))}
        />
        <CopyField label={t.address} value={`${location.origin}/`} copyLabel={t.copy} />
      </Stack>
    </Dialog>
  )
}

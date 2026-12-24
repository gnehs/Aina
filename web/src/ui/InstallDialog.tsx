import { Button, Dialog, Stack } from '@aina/ui'
import '../styles/sharing.css'
import { askToInstall, useInstallOffered } from '../state/install'
import { text } from '../text'
import { InstallSteps } from './InstallSteps'
import { setPanel, usePanel } from './overlays'
import { CopyField } from './share/parts'

const t = text.install

export default function InstallDialog() {
  const offered = useInstallOffered()
  const close = () => setPanel('install', false)
  const install = async () => {
    if (await askToInstall()) close()
  }
  // Over plain HTTP these browsers do not offer to install, and only make a shortcut.
  const plain = !window.isSecureContext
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
        <InstallSteps
          notes={{
            iphone: t.loginAgain,
            android: plain ? t.androidPlain : null,
            computer: plain ? t.computerPlain : null,
          }}
        />
        <CopyField label={t.address} value={`${location.origin}/`} copyLabel={t.copy} />
      </Stack>
    </Dialog>
  )
}

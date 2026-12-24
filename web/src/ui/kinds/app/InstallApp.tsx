import { Button, Dialog, Stack } from '@aina/ui'
import '../../../styles/sharing.css'
import { useState } from 'react'
import { text } from '../../../text'
import { InstallSteps } from '../../InstallSteps'
import { CopyField } from '../../share/parts'
import { startOf } from './address'

const t = text.app.install
const plainly = text.install

/** `address`: where the live version is. `link`: the one that needs no login, for its owner while there is one. */
export function InstallApp({ address, link }: { address: string; link: string | null }) {
  const [open, setOpen] = useState(false)
  const plain = !window.isSecureContext
  const start = (at: string) => `${location.origin}${startOf(new URL(at, location.origin).pathname)}`
  return (
    <>
      <Button small onClick={() => setOpen(true)}>
        {t.press}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t.title} description={t.description}>
        <Stack>
          <InstallSteps
            notes={{
              iphone: plainly.loginAgain,
              android: plain ? plainly.androidPlain : t.afterAina,
              computer: plain ? plainly.computerPlain : t.afterAina,
            }}
          />
          <CopyField label={t.address} value={start(address)} copyLabel={text.app.copy} />
          {link ? (
            <div className="app-install-link">
              <CopyField label={t.link} value={start(link)} copyLabel={text.app.copy} />
              <p className="muted">{t.linkNote}</p>
            </div>
          ) : null}
        </Stack>
      </Dialog>
    </>
  )
}

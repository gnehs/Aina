import { Button, ButtonLink, Dialog, Stack } from '@aina/ui'
import '../../../styles/sharing.css'
import { useState } from 'react'
import { installNote, installQuery } from '../../../../../server/src/core/app-places'
import { canInstallApps } from '../../../state/install'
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
  const oneStep = canInstallApps()
  const note = oneStep ? null : t.afterAina
  const start = (at: string) => `${location.origin}${startOf(new URL(at, location.origin).pathname)}`
  return (
    <>
      <Button small onClick={() => setOpen(true)}>
        {t.press}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t.title} description={t.description}>
        <Stack>
          {/* A page can install only itself along with its login, so the app's own page does it, at a second press. */}
          {oneStep ? (
            <ButtonLink
              variant="primary"
              href={`${address}${installQuery}`}
              target="_blank"
              rel="noopener"
              onClick={() => {
                // Storage may be off: then the app opens and asks nothing.
                try {
                  localStorage.setItem(installNote, `${Date.now()} ${address}`)
                } catch {}
                setOpen(false)
              }}
            >
              {plainly.now}
            </ButtonLink>
          ) : null}
          <InstallSteps
            notes={{
              iphone: plainly.loginAgain,
              android: plain ? plainly.androidPlain : note,
              computer: plain ? plainly.computerPlain : note,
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

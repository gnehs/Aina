import { ButtonLink, Dialog, Stack } from '@aina/ui'
import '../../../styles/sharing.css'
import { installNote, installQuery } from '../../../../../server/src/core/app-places'
import { canInstallApps } from '../../../state/install'
import { text } from '../../../text'
import { InstallSteps } from '../../InstallSteps'
import { CopyField } from '../../share/parts'
import { startOf } from './address'

const t = text.app.install
const plainly = text.install

type Props = {
  /** Where the live version is. */
  address: string
  /** The one that needs no login, for its owner while there is one. */
  link: string | null
  open: boolean
  onClose: () => void
  /** Once it is gone from the screen. */
  onClosed: () => void
}

/** The dialog that says how to add this APP to a home screen. */
export function InstallApp({ address, link, open, onClose, onClosed }: Props) {
  const plain = !window.isSecureContext
  const oneStep = canInstallApps()
  const note = oneStep ? null : t.afterAina
  const start = (at: string) => `${location.origin}${startOf(new URL(at, location.origin).pathname)}`
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      onClosed={onClosed}
      title={t.title}
      description={t.description}
    >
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
              onClose()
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
  )
}

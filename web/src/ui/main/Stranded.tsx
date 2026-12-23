import { Button } from '@aina/ui'
import '../../styles/sharing.css'
import { useStranded } from '../../state/stranded'
import { text } from '../../text'
import { CopyField } from '../share/parts'

/** Above whatever page is open: text that could not be saved, why, and a way to take it along. */
export function Stranded() {
  const works = useStranded()
  const t = text.stranded
  // Always there, so that screen readers announce what appears in it.
  return (
    <div className="stranded-list" role="alert">
      {works.map((w) => (
        <section key={w.id} className="stranded" aria-label={t.title(w.title)}>
          <h2 className="stranded-title">{t.title(w.title)}</h2>
          <p className="stranded-why">{t.why[w.why]}</p>
          <CopyField label={t.label} value={w.text} copyLabel={t.copy} multiline />
          <div className="stranded-actions">
            <Button small variant="ghost" onClick={w.discard}>
              {t.discard}
            </Button>
          </div>
        </section>
      ))}
    </div>
  )
}

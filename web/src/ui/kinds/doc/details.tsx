import { AinaIcon, Button } from '@aina/ui'
import { useShown } from '../../../state/past'
import { text } from '../../../text'
import { Field } from '../../main/Details'
import { leaveDetails } from '../../overlays'
import { requestPicture } from './requests'

const t = text.doc.image

/** What a doc adds to the details column: pictures, for whoever does not know the slash menu. */
export default function Details() {
  const shown = useShown()
  if (!shown?.editable) return null
  return (
    <dl className="details-fields">
      <Field label={t.label}>
        <Button variant="ghost" small onClick={() => leaveDetails(() => requestPicture(shown.nodeId))}>
          <AinaIcon name="gallery" />
          {t.insert}
        </Button>
      </Field>
    </dl>
  )
}

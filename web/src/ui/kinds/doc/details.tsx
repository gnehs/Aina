import { AinaIcon, Button } from '@aina/ui'
import { useShown } from '../../../state/past'
import { text } from '../../../text'
import { Field } from '../../main/Details'
import { leaveDetails } from '../../overlays'
import { requestInsert } from './requests'

const t = text.doc.image

/** What a doc adds to the details column: pictures and databases, for whoever does not know the slash menu. */
export default function Details() {
  const shown = useShown()
  if (!shown?.editable) return null
  return (
    <dl className="details-fields">
      <Field label={t.label}>
        <Button variant="ghost" small onClick={() => leaveDetails(() => requestInsert(shown.nodeId, 'picture'))}>
          <AinaIcon name="gallery" />
          {t.insert}
        </Button>
      </Field>
      <Field label={text.doc.embed.database.name}>
        <Button variant="ghost" small onClick={() => leaveDetails(() => requestInsert(shown.nodeId, 'database'))}>
          <AinaIcon name="database" />
          {text.doc.embed.database.insert}
        </Button>
      </Field>
    </dl>
  )
}

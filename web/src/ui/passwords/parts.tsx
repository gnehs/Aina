import { Button } from '@aina/ui'
import { text } from '../../text'
import type { useFields } from './fields'

const t = text.secrets
type Fields = ReturnType<typeof useFields>

export function Problem({ of }: { of: ReturnType<Fields['wrong']> }) {
  return of ? (
    <small className="aina-error" id={of.id} role="alert">
      {of.message}
    </small>
  ) : null
}

export function FormButtons({ busy, save, onClose }: { busy: boolean; save: string; onClose?: () => void }) {
  return (
    <div className="form-actions">
      <Button type="submit" small variant="primary" disabled={busy}>
        {save}
      </Button>
      {onClose ? (
        <Button small variant="ghost" onClick={onClose}>
          {t.cancel}
        </Button>
      ) : null}
    </div>
  )
}

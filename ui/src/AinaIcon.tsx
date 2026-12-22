import './base.css'
import { cx } from './cx'
import { solar } from './solar'
import type { AinaIconProps } from './types'

export function AinaIcon({ name, label, className, ...rest }: AinaIconProps) {
  const drawing = Object.hasOwn(solar, name) ? solar[name] : undefined
  if (!drawing) return null
  return (
    <svg
      viewBox="0 0 24 24"
      width={24}
      height={24}
      fill="none"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...rest}
      className={cx('aina-icon', className)}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: Aina's own file, never the app's or anyone's data
      dangerouslySetInnerHTML={{ __html: drawing }}
    />
  )
}

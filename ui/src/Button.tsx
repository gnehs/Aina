import './base.css'
import './Button.css'
import LoaderCircle from 'lucide-react/icons/loader-circle'
import { cx } from './cx'
import type { ButtonLinkProps, ButtonProps, IconButtonProps } from './types'

export function Button({
  variant = 'default',
  danger,
  small,
  wide,
  busy,
  className,
  children,
  onClick,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={cx('aina-button', className)}
      data-variant={variant}
      data-danger={danger || undefined}
      data-small={small || undefined}
      data-wide={wide || undefined}
      aria-disabled={busy || undefined}
      onClick={busy ? (e) => e.preventDefault() : onClick}
    >
      {busy ? <LoaderCircle className="aina-spin" /> : null}
      {children}
    </button>
  )
}

export function ButtonLink({ variant = 'default', danger, small, wide, className, ...rest }: ButtonLinkProps) {
  return (
    <a
      {...rest}
      className={cx('aina-button', className)}
      data-variant={variant}
      data-danger={danger || undefined}
      data-small={small || undefined}
      data-wide={wide || undefined}
    />
  )
}

export function IconButton({ label, small, className, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button
      title={label}
      {...rest}
      type={type}
      className={cx('aina-icon-button', className)}
      data-small={small || undefined}
      aria-label={label}
    />
  )
}

import './base.css'
import './Button.css'
import { useRef } from 'react'
import { cx } from './cx'
import { Spinner } from './glyphs'
import type { ButtonLinkProps, ButtonProps, IconButtonProps } from './types'

/** The width it was pressed at is the least it keeps while busy, so what stands beside it does not move. */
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
  style,
  ...rest
}: ButtonProps) {
  const pressedAt = useRef<number>(undefined)
  return (
    <button
      {...rest}
      style={busy ? { minWidth: pressedAt.current, ...style } : style}
      type={type}
      className={cx('aina-button', className)}
      data-variant={variant}
      data-danger={danger || undefined}
      data-small={small || undefined}
      data-wide={wide || undefined}
      aria-disabled={busy || undefined}
      onClick={(e) => {
        if (busy) return e.preventDefault()
        pressedAt.current = e.currentTarget.offsetWidth
        onClick?.(e)
      }}
    >
      {busy ? <Spinner /> : null}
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

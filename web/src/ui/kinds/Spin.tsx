import './spin.css'

/** Something is under way, at the size of the icon it stands in for. */
export function Spin({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className ? `spin kind-spin ${className}` : 'spin kind-spin'}
      aria-hidden="true"
    >
      <path d="M12 3.5A8.5 8.5 0 1 0 20.5 12" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" />
    </svg>
  )
}

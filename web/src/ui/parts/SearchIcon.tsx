/** Solar's own magnifier fills to a blot at 16 pixels, so this one is ours: a circle and a stroke. */
export function SearchIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M17.2 10.8A6.4 6.4 0 1 1 4.4 10.8A6.4 6.4 0 0 1 17.2 10.8M15.7 15.7L20.2 20.2"
        stroke="currentColor"
        strokeWidth={2.6}
        strokeLinecap="round"
      />
    </svg>
  )
}

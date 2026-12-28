import './base.css'
import './Avatar.css'
import { useState } from 'react'
import { initials } from './initials'
import { pageLook } from './look'
import { sized } from './sized'
import type { AvatarProps } from './types'

/** FNV-1a: the same name gets the same color in every browser and in both themes. */
const colorOf = (name: string) => {
  let h = 0x811c9dc5
  for (const byte of new TextEncoder().encode(name)) h = Math.imul(h ^ byte, 0x01000193)
  return (h >>> 0) % 8
}

export function Avatar({ name: given, src, small }: AvatarProps) {
  // A cell with no value is left out of a row, and one missing name must not take the page down.
  const name = given ?? ''
  // A small circle has room for one character at the size a look gives it.
  const letters = pageLook() && small ? [...initials(name)].at(-1) : initials(name)
  // Kept as addresses, so a new src starts over without an effect.
  const [loaded, setLoaded] = useState<string>()
  const [failed, setFailed] = useState<string>()
  return (
    <span
      className="aina-avatar"
      role="img"
      aria-label={name}
      title={name}
      data-small={small || undefined}
      data-color={colorOf(name)}
    >
      {src && loaded === src ? null : <span aria-hidden="true">{letters}</span>}
      {src && failed !== src ? (
        <img src={sized(src, 'small')} alt="" onLoad={() => setLoaded(src)} onError={() => setFailed(src)} />
      ) : null}
    </span>
  )
}

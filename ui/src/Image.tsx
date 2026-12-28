import './base.css'
import './Image.css'
import { useState } from 'react'
import { cx } from './cx'
import { Picture } from './glyphs'
import { sized } from './sized'
import { text } from './text'
import type { ImageProps } from './types'

function Loaded({ src, alt, ratio = '4/3', className, style, onLoad, onError, ...rest }: ImageProps) {
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>(src ? 'loading' : 'failed')
  return (
    <span className={cx('aina-image', className)} style={{ aspectRatio: ratio, ...style }} data-state={state}>
      {state === 'failed' ? (
        <span
          className="aina-image-none"
          {...(alt ? { role: 'img', 'aria-label': text.image.failed(alt) } : { 'aria-hidden': true })}
        >
          <Picture />
        </span>
      ) : (
        <img
          loading="lazy"
          decoding="async"
          {...rest}
          src={src ? sized(src, 'large') : undefined}
          alt={alt}
          onLoad={(e) => {
            setState('loaded')
            onLoad?.(e)
          }}
          onError={(e) => {
            setState('failed')
            onError?.(e)
          }}
        />
      )}
    </span>
  )
}

/** A new address starts over. */
export function Image(props: ImageProps) {
  return <Loaded key={props.src} {...props} />
}

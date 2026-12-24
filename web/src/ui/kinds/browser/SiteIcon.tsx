import { AinaIcon } from '@aina/ui'
import { useState } from 'react'

export function SiteIcon({ src }: { src: string }) {
  const [broken, setBroken] = useState(false)
  if (broken) return <AinaIcon name="global" width={16} height={16} />
  return (
    <img
      className="browser-icon"
      src={src}
      alt=""
      width={16}
      height={16}
      draggable={false}
      onError={() => setBroken(true)}
    />
  )
}

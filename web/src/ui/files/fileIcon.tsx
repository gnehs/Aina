import { AinaIcon } from '@aina/ui'
import type { ReactNode } from 'react'
import type { FileInfo } from '../../state/files'

const icons: Record<FileInfo['family'] | 'folder', ReactNode> = {
  folder: <AinaIcon name="folder" />,
  image: <AinaIcon name="gallery" />,
  video: <AinaIcon name="clapperboard-play" />,
  audio: <AinaIcon name="music-notes" />,
  pdf: <AinaIcon name="file-text" />,
  office: <AinaIcon name="file-spreadsheet" />,
  text: <AinaIcon name="document-text" />,
  archive: <AinaIcon name="file-zip" />,
  other: <AinaIcon name="file" />,
}

export function FileIcon({ family, size = 18 }: { family: keyof typeof icons; size?: number }) {
  return (
    <span className="file-glyph" data-family={family} style={{ width: size, height: size }} aria-hidden="true">
      {icons[family]}
    </span>
  )
}

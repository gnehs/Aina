import {
  File,
  FileArchive,
  FileImage,
  FileMusic,
  FileSpreadsheet,
  FileText,
  FileType,
  FileVideoCamera,
  Folder,
  type LucideIcon,
} from 'lucide-react'
import type { FileInfo } from '../../state/files'

type Family = FileInfo['family']
const icons: Record<Family, LucideIcon> = {
  image: FileImage,
  video: FileVideoCamera,
  audio: FileMusic,
  pdf: FileType,
  office: FileSpreadsheet,
  text: FileText,
  archive: FileArchive,
  other: File,
}

export function FileIcon({ family, size = 18 }: { family: Family | 'folder'; size?: number }) {
  const Icon = family === 'folder' ? Folder : icons[family]
  return (
    <span className="file-glyph" data-family={family} aria-hidden="true">
      <Icon size={size} strokeWidth={1.75} />
    </span>
  )
}

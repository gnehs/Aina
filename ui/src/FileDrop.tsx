import './base.css'
import './Data.css'
import './Field.css'
import { FileInput, FileInputDropzone, FileInputTrigger } from '@ui-sdk/react/file-input'
import Upload from 'lucide-react/icons/upload'
import { useState } from 'react'
import { Button } from './Button'
import { text } from './text'
import type { FileDropProps } from './types'

const nothing: File[] = []

export function FileDrop({ onFiles, accept, multiple = false, disabled, children }: FileDropProps) {
  const [problem, setProblem] = useState<string | null>(null)
  return (
    <FileInput
      value={nothing}
      accept={accept}
      multiple={multiple}
      disabled={disabled}
      onValueChange={(files) => {
        setProblem(null)
        if (files.length) onFiles([...files])
      }}
      onReject={(rejected) => {
        const wrong = rejected.filter((r) => r.reasons.includes('file-type'))
        setProblem(wrong.length ? text.wrongFile(wrong.map((r) => r.file.name).join('、')) : text.oneFile)
      }}
    >
      <FileInputDropzone className="aina-drop">
        {children ?? text.dropFile}
        <FileInputTrigger render={<Button />}>
          <Upload />
          {text.chooseFile}
        </FileInputTrigger>
        {problem ? (
          <p className="aina-error" role="alert">
            {problem}
          </p>
        ) : null}
      </FileInputDropzone>
    </FileInput>
  )
}

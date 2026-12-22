import { isComposing } from '@ui-sdk/core'
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from '@ui-sdk/react/autocomplete'
import { X } from 'lucide-react'
import { useState } from 'react'
import type { ProjectId } from '../../domain'
import { type FileInfo, library } from '../../state/files'
import { text } from '../../text'
import { dataAttrs } from '../dom'

/** The tags of one or many files. One that only some of them have looks fainter; adding it gives it to all. */
export function TagEditor({
  projectId,
  files,
  known,
  readOnly,
}: {
  projectId: ProjectId
  files: readonly FileInfo[]
  /** Every tag in the library, offered while typing. */
  known: readonly string[]
  readOnly: boolean
}) {
  const [draft, setDraft] = useState('')
  const count = new Map<string, number>()
  for (const f of files) for (const t of f.tags) count.set(t, (count.get(t) ?? 0) + 1)
  const tags = [...count.keys()].sort()
  const suggestions = known.filter((t) => count.get(t) !== files.length)

  const add = (raw: string) => {
    const names = raw
      .split(/[,，、]/)
      .map((t) => t.trim())
      .filter(Boolean)
    setDraft('')
    if (names.length) library.tag(projectId, files, { add: names })
  }

  return (
    <div className="tag-editor">
      {tags.map((t) => {
        const partial = count.get(t) !== files.length
        return (
          <span
            key={t}
            className="file-tag"
            {...dataAttrs({ 'data-partial': partial })}
            title={partial ? text.files.tagPartial : undefined}
          >
            {t}
            {readOnly ? null : (
              <button
                type="button"
                className="tag-remove"
                aria-label={text.files.tagRemove(t)}
                onClick={() => library.tag(projectId, files, { remove: [t] })}
              >
                <X size={12} strokeWidth={2.25} aria-hidden="true" />
              </button>
            )}
          </span>
        )
      })}
      {readOnly ? (
        tags.length ? null : (
          <span className="muted">{text.files.tagNone}</span>
        )
      ) : (
        <Autocomplete
          openOnFocus
          value={draft}
          onValueChange={(value, details) => {
            if (details.item) add(details.item.value)
            else setDraft(value)
          }}
        >
          <AutocompleteInput
            className="tag-input"
            aria-label={text.files.tagAdd}
            placeholder={text.files.tagAdd}
            maxLength={200}
            enterKeyHint="done"
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || isComposing(e) || e.defaultPrevented) return
              if (e.currentTarget.getAttribute('aria-activedescendant')) return
              e.preventDefault()
              add(draft)
            }}
          />
          <AutocompleteContent className="menu tag-menu">
            <AutocompleteList>
              {suggestions.map((t) => (
                <AutocompleteItem key={t} value={t} className="menu-item">
                  {t}
                </AutocompleteItem>
              ))}
            </AutocompleteList>
          </AutocompleteContent>
        </Autocomplete>
      )}
    </div>
  )
}
